/**
 * create-paypal-order Edge Function
 *
 * Creates a PayPal Order (intent=CAPTURE) for a one-off payment.
 *
 * Part of the payment Edge Functions epic (issue #100). Mirrors
 * create-stripe-checkout structure for the PayPal provider.
 *
 * REQUEST
 *   POST /functions/v1/create-paypal-order
 *   Authorization: Bearer <user JWT>
 *   Body: { payment_intent_id: string }
 *
 * RESPONSE
 *   200 OK: { orderId: string }
 *   400 Bad Request: { error: string } (validation / missing body fields / wrong type)
 *   401 Unauthorized: { error: string } (missing / invalid JWT)
 *   403 Forbidden: { error: string } (caller does not own the intent)
 *   404 Not Found: { error: string } (intent does not exist)
 *   409 Conflict: { error, code: 'already_paid' } (the purchase's retry chain is already paid, #1342)
 *   410 Gone: { error: string } (intent expired)
 *   500 Internal Server Error: { error: string } (PayPal call failed, or the paid check could not be read)
 *
 * SECURITY MODEL
 *   - JWT verified via SUPABASE_ANON_KEY (auto-injected; NEXT_PUBLIC_ fallback) (getAuthenticatedUserId)
 *   - service-role client used for the intent lookup (bypasses RLS so we can
 *     read the intent regardless of policy state) — but we DO check
 *     `template_user_id === caller_user_id` manually before proceeding
 *   - PayPal order carries `custom_id = intent.id` so capture-paypal-order /
 *     the PayPal webhook can correlate the order back to our row
 *   - A `payment_results` row is inserted (status 'pending') keyed by the
 *     intent id + the returned PayPal order id for correlation
 */

import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { handleCors, jsonResponse } from '../_shared/cors.ts';
import { getAuthenticatedUserId, UnauthorizedError } from '../_shared/auth.ts';
import {
  getPayPalAccessToken,
  paypalApiBase,
  paypalEnv,
} from '../_shared/paypal.ts';
import { gateOnChainPaid } from '../_shared/payment-chain.ts';

const supabaseUrl =
  Deno.env.get('SUPABASE_URL') ?? Deno.env.get('NEXT_PUBLIC_SUPABASE_URL')!;
const supabaseServiceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;

// PayPal base URL follows the one PAYPAL_ENV setting (sandbox | live), see _shared/paypal.ts.
const PAYPAL_API = paypalApiBase((n) => Deno.env.get(n));

interface RequestBody {
  payment_intent_id?: string;
}

serve(async (req) => {
  // CORS preflight
  const cors = handleCors(req);
  if (cors) return cors;

  if (req.method !== 'POST') {
    return jsonResponse(req, { error: 'Method not allowed' }, 405);
  }

  try {
    // Auth check
    const userId = await getAuthenticatedUserId(req);

    // Parse body
    let body: RequestBody;
    try {
      body = await req.json();
    } catch {
      return jsonResponse(req, { error: 'Invalid JSON body' }, 400);
    }

    const intentId = body.payment_intent_id?.trim();
    if (!intentId) {
      return jsonResponse(req, { error: 'payment_intent_id is required' }, 400);
    }

    // Look up the intent via service-role (bypasses RLS so we can read
    // the row, but we'll do the ownership check ourselves below).
    const supabase = createClient(supabaseUrl, supabaseServiceKey);
    const { data: intent, error: fetchError } = await supabase
      .from('payment_intents')
      .select(
        'id, template_user_id, amount, currency, description, customer_email, expires_at, type'
      )
      .eq('id', intentId)
      .single();

    if (fetchError || !intent) {
      return jsonResponse(req, { error: 'payment_intent not found' }, 404);
    }

    // Ownership check
    if (intent.template_user_id !== userId) {
      return jsonResponse(
        req,
        { error: 'Caller does not own this payment_intent' },
        403
      );
    }

    // Expiry check (matches isPaymentIntentExpired in payment-service.ts)
    const expiresAt = new Date(intent.expires_at);
    if (expiresAt.getTime() < Date.now()) {
      return jsonResponse(req, { error: 'payment_intent has expired' }, 410);
    }

    // Type check — this function handles one-off payments only.
    // Subscriptions go through create-paypal-subscription.
    if (intent.type !== 'one_time') {
      return jsonResponse(
        req,
        {
          error:
            'payment_intent type is not "one_time"; use create-paypal-subscription for recurring',
        },
        400
      );
    }

    // NOT FOR A PURCHASE ALREADY PAID (#1342). Asked before an order exists, because
    // an approved order is one capture away from a second charge. Read errors refuse too (500): the alternative to
    // "could not confirm it is unpaid" is charging on a guess.
    const gate = await gateOnChainPaid(supabase, intent.id);
    if (gate.kind === 'refuse') {
      return jsonResponse(
        req,
        { error: gate.error, code: gate.code },
        gate.status
      );
    }

    // Get a PayPal access token (client_credentials).
    const accessToken = await getPayPalAccessToken(PAYPAL_API, (name) =>
      Deno.env.get(name)
    );

    // Create the PayPal order. Amount is stored in CENTS in our DB; PayPal
    // wants a decimal string (e.g. 1999 -> "19.99"). custom_id carries our
    // intent id so capture / webhook can correlate back to our row.
    const res = await fetch(`${PAYPAL_API}/v2/checkout/orders`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        intent: 'CAPTURE',
        purchase_units: [
          {
            amount: {
              currency_code: intent.currency.toUpperCase(),
              value: (intent.amount / 100).toFixed(2),
            },
            description: intent.description ?? 'ScriptHammer payment',
            custom_id: intent.id,
          },
        ],
      }),
    });

    if (!res.ok) {
      const detail = await res.text();
      return jsonResponse(
        req,
        { error: `PayPal order creation failed (${res.status}): ${detail}` },
        500
      );
    }

    const order = await res.json();

    // Record a pending payment_results row keyed by our intent id and the
    // PayPal order id, so capture / webhook can correlate later.
    const { error: insertError } = await supabase
      .from('payment_results')
      .insert({
        intent_id: intent.id,
        provider: 'paypal',
        transaction_id: order.id,
        status: 'pending',
      });

    if (insertError) {
      console.error(
        'create-paypal-order: failed to insert payment_results:',
        insertError
      );
      return jsonResponse(
        req,
        { error: 'Failed to record payment result' },
        500
      );
    }

    // `env` lets the browser refuse an order made in the other mode (#1193).
    return jsonResponse(req, {
      orderId: order.id,
      env: paypalEnv((n) => Deno.env.get(n)),
    });
  } catch (err) {
    if (err instanceof UnauthorizedError) {
      return jsonResponse(req, { error: err.message }, 401);
    }
    console.error('create-paypal-order error:', err);
    return jsonResponse(
      req,
      {
        error: err instanceof Error ? err.message : 'Internal server error',
      },
      500
    );
  }
});
