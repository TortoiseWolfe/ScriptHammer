import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  fetchCapture,
  settleFailedCapture,
  type CaptureRefs,
} from '../../supabase/functions/_shared/capture-failure';

/**
 * PayPal's failed and reversed captures (#1349, #1567, #1569). The stub applies every filter the
 * handler asks for, so dropping one (status, verification_method, intent, provider) fails a test.
 */
const INTENT = '11111111-1111-4111-8111-111111111111';

type Row = Record<string, any>;

function stub(results: Row[], beforeUpdate?: () => void) {
  let nextId = 100;
  const from = (table: string) => {
    const rows: Row[] =
      table === 'payment_intents' ? [{ id: INTENT }] : results;
    const filters: ((r: Row) => boolean)[] = [];
    const matched = () => rows.filter((r) => filters.every((f) => f(r)));
    let patch: Row | null = null;
    let inserted: Row | null = null;
    const query: any = {
      select: () => query,
      eq: (column: string, value: unknown) => {
        filters.push((r) => r[column] === value);
        return query;
      },
      in: (column: string, values: unknown[]) => {
        filters.push((r) => values.includes(r[column]));
        return query;
      },
      update: (values: Row) => {
        beforeUpdate?.();
        patch = values;
        return query;
      },
      insert: (values: Row) => {
        inserted = { id: `row-${nextId++}`, ...values };
        results.push(inserted);
        return query;
      },
      maybeSingle: async () => ({ data: matched()[0] ?? null, error: null }),
      single: async () => ({ data: inserted, error: null }),
      then: (resolve: (v: unknown) => unknown) => {
        const hit = matched();
        if (patch) hit.forEach((r) => Object.assign(r, patch));
        return resolve({ data: hit, error: null });
      },
    };
    return query;
  };
  return { from };
}

/** The row capture-paypal-order leaves when PayPal holds a capture. */
const held = (over: Row = {}): Row => ({
  id: 'row-1',
  intent_id: INTENT,
  provider: 'paypal',
  transaction_id: 'ORDER1',
  status: 'pending',
  verification_method: 'redirect',
  ...over,
});

const captureEvent = (type: string, orderId?: string) => ({
  id: 'WH-1',
  event_type: type,
  resource: {
    id: 'CAP1',
    custom_id: INTENT,
    ...(orderId
      ? { supplementary_data: { related_ids: { order_id: orderId } } }
      : {}),
  },
});

const reversalEvent = () => ({
  id: 'WH-2',
  event_type: 'PAYMENT.CAPTURE.REVERSED',
  resource: {
    id: 'REFUND1',
    custom_id: INTENT,
    links: [
      {
        rel: 'self',
        href: 'https://api.paypal.com/v2/payments/refunds/REFUND1',
      },
      { rel: 'up', href: 'https://api.paypal.com/v2/payments/captures/CAP1' },
    ],
  },
});

/** PayPal's answer to "what was this capture?" */
const paypalSaysOrder1 = async (): Promise<CaptureRefs> => ({
  orderId: 'ORDER1',
  customId: INTENT,
});

const settle = (
  results: Row[],
  event: unknown,
  lookupCapture: (captureId: string) => Promise<CaptureRefs> = paypalSaysOrder1
) => settleFailedCapture(stub(results), event, lookupCapture);

beforeEach(() => vi.spyOn(console, 'error').mockImplementation(() => {}));
afterEach(() => vi.restoreAllMocks());

