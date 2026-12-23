/**
 * A refund reaches the books (#1635). A full refund marks the payment and its order `refunded`;
 * a part refund changes nothing and raises an alert. Stripe and PayPal.
 *
 * The logic lives in `_shared/refund.ts` so vitest can drive it: nothing in CI executes an Edge
 * Function. The two webhooks are checked for calling it at the bottom.
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  PartialRefundError,
  PARTIAL_REFUND_PREFIX,
  paypalRefund,
  settleRefund,
  stripeRefund,
  wasRefunded,
  type Refund,
} from '../../supabase/functions/_shared/refund';
import { retryable } from '../../supabase/functions/_shared/second-charge';

type Row = Record<string, any>;

/** Enough of supabase-js for the queries refunds make, over plain arrays. */
function fakeDb(tables: Record<string, Row[]>, failOn?: string) {
  return {
    tables,
    from(table: string) {
      const filters: ((row: Row) => boolean)[] = [];
      let patch: Row | null = null;
      let max = Infinity;
      const run = () => {
        if (failOn === `${table}:${patch ? 'update' : 'select'}`) {
          return { data: null, error: new Error(`${failOn} failed`) };
        }
        const rows = (tables[table] ?? []).filter((r) =>
          filters.every((f) => f(r))
        );
        if (patch) for (const row of rows) Object.assign(row, patch);
        return { data: rows.slice(0, max).map((r) => ({ ...r })), error: null };
      };
      const query: any = {
        select: () => query,
        update: (p: Row) => ((patch = p), query),
        eq: (k: string, v: unknown) => (filters.push((r) => r[k] === v), query),
        neq: (k: string, v: unknown) => (
          filters.push((r) => r[k] !== v),
          query
        ),
        in: (k: string, v: unknown[]) => (
          filters.push((r) => v.includes(r[k])),
          query
        ),
        limit: (n: number) => ((max = n), query),
        maybeSingle: async () => {
          const { data, error } = run();
          return { data: data?.[0] ?? null, error };
        },
        then: (ok: any, bad: any) => Promise.resolve(run()).then(ok, bad),
      };
      return query;
    },
  };
}

const ROOT = '00000000-0000-4000-8000-000000000001';
const RETRY = '00000000-0000-4000-8000-000000000002';
const intent = (id: string, parent: string | null) => ({
  id,
  parent_intent_id: parent,
  amount: 5000,
  currency: 'usd',
  template_user_id: 'buyer',
});
const payment = (
  id: string,
  intentId: string,
  transaction: string,
  status = 'succeeded',
  provider = 'stripe'
) => ({
  id,
  intent_id: intentId,
  transaction_id: transaction,
  status,
  provider,
});
const books = (payments: Row[], orderStatus = 'paid') => ({
  payment_intents: [intent(ROOT, null), intent(RETRY, ROOT)],
  payment_results: payments,
  orders: [{ id: 'order-1', intent_id: ROOT, status: orderStatus }],
});
const full = (over: Partial<Refund> = {}): Refund => ({
  provider: 'stripe',
  transactionIds: ['pi_1'],
  full: true,
  detail: '5000 of 5000 usd',
  ...over,
});

