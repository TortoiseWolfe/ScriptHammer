import { describe, it, expect } from 'vitest';
import {
  ALREADY_PAID_MESSAGE,
  MAX_CHAIN_HOPS,
  chainAlreadyPaid,
  chainHasPending,
  chainIntentIds,
  gateOnChainPaid,
} from '../../supabase/functions/_shared/payment-chain';
import { RETRY_LIMIT } from '../../supabase/functions/create-order/resolve';
import { MAX_RETRY_HOPS } from '../../supabase/functions/_shared/advance-order';

/**
 * Whether a payment's retry chain is already paid, and the gate every money-moving Edge Function
 * runs before it moves money (#1342).
 *
 * chainAlreadyPaid was create-order's (#1338), where it stops a retry of a paid purchase. But a
 * retry is not the only way to pay one purchase twice: nothing stopped a second Stripe session or
 * PayPal order being opened for an intent already paid, and nothing stopped a PayPal order being
 * captured after another attempt in its chain succeeded. So it now lives in _shared, and
 * create-stripe-checkout, create-paypal-order and capture-paypal-order all ask it first.
 *
 * chainHasPending (#1349) checks for PENDING PayPal captures (eCheck, review holds) that are
 * payments in flight — the buyer has authorized them and PayPal may complete them later.
 */
describe('chainAlreadyPaid', () => {
  type Row = Record<string, unknown>;
  /**
   * payment_intents by id (maybeSingle) and by a set of parents (.in); payment_results filtered
   * by the intent set AND by status, so deleting the status filter fails a test.
   */
  function stub({
    intents = {} as Record<string, Row>,
    results = [] as { intent_id: string; status: string }[],
    /** Fails the ANCESTOR read only; childError and paidError fail the other two. */
    error = null as unknown,
    childError = null as unknown,
    paidError = null as unknown,
  } = {}) {
    const from = (table: string) => {
      const f: { eq: Record<string, unknown>; in: Record<string, unknown[]> } =
        {
          eq: {},
          in: {},
        };
      const chain: Record<string, unknown> = {};
      chain.select = () => chain;
      chain.eq = (c: string, v: unknown) => {
        f.eq[c] = v;
        return chain;
      };
      chain.in = (c: string, v: unknown[]) => {
        f.in[c] = v;
        return chain;
      };
      chain.limit = () => chain;
      chain.maybeSingle = async () => {
        if (error) return { data: null, error };
        return { data: intents[String(f.eq.id)] ?? null, error: null };
      };
      chain.then = (res: (v: unknown) => unknown) => {
        if (table === 'payment_intents') {
          if (childError)
            return Promise.resolve({ data: null, error: childError }).then(res);
          // chainIntentIds walks up (by parent_intent_id) then down (by children)
          // Upward walk: query by id, select parent_intent_id
          if (f.eq.id !== undefined) {
            const intent = intents[String(f.eq.id)];
            return Promise.resolve({ data: intent ?? null, error: null }).then(
              res
            );
          }
          // Downward walk: query by parent_intent_id in set
          const parents = f.in.parent_intent_id ?? [];
          const kids = Object.values(intents).filter((r) =>
            parents.includes(r.parent_intent_id)
          );
          return Promise.resolve({ data: kids, error: null }).then(res);
        }
        if (paidError)
          return Promise.resolve({ data: null, error: paidError }).then(res);
        const ids = f.in.intent_id ?? [];
        const hits = results
          .filter(
            (r) =>
              ids.includes(r.intent_id) &&
              (f.eq.status === undefined || r.status === f.eq.status)
          )
          .map((r) => ({ id: `pr-${r.intent_id}` }));
        return Promise.resolve({ data: hits, error: null }).then(res);
      };
      return chain;
    };
    return { from };
  }

  const P = { id: 'int-1', parent_intent_id: null };
  const C1 = { id: 'int-2', parent_intent_id: 'int-1' };
  const C2 = { id: 'int-3', parent_intent_id: 'int-2' };
  const chain = { 'int-1': P, 'int-2': C1, 'int-3': C2 };
  const paid = (intent_id: string) => [{ intent_id, status: 'succeeded' }];

  it('is false when nothing in the chain succeeded', async () => {
    expect(await chainAlreadyPaid(stub({ intents: chain }), 'int-2')).toBe(
      false
    );
  });

  it('counts only SUCCEEDED: a failed or pending attempt is what a retry follows', async () => {
    // Without the status filter every legitimate retry would be refused for good.
    for (const status of ['failed', 'pending']) {
      const sb = stub({
        intents: chain,
        results: [{ intent_id: 'int-1', status }],
      });
      expect(await chainAlreadyPaid(sb, 'int-1')).toBe(false);
    }
  });

  it('sees a succeeded payment on an ancestor', async () => {
    expect(
      await chainAlreadyPaid(
        stub({ intents: chain, results: paid('int-1') }),
        'int-3'
      )
    ).toBe(true);
  });

  it('sees a succeeded payment on a direct child', async () => {
    expect(
      await chainAlreadyPaid(
        stub({ intents: chain, results: paid('int-2') }),
        'int-1'
      )
    ).toBe(true);
  });

  it('sees a succeeded GRANDCHILD when the purchase is retried (blind review, #1338)', async () => {
    // P -> C1 -> C2, C2 paid, buyer presses Retry on P in an old tab. The insert would dedupe to
    // C1 and hand it back for checkout, so C1 could be charged a second time.
    expect(
      await chainAlreadyPaid(
        stub({ intents: chain, results: paid('int-3') }),
        'int-1'
      )
    ).toBe(true);
  });

  it('sees a paid sibling branch reached through the purchase', async () => {
    // Retrying C1 when C2 (its child) was paid: found by walking up to P and back down.
    expect(
      await chainAlreadyPaid(
        stub({ intents: chain, results: paid('int-3') }),
        'int-2'
      )
    ).toBe(true);
  });

  it('chainIntentIds returns the WHOLE chain from any member (#1345)', async () => {
    // create-stripe-checkout expires every open session in the chain, so it needs the same set
    // the paid check walks: up to the purchase, then every descendant.
    for (const from of ['int-1', 'int-2', 'int-3']) {
      expect(
        (await chainIntentIds(stub({ intents: chain }), from)).sort()
      ).toEqual(['int-1', 'int-2', 'int-3']);
    }
  });

  it('throws on a read error, so the retry fails closed rather than risking a second charge', async () => {
    // Each of the three reads separately: the ancestor walk, the descendants, and the payments.
    for (const sb of [
      stub({ error: { code: '08006' } }),
      stub({ intents: chain, childError: { code: '08006' } }),
      stub({ intents: chain, paidError: { code: '08006' } }),
    ]) {
      await expect(chainAlreadyPaid(sb, 'int-1')).rejects.toMatchObject({
        code: '08006',
      });
    }
  });
});