describe('settleFailedCapture', () => {
  it.each([
    ['PAYMENT.CAPTURE.DENIED', 'capture_denied'],
    ['PAYMENT.CAPTURE.DECLINED', 'capture_declined'],
  ])('%s fails the held row of the order it names', async (type, code) => {
    const results = [held()];
    const out = await settle(results, captureEvent(type, 'ORDER1'));
    expect(out).toMatchObject({ handled: true, related_payment_id: 'row-1' });
    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({ status: 'failed', error_code: code });
  });

  it('releases the held row when the event matches neither id (#1567)', async () => {
    const results = [held()];
    await settle(results, captureEvent('PAYMENT.CAPTURE.DENIED'));
    expect(results).toHaveLength(1);
    expect(results[0].status).toBe('failed');
  });

  it('leaves an unheld pending row alone (a new, uncaptured order)', async () => {
    const results = [held({ verification_method: null })];
    await settle(results, captureEvent('PAYMENT.CAPTURE.DENIED'));
    expect(results[0].status).toBe('pending');
    expect(results[1]).toMatchObject({
      status: 'failed',
      transaction_id: 'CAP1',
    });
  });

  it('does not release the held row for an event naming another order', async () => {
    const results = [held()];
    await settle(results, captureEvent('PAYMENT.CAPTURE.DENIED', 'ORDER2'));
    expect(results[0].status).toBe('pending');
  });

  it('throws, and settles nothing, when two held rows could be meant', async () => {
    const results = [held(), held({ id: 'row-2', transaction_id: 'ORDER2' })];
    await expect(
      settle(results, captureEvent('PAYMENT.CAPTURE.DENIED'))
    ).rejects.toThrow(/held PayPal payments/);
    expect(results.map((r) => r.status)).toEqual(['pending', 'pending']);
  });

  it('a reversal finds the fallback row by its capture id', async () => {
    const results = [held({ transaction_id: 'CAP1' })];
    await settle(results, reversalEvent());
    expect(results[0]).toMatchObject({
      status: 'failed',
      error_code: 'capture_reversed',
    });
  });

  it('a reversal finds the checkout row through the order PayPal names', async () => {
    const results = [held()];
    const lookup = vi.fn(paypalSaysOrder1);
    await settle(results, reversalEvent(), lookup);
    expect(lookup).toHaveBeenCalledWith('CAP1');
    expect(results[0]).toMatchObject({
      status: 'failed',
      error_code: 'capture_reversed',
    });
  });

  it('a reversal of a succeeded payment leaves it, and any other held one', async () => {
    const results = [
      held({ status: 'succeeded' }),
      held({ id: 'row-2', transaction_id: 'ORDER2' }),
    ];
    await settle(results, reversalEvent());
    expect(results.map((r) => r.status)).toEqual(['succeeded', 'pending']);
    expect(console.error).toHaveBeenCalled();
  });

  it('a reversal PayPal cannot place releases nothing and adds no row', async () => {
    const results = [held()];
    const out = await settle(results, reversalEvent(), async () => ({}));
    expect(out).toMatchObject({ reason: 'no_payment_for_reversal' });
    expect(results).toHaveLength(1);
    expect(results[0].status).toBe('pending');
  });

  it('a failed lookup throws, so the event is retried', async () => {
    const results = [held()];
    await expect(
      settle(results, reversalEvent(), async () => {
        throw new Error('PayPal capture lookup failed (503)');
      })
    ).rejects.toThrow(/503/);
    expect(results[0].status).toBe('pending');
  });

  it('a reversal that carries no reference of ours reads it off the capture', async () => {
    const results = [held()];
    const event = reversalEvent();
    event.resource.custom_id = '';
    await settle(results, event);
    expect(results[0]).toMatchObject({
      status: 'failed',
      error_code: 'capture_reversed',
    });
  });

  it('a reversal of a capture that was never ours settles nothing', async () => {
    const results = [held()];
    const event = reversalEvent();
    event.resource.custom_id = '';
    const out = await settle(results, event, async () => ({}));
    expect(out).toMatchObject({ handled: false, reason: 'not_our_intent' });
    expect(results[0].status).toBe('pending');
  });

  it('leaves a row that was marked paid between the read and the write', async () => {
    const results = [held()];
    const db = stub(results, () => {
      results[0].status = 'succeeded';
    });
    await settleFailedCapture(
      db,
      captureEvent('PAYMENT.CAPTURE.DENIED', 'ORDER1'),
      paypalSaysOrder1
    );
    expect(results[0].status).toBe('succeeded');
    expect(results[0].error_code).toBeUndefined();
  });

  // Both lookups: by id (the event names the order) and the held row (it names none).
  it.each([
    ['another purchase', { intent_id: 'other' }],
    ['another provider', { provider: 'stripe' }],
  ])('never settles a row of %s', async (_name, over) => {
    for (const orderId of ['ORDER1', undefined]) {
      const results = [held(over)];
      await settle(results, captureEvent('PAYMENT.CAPTURE.DENIED', orderId));
      expect(results[0].status).toBe('pending');
    }
  });

  it('finds the held row past an earlier failed attempt', async () => {
    const earlier = held({
      id: 'row-0',
      transaction_id: 'ORDER0',
      status: 'failed',
    });
    const results = [earlier, held()];
    await settle(results, captureEvent('PAYMENT.CAPTURE.DENIED'));
    expect(results).toHaveLength(2);
    expect(results[1]).toMatchObject({
      status: 'failed',
      error_code: 'capture_denied',
    });
  });

  it('ignores a reference that was never ours', async () => {
    const results = [held()];
    const event = captureEvent('PAYMENT.CAPTURE.DENIED', 'ORDER1');
    event.resource.custom_id = 'INV2-ABCD';
    const out = await settle(results, event);
    expect(out).toMatchObject({ handled: false, reason: 'not_our_intent' });
    expect(results[0].status).toBe('pending');
  });
});

describe('fetchCapture', () => {
  const env = () => 'x';
  const reply = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status });

  it('reads the order id and our reference off the capture', async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(reply({ access_token: 't' }))
      .mockResolvedValueOnce(
        reply({
          custom_id: INTENT,
          supplementary_data: { related_ids: { order_id: 'ORDER1' } },
        })
      );
    const refs = await fetchCapture('https://pp', env, 'CAP1', fetchImpl);
    expect(refs).toEqual({ orderId: 'ORDER1', customId: INTENT });
    expect(fetchImpl.mock.calls[1][0]).toBe(
      'https://pp/v2/payments/captures/CAP1'
    );
  });

  it('throws when PayPal refuses the lookup', async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(reply({ access_token: 't' }))
      .mockResolvedValueOnce(reply({}, 500));
    await expect(
      fetchCapture('https://pp', env, 'CAP1', fetchImpl)
    ).rejects.toThrow(/500/);
  });
});
