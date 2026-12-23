/**
 * A PayPal capture that did not pay, or was taken back: PAYMENT.CAPTURE.DENIED (#1349),
 * DECLINED and REVERSED (#1569). Each settles a still-pending row to `failed`, which is what
 * releases the purchase chain (`chainHasPending`).
 *
 * Here, not inline in paypal-webhook, so vitest can drive it with a stub
 * (`tests/unit/capture-failure.test.ts`): nothing in CI executes an Edge Function.
 *
 * TWO RESOURCE SHAPES. DENIED and DECLINED carry the CAPTURE: `resource.id` is the capture and
 * `supplementary_data.related_ids.order_id` its order. REVERSED carries a REFUND: `resource.id`
 * is the refund, and the capture it reverses is the `up` link. A refund names no order, and the
 * row capture-paypal-order keeps is keyed by order id, so PayPal is asked which order it was. It
 * may name no intent either (PayPal's published refund sample has no `custom_id`), so that is
 * read off the same capture.
 */

import { getPayPalAccessToken, type EnvReader } from './paypal.ts';
import { isOurIntentRef, type WebhookHandlerResult } from './webhook-types.ts';

export interface CaptureRefs {
  orderId?: string;
  customId?: string;
  /** The capture's own status, e.g. REFUNDED or PARTIALLY_REFUNDED (#1635). */
  status?: string;
}

/** The order and our reference on a capture, asked of PayPal. Throws so the event is retried. */
export async function fetchCapture(
  apiBase: string,
  readEnv: EnvReader,
  captureId: string,
  fetchImpl: typeof fetch = fetch
): Promise<CaptureRefs> {
  const token = await getPayPalAccessToken(apiBase, readEnv, fetchImpl);
  const res = await fetchImpl(
    `${apiBase}/v2/payments/captures/${encodeURIComponent(captureId)}`,
    { headers: { Authorization: `Bearer ${token}` } }
  );
  if (!res.ok) {
    throw new Error(`PayPal capture lookup failed (${res.status})`);
  }
  const capture = await res.json();
  return {
    orderId: capture?.supplementary_data?.related_ids?.order_id,
    customId: capture?.custom_id,
    status: capture?.status,
  };
}

const OUTCOMES: Record<string, { code: string; message: string }> = {
  'PAYMENT.CAPTURE.DENIED': {
    code: 'capture_denied',
    message: 'PayPal capture was denied',
  },
  'PAYMENT.CAPTURE.DECLINED': {
    code: 'capture_declined',
    message: 'PayPal capture was declined',
  },
  'PAYMENT.CAPTURE.REVERSED': {
    code: 'capture_reversed',
    message: 'PayPal capture was reversed',
  },
};