describe('chainHasPending (#1349)', () => {
  type Row = Record<string, unknown>;
  /** Stub that also supports the pending status filter. */
  function stubPending({
    intents = {} as Record<string, Row>,
    results = [] as {
      intent_id: string;
      status: string;
      provider?: string;
      verification_method?: string | null;
    }[],
    error = null as unknown,
    childError = null as unknown,
    pendingError = null as unknown,
  } = {}) {
    const from = (table: string) => {
      const f: { eq: Record<string, unknown>; in: Record<string, unknown[]> } =
        {
          eq: {},
          in: {},
        };
      const chain: Record<string, unknown> = {};
      chain.select = () => chain;
      chain.eq = (c: string, v: unknown) => {
        f.eq[c] = v;
        return chain;
      };
      chain.in = (c: string, v: unknown[]) => {
        f.in[c] = v;
        return chain;
      };
      chain.limit = () => chain;
      chain.maybeSingle = async () => {
        if (error) return { data: null, error };
        return { data: intents[String(f.eq.id)] ?? null, error: null };
      };
      chain.then = (res: (v: unknown) => unknown) => {
        if (table === 'payment_intents') {
          if (childError)
            return Promise.resolve({ data: null, error: childError }).then(res);
          // chainIntentIds walks up (by parent_intent_id) then down (by children)
          if (f.eq.id !== undefined) {
            const intent = intents[String(f.eq.id)];
            return Promise.resolve({ data: intent ?? null, error: null }).then(
              res
            );
          }
          const parents = f.in.parent_intent_id ?? [];
          const kids = Object.values(intents).filter((r) =>
            parents.includes(r.parent_intent_id)
          );
          return Promise.resolve({ data: kids, error: null }).then(res);
        }
        if (pendingError)
          return Promise.resolve({ data: null, error: pendingError }).then(res);
        const ids = f.in.intent_id ?? [];
        const hits = results
          .filter(
            (r) =>
              ids.includes(r.intent_id) &&
              Object.entries(f.eq).every(
                ([col, val]) => (r as Record<string, unknown>)[col] === val
              )
          )
          .map((r) => ({ id: `pr-${r.intent_id}` }));
        return Promise.resolve({ data: hits, error: null }).then(res);
      };
      return chain;
    };
    return { from };
  }

  const P = { id: 'int-1', parent_intent_id: null };
  const C1 = { id: 'int-2', parent_intent_id: 'int-1' };
  const C2 = { id: 'int-3', parent_intent_id: 'int-2' };
  const chain = { 'int-1': P, 'int-2': C1, 'int-3': C2 };
  // The row capture-paypal-order leaves when PayPal answers the capture PENDING: the only
  // 'pending' row that means "a payment is in flight".
  const pending = (intent_id: string) => [
    {
      intent_id,
      status: 'pending',
      provider: 'paypal',
      verification_method: 'redirect',
    },
  ];

  it('is false when nothing in the chain is pending', async () => {
    expect(
      await chainHasPending(stubPending({ intents: chain }), 'int-2')
    ).toBe(false);
  });

  it('counts only PENDING: succeeded and failed do not count', async () => {
    for (const status of ['succeeded', 'failed']) {
      const sb = stubPending({
        intents: chain,
        results: [{ intent_id: 'int-1', status }],
      });
      expect(await chainHasPending(sb, 'int-1')).toBe(false);
    }
  });

  it('does NOT count a fresh, uncaptured PayPal order: create-paypal-order writes it as pending', async () => {
    // Counting it would refuse every purchase after one abandoned approval.
    const sb = stubPending({
      intents: chain,
      results: [
        {
          intent_id: 'int-1',
          status: 'pending',
          provider: 'paypal',
          verification_method: null,
        },
      ],
    });
    expect(await chainHasPending(sb, 'int-1')).toBe(false);
  });

  it('does NOT count a Stripe session that is unpaid: stripe-webhook writes it as pending', async () => {
    const sb = stubPending({
      intents: chain,
      results: [
        {
          intent_id: 'int-1',
          status: 'pending',
          provider: 'stripe',
          verification_method: 'webhook',
        },
      ],
    });
    expect(await chainHasPending(sb, 'int-1')).toBe(false);
  });

  it('sees a pending payment on an ancestor', async () => {
    expect(
      await chainHasPending(
        stubPending({ intents: chain, results: pending('int-1') }),
        'int-3'
      )
    ).toBe(true);
  });

  it('sees a pending payment on a direct child', async () => {
    expect(
      await chainHasPending(
        stubPending({ intents: chain, results: pending('int-2') }),
        'int-1'
      )
    ).toBe(true);
  });

  it('sees a pending GRANDCHILD when the purchase is retried', async () => {
    expect(
      await chainHasPending(
        stubPending({ intents: chain, results: pending('int-3') }),
        'int-1'
      )
    ).toBe(true);
  });

  it('throws on a read error, so the caller fails closed', async () => {
    for (const sb of [
      stubPending({ error: { code: '08006' } }),
      stubPending({ intents: chain, childError: { code: '08006' } }),
      stubPending({ intents: chain, pendingError: { code: '08006' } }),
    ]) {
      await expect(chainHasPending(sb, 'int-1')).rejects.toMatchObject({
        code: '08006',
      });
    }
  });
});