describe('a full refund', () => {
  it('marks the payment and its order refunded', async () => {
    const db = fakeDb(books([payment('p1', ROOT, 'pi_1')]));
    const result = await settleRefund(db, full());
    expect(result).toEqual({ handled: true, related_payment_id: 'p1' });
    expect(db.tables.payment_results[0].status).toBe('refunded');
    expect(db.tables.orders[0].status).toBe('refunded');
  });

  it('reaches the order through a retried payment', async () => {
    const db = fakeDb(books([payment('p1', RETRY, 'pi_1')]));
    await settleRefund(db, full());
    expect(db.tables.orders[0].status).toBe('refunded');
  });

  it('marks an order refunded at any stage, such as already delivered', async () => {
    const db = fakeDb(books([payment('p1', ROOT, 'pi_1')], 'delivered'));
    await settleRefund(db, full());
    expect(db.tables.orders[0].status).toBe('refunded');
  });

  it('leaves the order paid when another payment in the chain still stands', async () => {
    // The buyer was charged twice and the duplicate is given back.
    const db = fakeDb(
      books([payment('p1', ROOT, 'pi_1'), payment('p2', RETRY, 'pi_2')])
    );
    await settleRefund(db, full({ transactionIds: ['pi_2'] }));
    expect(db.tables.payment_results.map((r) => r.status)).toEqual([
      'succeeded',
      'refunded',
    ]);
    expect(db.tables.orders[0].status).toBe('paid');
  });

  it('changes nothing for a charge that has no payment row', async () => {
    // A second charge on one intent is never written down; refunding it must not touch the first.
    const db = fakeDb(books([payment('p1', ROOT, 'pi_1')]));
    const result = await settleRefund(db, full({ transactionIds: ['pi_2'] }));
    expect(result).toEqual({
      handled: false,
      reason: 'no_payment_for_refund',
    });
    expect(db.tables.payment_results[0].status).toBe('succeeded');
    expect(db.tables.orders[0].status).toBe('paid');
  });

  it('matches only its own provider', async () => {
    const db = fakeDb(
      books([payment('p1', ROOT, 'pi_1', 'succeeded', 'paypal')])
    );
    await settleRefund(db, full());
    expect(db.tables.payment_results[0].status).toBe('succeeded');
  });

  it('finishes the order on a replay after the order write failed', async () => {
    const tables = books([payment('p1', ROOT, 'pi_1')]);
    await expect(
      settleRefund(fakeDb(tables, 'orders:update'), full())
    ).rejects.toThrow('orders:update failed');
    await settleRefund(fakeDb(tables), full());
    expect(tables.orders[0].status).toBe('refunded');
  });

  it.each(['payment_results:select', 'payment_results:update'])(
    'throws when %s fails, so the event is retried',
    async (failOn) => {
      const db = fakeDb(books([payment('p1', ROOT, 'pi_1')]), failOn);
      await expect(settleRefund(db, full())).rejects.toThrow(failOn);
    }
  );
});

describe('a part refund', () => {
  const part = full({ full: false, detail: '1000 of 5000 usd' });

  it('changes nothing and raises the alert', async () => {
    const db = fakeDb(books([payment('p1', ROOT, 'pi_1')]));
    const error = await settleRefund(db, part).catch((e) => e);
    expect(error).toBeInstanceOf(PartialRefundError);
    expect(error.message.startsWith(PARTIAL_REFUND_PREFIX)).toBe(true);
    expect(error.message).toContain('1000 of 5000 usd');
    expect(error.message).toContain(ROOT);
    expect(db.tables.payment_results[0].status).toBe('succeeded');
    expect(db.tables.orders[0].status).toBe('paid');
  });

  it('is never retried: the alert is the whole handling', () => {
    expect(retryable(true, new PartialRefundError(ROOT, 'pi_1', 'x'))).toBe(
      false
    );
  });
});

describe('a payment already refunded', () => {
  it('is recognised, so a late success event cannot mark it paid again', async () => {
    const db = fakeDb(books([payment('p1', ROOT, 'pi_1', 'refunded')]));
    expect(await wasRefunded(db, 'stripe', ['pi_1'])).toBe(true);
    expect(await wasRefunded(db, 'stripe', ['pi_2'])).toBe(false);
    expect(await wasRefunded(db, 'paypal', ['pi_1'])).toBe(false);
  });

  it('throws rather than guess when it cannot read', async () => {
    const db = fakeDb(books([]), 'payment_results:select');
    await expect(wasRefunded(db, 'stripe', ['pi_1'])).rejects.toThrow();
  });
});