/** The capture a refund resource points back to, from its `up` link. */
export function reversedCaptureId(resource: any): string | undefined {
  const up = resource.links?.find?.((link: any) => link?.rel === 'up')?.href;
  return typeof up === 'string'
    ? up.match(/\/captures\/([^/?#]+)/)?.[1]
    : undefined;
}

export async function settleFailedCapture(
  supabase: any,
  event: any,
  lookupCapture: (captureId: string) => Promise<CaptureRefs>
): Promise<WebhookHandlerResult> {
  const resource = event.resource;
  const reversal = event.event_type === 'PAYMENT.CAPTURE.REVERSED';
  const outcome =
    OUTCOMES[event.event_type] ?? OUTCOMES['PAYMENT.CAPTURE.DENIED'];

  // A reversal that carries the capture itself, not a refund, names it in `resource.id`.
  const captureId: string | undefined = reversal
    ? (reversedCaptureId(resource) ??
      (event.resource_type === 'capture' ? resource.id : undefined))
    : resource.id;
  let orderId: string | undefined =
    resource.supplementary_data?.related_ids?.order_id;

  // Same intent resolution as handlePaymentCompleted
  let intentId = resource.custom_id || resource.invoice_id;
  if (reversal && captureId && (!orderId || !isOurIntentRef(intentId))) {
    const capture = await lookupCapture(captureId);
    orderId ||= capture.orderId;
    if (!isOurIntentRef(intentId)) intentId = capture.customId;
  }
  if (!isOurIntentRef(intentId)) {
    return { handled: false, reason: 'not_our_intent' };
  }

  const { data: intent, error: intentError } = await supabase
    .from('payment_intents')
    .select('*')
    .eq('id', intentId)
    .maybeSingle();
  if (intentError) throw intentError;
  if (!intent) return { handled: false };

  /** Every id this payment may be recorded under: its order and its capture. */
  const ownIds = [orderId, captureId].filter(
    (v): v is string => typeof v === 'string' && v.length > 0
  );

  const settle = async (rowId: string) => {
    const { error } = await supabase
      .from('payment_results')
      .update({
        status: 'failed',
        error_code: outcome.code,
        error_message: outcome.message,
        updated_at: new Date().toISOString(),
      })
      .eq('id', rowId)
      // The COMPLETED webhook can mark the row paid between the read below and this write.
      .eq('status', 'pending');
    if (error) throw error;
  };

  // Every row this payment may be recorded under: its order id (the row capture-paypal-order
  // keeps) and its capture id (the fallback row inserted below on an earlier delivery). Looking
  // up only one of them would miss the other on a replay and insert a second failed row.
  let rows: { id: string; status: string }[] = [];
  if (ownIds.length > 0) {
    const { data, error } = await supabase
      .from('payment_results')
      .select('id, status')
      .eq('intent_id', intent.id)
      .eq('provider', 'paypal')
      .in('transaction_id', ownIds);
    if (error) throw error;
    rows = data ?? [];
  }

  if (rows.length > 0) {
    // Only transition rows that are still pending. A succeeded row (race with the COMPLETED
    // webhook) or an already failed one is left alone, so a replay changes nothing.
    for (const row of rows) {
      if (row.status === 'pending') await settle(row.id);
      else if (reversal && row.status === 'succeeded') {
        console.error(
          `paypal-webhook: PayPal reversed a payment recorded as succeeded (intent ${intent.id}, event ${event.id}). The row is unchanged; check the payment in PayPal.`
        );
      }
    }
    return { handled: true, related_payment_id: rows[0].id };
  }

  // NO ROW MATCHED, AND THE EVENT NAMES NO ORDER (#1567). The row capture-paypal-order keeps is
  // keyed by order id, so the event cannot be matched to it and the buyer would stay blocked. The
  // held row is found by the same pair chainHasPending blocks on. A named order that matches no
  // row is some other attempt, so that one releases nothing. Never for a reversal: it takes back
  // money that already moved, so a payment still held is a different one.
  if (!reversal && !orderId) {
    const { data: held, error: heldError } = await supabase
      .from('payment_results')
      .select('id')
      .eq('intent_id', intent.id)
      .eq('provider', 'paypal')
      .eq('status', 'pending')
      .eq('verification_method', 'redirect');
    if (heldError) throw heldError;
    if (held && held.length === 1) {
      await settle(held[0].id);
      return { handled: true, related_payment_id: held[0].id };
    }
    if (held && held.length > 1) {
      // Which one failed cannot be known. Throwing retries, then trips the liveness alarm.
      throw new Error(
        `${held.length} held PayPal payments on intent ${intent.id} and the event names none of them; check them in PayPal`
      );
    }
  }

  if (reversal) {
    // A reversal is money going back, not a new attempt, so no `failed` row is invented for it.
    console.error(
      `paypal-webhook: PayPal reversed a capture that matches no payment row (intent ${intent.id}, event ${event.id}); check the payment in PayPal.`
    );
    return { handled: false, reason: 'no_payment_for_reversal' };
  }

  // No existing row — insert a failed row so the attempt is recorded.
  // This mirrors the fallback in handlePaymentCompleted.
  const { data: inserted, error: insertError } = await supabase
    .from('payment_results')
    .insert({
      intent_id: intent.id,
      provider: 'paypal',
      transaction_id: captureId,
      status: 'failed',
      error_code: outcome.code,
      error_message: outcome.message,
      webhook_verified: true,
      verification_method: 'webhook',
    })
    .select()
    .single();

  if (insertError) throw insertError;
  return { handled: true, related_payment_id: inserted.id };
}