describe('gateOnChainPaid: what each money-moving function does with the answer', () => {
  /** The smallest stub chainAlreadyPaid/chainHasPending accept: one intent, optionally paid/pending, optionally failing. */
  function oneIntent({
    paid = false,
    pending = false,
    refunded = false,
    fail = false,
  }: {
    paid?: boolean;
    pending?: boolean;
    refunded?: boolean;
    fail?: boolean;
  } = {}) {
    const from = (table: string) => {
      const f: { eq: Record<string, unknown> } = { eq: {} };
      const chain: Record<string, unknown> = {};
      for (const m of ['select', 'eq', 'in', 'limit']) chain[m] = () => chain;
      chain.eq = (c: string, v: unknown) => {
        f.eq[c] = v;
        return chain;
      };
      chain.maybeSingle = async () =>
        fail
          ? { data: null, error: { code: '08006' } }
          : { data: { id: 'int-1', parent_intent_id: null }, error: null };
      chain.then = (res: (v: unknown) => unknown) => {
        if (table === 'payment_intents') {
          // chainIntentIds walks up (parent_intent_id) then down (children)
          // For a single intent with no parent/children, both walks return empty
          return Promise.resolve({ data: [], error: null }).then(res);
        }
        // payment_results query for paid/pending check
        // chainAlreadyPaid queries with .eq('status', 'succeeded')
        // chainHasPending queries with .eq('status', 'pending')
        const statusFilter = f.eq.status;
        return Promise.resolve({
          data:
            statusFilter === 'succeeded'
              ? paid
                ? [{ id: 'pr-1' }]
                : []
              : statusFilter === 'refunded'
                ? refunded
                  ? [{ id: 'pr-1' }]
                  : []
                : statusFilter === 'pending'
                  ? pending
                    ? [{ id: 'pr-1', status: 'pending' }]
                    : []
                  : [],
          error: null,
        }).then(res);
      };
      return chain;
    };
    return { from };
  }

  it('proceeds when nothing in the chain is paid or pending', async () => {
    expect(await gateOnChainPaid(oneIntent(), 'int-1')).toEqual({
      kind: 'proceed',
    });
  });

  it('refuses with 409 and the same sentence create-order uses, when the chain is paid', async () => {
    const gate = await gateOnChainPaid(oneIntent({ paid: true }), 'int-1');
    expect(gate).toEqual({
      kind: 'refuse',
      status: 409,
      code: 'already_paid',
      error: ALREADY_PAID_MESSAGE,
    });
    // One wording for one fact, whichever door the buyer came through.
    expect(ALREADY_PAID_MESSAGE).toBe(
      'This payment has already gone through, so it has not been charged again.'
    );
  });

  it('refuses a refunded purchase: the order reads refunded, so a new charge would buy nothing (#1635)', async () => {
    expect(
      await gateOnChainPaid(oneIntent({ refunded: true }), 'int-1')
    ).toEqual({
      kind: 'refuse',
      status: 409,
      code: 'refunded',
      error: 'This payment was refunded. Start a new purchase to pay again.',
    });
  });

  it('says already paid when another payment in the chain still stands (a duplicate given back)', async () => {
    const gate = await gateOnChainPaid(
      oneIntent({ paid: true, refunded: true }),
      'int-1'
    );
    expect(gate).toMatchObject({ code: 'already_paid' });
  });

  it('refuses with 409 when there is a PENDING payment in the chain (#1349)', async () => {
    const gate = await gateOnChainPaid(oneIntent({ pending: true }), 'int-1');
    expect(gate).toEqual({
      kind: 'refuse',
      status: 409,
      code: 'pending_payment',
      error:
        'Your PayPal payment is still processing. Please wait for it before paying another way.',
    });
  });

  it('refuses with 500 when the paid check cannot be read: no money moves on a guess', async () => {
    expect(await gateOnChainPaid(oneIntent({ fail: true }), 'int-1')).toEqual({
      kind: 'refuse',
      status: 500,
      code: 'paid_check_failed',
      error:
        'Could not confirm this payment is not already paid. Please try again.',
    });
  });

  it('refuses with 500 when the pending check cannot be read', async () => {
    // Stub that fails only the pending read (second payment_results query)
    // We can't easily distinguish, so fail both for this test
    const from = (table: string) => {
      const chain: Record<string, unknown> = {};
      for (const m of ['select', 'eq', 'in', 'limit']) chain[m] = () => chain;
      chain.maybeSingle = async () => ({
        data: { id: 'int-1', parent_intent_id: null },
        error: null,
      });
      chain.then = (res: (v: unknown) => unknown) => {
        if (table === 'payment_intents') {
          return Promise.resolve({ data: [], error: null }).then(res);
        }
        // First call (paid check) succeeds, second call (pending check) fails
        return Promise.resolve({ data: [], error: { code: '08006' } }).then(
          res
        );
      };
      return chain;
    };
    const sb = { from };
    const gate = await gateOnChainPaid(sb, 'int-1');
    expect(gate).toEqual({
      kind: 'refuse',
      status: 500,
      code: 'paid_check_failed',
      error:
        'Could not confirm this payment is not already paid. Please try again.',
    });
  });
});