describe('what each provider sends', () => {
  const charge = {
    payment_intent: 'pi_1',
    amount: 5000,
    amount_refunded: 5000,
    refunded: true,
    currency: 'usd',
  };

  it("Stripe: the charge's own `refunded` flag says whether it was all of it", () => {
    expect(stripeRefund(charge)).toEqual(full());
    expect(
      stripeRefund({ ...charge, amount_refunded: 1000, refunded: false })
    ).toMatchObject({ full: false, detail: '1000 of 5000 usd' });
    expect(stripeRefund({ ...charge, payment_intent: null })).toBeNull();
  });

  const event = {
    event_type: 'PAYMENT.CAPTURE.REFUNDED',
    resource_type: 'refund',
    resource: {
      id: 'REFUND1',
      amount: { value: '10.00', currency_code: 'USD' },
      links: [
        {
          rel: 'up',
          href: 'https://api.paypal.com/v2/payments/captures/CAP1',
        },
      ],
    },
  };
  const capture = (status: string) => async (id: string) => {
    expect(id).toBe('CAP1');
    return { orderId: 'ORDER1', status };
  };

  it("PayPal: the capture's status says whether it was all of it", async () => {
    expect(await paypalRefund(event, capture('REFUNDED'))).toEqual({
      provider: 'paypal',
      transactionIds: ['ORDER1', 'CAP1'],
      full: true,
      detail: '10.00 USD, refund REFUND1',
    });
    expect(
      await paypalRefund(event, capture('PARTIALLY_REFUNDED'))
    ).toMatchObject({ full: false });
  });

  it('PayPal: retries rather than guess when the capture says neither', async () => {
    await expect(paypalRefund(event, capture('COMPLETED'))).rejects.toThrow(
      'COMPLETED'
    );
  });

  it('PayPal: an event naming no capture is left alone', async () => {
    const lost = { ...event, resource: { id: 'REFUND1', links: [] } };
    expect(await paypalRefund(lost, capture('REFUNDED'))).toBeNull();
  });
});

describe('both webhooks use it', () => {
  it('capture-paypal-order does not capture a refunded order again', () => {
    const file = source('capture-paypal-order');
    expect(file).toContain("result.status === 'refunded'");
    expect(file.indexOf("result.status === 'refunded'")).toBeLessThan(
      file.indexOf('.update({')
    );
  });

  const source = (name: string) =>
    readFileSync(
      resolve(__dirname, `../../supabase/functions/${name}/index.ts`),
      'utf8'
    );
  /** Each success handler's body, which must look for a refund before it writes. */
  const body = (file: string, fn: string) =>
    file.slice(file.indexOf(`async function ${fn}(`)).split('\n}\n')[0];

  it.each([
    ['stripe-webhook', "case 'charge.refunded':"],
    ['paypal-webhook', "case 'PAYMENT.CAPTURE.REFUNDED':"],
  ])('%s handles the refund event', (name, branch) => {
    expect(source(name)).toContain(branch);
    expect(source(name)).toContain('settleRefund(');
  });

  it.each([
    ['stripe-webhook', 'handlePaymentIntentSucceeded'],
    ['stripe-webhook', 'handlePaymentCheckout'],
    ['paypal-webhook', 'handlePaymentCompleted'],
  ])('%s %s does not revive a refunded payment', (name, fn) => {
    const handler = body(source(name), fn);
    expect(handler).toContain('wasRefunded(');
    expect(handler.indexOf('wasRefunded(')).toBeLessThan(
      handler.indexOf('.insert(')
    );
  });
});

describe('a success write cannot undo a refund that landed first (#1635)', () => {
  // The index.ts files run nowhere in CI, so the guard in the write itself is pinned as source.
  it.each(['paypal-webhook', 'capture-paypal-order'])(
    '%s skips a refunded row when it updates',
    (fn) => {
      const source = readFileSync(`supabase/functions/${fn}/index.ts`, 'utf8');
      expect(source).toMatch(
        /\.update\(\{[^}]*status: (?:'succeeded'|recordedStatus),[^}]*\}\)\s*\.eq\([^)]*\)\s*\.neq\('status', 'refunded'\)/
      );
    }
  );
});
