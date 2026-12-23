/**
 * A refund reaches the books (#1635). A FULL refund marks the payment and its order `refunded`.
 * A PART refund changes nothing: it gives the event up with a prefix that
 * scripts/ci/check-webhook-liveness.mjs counts, so a person decides what the order should be.
 *
 * MATCHED BY THE PROVIDER'S OWN PAYMENT IDS, NEVER BY THE INTENT. A second charge on one intent
 * has no payment_results row, so refunding it must find nothing: matching on the intent would
 * mark the good payment, and its order, refunded.
 *
 * Dependency-free apart from its two siblings: it takes the Supabase client as a parameter, so
 * vitest drives it (tests/unit/refund.test.ts). Nothing in CI executes an Edge Function.
 */

import { reversedCaptureId } from './capture-failure.ts';
import { chainIntentIds } from './payment-chain.ts';
import { NeverRetryError } from './second-charge.ts';

/** What processing_error starts with for a part refund. The liveness check counts it. */
export const PARTIAL_REFUND_PREFIX = 'partial_refund:';

export class PartialRefundError extends NeverRetryError {
  constructor(intentId: string, transactionId: string, detail: string) {
    super(
      `${PARTIAL_REFUND_PREFIX} intent ${intentId}, payment ${transactionId} was part refunded ` +
        `(${detail}). Nothing was changed; decide what the order should be.`
    );
    this.name = 'PartialRefundError';
  }
}

export interface Refund {
  provider: 'stripe' | 'paypal';
  /** Every id the refunded payment may be recorded under. */
  transactionIds: string[];
  full: boolean;
  /** For the alert: how much, in the provider's terms. */
  detail: string;
}

/** A `charge.refunded` event's charge. Null when it has no PaymentIntent, so it is not ours. */
export function stripeRefund(charge: any): Refund | null {
  const intent = charge.payment_intent;
  const id: string | undefined =
    typeof intent === 'string' ? intent : intent?.id;
  if (!id) return null;
  return {
    provider: 'stripe',
    transactionIds: [id],
    // Stripe sets this only when the whole charge has gone back.
    full: charge.refunded === true,
    detail: `${charge.amount_refunded} of ${charge.amount} ${charge.currency}`,
  };
}

/**
 * A `PAYMENT.CAPTURE.REFUNDED` event. Its resource is the refund, which says how much this one
 * gave back and not whether that was everything, so the capture is asked. Null when the event
 * names no capture. Throws when the capture reads neither way, so the delivery is retried.
 */
export async function paypalRefund(
  event: any,
  lookupCapture: (
    captureId: string
  ) => Promise<{ orderId?: string; status?: string }>
): Promise<Refund | null> {
  const resource = event.resource;
  const captureId = reversedCaptureId(resource);
  if (!captureId) return null;

  const { orderId, status } = await lookupCapture(captureId);
  if (status !== 'REFUNDED' && status !== 'PARTIALLY_REFUNDED') {
    throw new Error(
      `PayPal capture ${captureId} reads ${status} after a refund event`
    );
  }
  return {
    provider: 'paypal',
    transactionIds: [orderId, captureId].filter((id): id is string => !!id),
    full: status === 'REFUNDED',
    detail: `${resource.amount?.value} ${resource.amount?.currency_code}, refund ${resource.id}`,
  };
}

/**
 * Whether this payment is already recorded as refunded. A success event that arrives after the
 * refund must not write it back as paid. Throws on a read error.
 */
export async function wasRefunded(
  supabase: any,
  provider: Refund['provider'],
  transactionIds: readonly string[]
): Promise<boolean> {
  const { data, error } = await supabase
    .from('payment_results')
    .select('id')
    .eq('provider', provider)
    .in('transaction_id', [...transactionIds])
    .eq('status', 'refunded')
    .limit(1);
  if (error) throw error;
  return (data ?? []).length > 0;
}

/**
 * Apply a refund. Safe to run again: every write sets a fixed value. Throws on any read or write
 * error so the delivery is retried, and throws PartialRefundError for a part refund.
 */
export async function settleRefund(
  supabase: any,
  refund: Refund
): Promise<{
  handled: boolean;
  reason?: string;
  related_payment_id?: string;
}> {
  const { data: rows, error: readError } = await supabase
    .from('payment_results')
    .select('id, intent_id, status, transaction_id')
    .eq('provider', refund.provider)
    .in('transaction_id', refund.transactionIds);
  if (readError) throw readError;

  if (!rows?.length) {
    console.warn(
      `refund: no ${refund.provider} payment recorded as ${refund.transactionIds.join(' / ')} (${refund.detail})`
    );
    return { handled: false, reason: 'no_payment_for_refund' };
  }
  const payment = rows[0];

  if (!refund.full) {
    // A part refund delivered late, after the rest went back too, is old news.
    if (rows.every((row: any) => row.status === 'refunded')) {
      return { handled: false, reason: 'payment_already_refunded' };
    }
    throw new PartialRefundError(
      payment.intent_id,
      payment.transaction_id,
      refund.detail
    );
  }

  const { error: paymentError } = await supabase
    .from('payment_results')
    .update({ status: 'refunded', updated_at: new Date().toISOString() })
    .in(
      'id',
      rows.map((row: any) => row.id)
    );
  if (paymentError) throw paymentError;

  // The order hangs off the purchase, which may be a retry or more above the intent paid.
  const chain = await chainIntentIds(supabase, payment.intent_id);

  // Another payment in the chain still standing means the buyer has still paid for the order:
  // this was a duplicate charge being given back (#1338).
  const { data: standing, error: standingError } = await supabase
    .from('payment_results')
    .select('id')
    .in('intent_id', chain)
    .eq('status', 'succeeded')
    .limit(1);
  if (standingError) throw standingError;

  if (!standing?.length) {
    const { error: orderError } = await supabase
      .from('orders')
      .update({ status: 'refunded' })
      .in('intent_id', chain)
      .neq('status', 'refunded');
    if (orderError) throw orderError;
  }

  return { handled: true, related_payment_id: payment.id };
}