describe('gateOnChainPaid: a failed pending read', () => {
  it('refuses with 500 and says the PENDING check failed, not that the chain is paid', async () => {
    const from = (table: string) => {
      const f: { eq: Record<string, unknown> } = { eq: {} };
      const chain: Record<string, unknown> = {};
      for (const m of ['select', 'in', 'limit']) chain[m] = () => chain;
      chain.eq = (c: string, v: unknown) => {
        f.eq[c] = v;
        return chain;
      };
      chain.maybeSingle = async () => ({
        data: { id: 'int-1', parent_intent_id: null },
        error: null,
      });
      chain.then = (res: (v: unknown) => unknown) => {
        if (table === 'payment_intents')
          return Promise.resolve({ data: [], error: null }).then(res);
        // Only the pending read fails: the paid read (status 'succeeded') succeeds.
        return Promise.resolve(
          f.eq.status === 'pending'
            ? { data: null, error: { code: '08006' } }
            : { data: [], error: null }
        ).then(res);
      };
      return chain;
    };
    const gate = await gateOnChainPaid({ from }, 'int-1');
    expect(gate).toMatchObject({
      kind: 'refuse',
      status: 500,
      code: 'paid_check_failed',
    });
    expect((gate as { error: string }).error).toContain('still processing');
  });
});

describe('the chain bound agrees with the other two walkers', () => {
  it('is RETRY_LIMIT + 1, the same as the webhooks walk', () => {
    expect(MAX_CHAIN_HOPS).toBe(RETRY_LIMIT + 1);
    expect(MAX_CHAIN_HOPS).toBe(MAX_RETRY_HOPS);
  });
});
