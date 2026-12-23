/**
 * Stripe Webhook Handler (Supabase Edge Function)
 * Processes Stripe webhook events for payments and subscriptions
 */

import { advanceOrderAndNotify } from '../_shared/advance-order.ts';
import { settleRefund, stripeRefund, wasRefunded } from '../_shared/refund.ts';
import { assertSameCharge, retryable } from '../_shared/second-charge.ts';
import { reportAdConversion } from '../_shared/ad-conversions.ts';
import {
  claimWebhookEvent,
  failWebhookEvent,
  finishWebhookEvent,
  replaySafe,
} from '../_shared/webhook-claim.ts';
import {
  canceledAtFromStripe,
  failurePatch,
  laterOf,
  snapshotDecision,
  stripeEventAt,
} from '../_shared/subscription-events.ts';
import {
  errorMessage,
  isOurIntentRef,
  PG_UNIQUE_VIOLATION,
  resolveCheckoutIntentId,
  type WebhookHandlerResult,
} from '../_shared/webhook-types.ts';
import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import Stripe from 'https://esm.sh/stripe@14.21.0?target=deno';
import { resolveSigningSecret, livemodeMismatch } from './resolve.ts';

const stripe = new Stripe(Deno.env.get('STRIPE_SECRET_KEY') || '', {
  apiVersion: '2024-06-20',
  httpClient: Stripe.createFetchHttpClient(),
});

const supabaseUrl =
  Deno.env.get('SUPABASE_URL') ?? Deno.env.get('NEXT_PUBLIC_SUPABASE_URL')!;
const supabaseServiceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
// ONE URL SERVES BOTH STRIPE MODES, AND EACH MODE HAS ITS OWN SIGNING SECRET.
// The live endpoint (we_1U5ZAe...) and the test endpoint (we_1U1geo...) both POST here.
// Reading only STRIPE_WEBHOOK_SECRET meant every LIVE delivery failed HMAC for a month
// while test traffic verified fine -- the live endpoint never delivered one event, and
// Stripe moved to disable it. The live secret was stored as STRIPE_WEBHOOK_SECRET_LIVE,
// following the .env.example convention for OPERATOR credentials that nothing reads.
// That convention is right for STRIPE_SECRET_KEY_LIVE and exactly wrong here: production
// MUST read this one (#1180). Try live first -- it is the traffic that pays.
// ONE secret, chosen by deployment, BEFORE any signature is examined (#1229).
//
// This used to be a list that was tried in turn. Both secrets are configured in
// production and both Stripe endpoints point at this same URL, so a TEST-mode signature
// verified against the LIVE deployment and the handler never learned which matched — a
// fabricated event could mark a real order paid. See resolve.ts for the full account.
const SIGNING = resolveSigningSecret({
  STRIPE_WEBHOOK_SECRET_LIVE: Deno.env.get('STRIPE_WEBHOOK_SECRET_LIVE'),
  STRIPE_WEBHOOK_SECRET: Deno.env.get('STRIPE_WEBHOOK_SECRET'),
});

// Days a past-due subscription stays usable before expiring. Mirrors
// subscriptionConfig.gracePeriodDays in src/config/payment.ts (kept in sync
// manually — Deno can't import that browser-oriented module).
const GRACE_PERIOD_DAYS = 7;

serve(async (req) => {
  try {
    // Get signature and body
    const signature = req.headers.get('stripe-signature');
    if (!signature) {
      return new Response(
        JSON.stringify({ error: 'Missing stripe-signature header' }),
        { status: 400, headers: { 'Content-Type': 'application/json' } }
      );
    }

    const body = await req.text();

    // An unset secret used to be indistinguishable from a wrong one: both produced a
    // 400 that read as "Stripe sent us something bad". Say which it is.
    if (!SIGNING.ok) {
      console.error(SIGNING.reason);
      return new Response(
        JSON.stringify({ error: 'Webhook signing secret not configured' }),
        { status: 500, headers: { 'Content-Type': 'application/json' } }
      );
    }

    // Verify webhook signature. Must be the async variant: Deno's
    // SubtleCryptoProvider refuses synchronous use, so constructEvent()
    // throws on EVERY delivery (all events 400 before reaching handlers).
    let event: Stripe.Event | undefined;
    let lastErr: unknown;
    try {
      event = await stripe.webhooks.constructEventAsync(
        body,
        signature,
        SIGNING.choice.secret
      );
    } catch (err) {
      lastErr = err;
    }

    if (!event) {
      console.error('Signature verification failed:', errorMessage(lastErr));
      return new Response(
        JSON.stringify({
          error: `Webhook signature verification failed: ${errorMessage(lastErr)}`,
        }),
        { status: 400, headers: { 'Content-Type': 'application/json' } }
      );
    }

    // The signature proved WHO signed it. This proves the event came from the MODE that
    // secret belongs to (#1229). They are different questions, and #1180 is the standing
    // example of them disagreeing for 31 days while everything looked configured. Checked
    // BEFORE the Supabase client exists, so a mismatch cannot touch a row.
    const mismatch = livemodeMismatch(event, SIGNING.choice);
    if (mismatch) {
      console.error('Rejecting webhook:', mismatch);
      return new Response(JSON.stringify({ error: mismatch }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    // Initialize Supabase client with service role
    const supabase = createClient(supabaseUrl, supabaseServiceKey);

    // CLAIM BEFORE HANDLING (#1307). A redelivery of an event whose handler failed is handled
    // again when that handler is replay-safe, instead of being answered "already processed"; a
    // delivery that loses the claim gets a retryable 409. See _shared/webhook-claim.ts.
    const claim = await claimWebhookEvent(supabase, 'stripe', {
      provider_event_id: event.id,
      event_type: event.type,
      event_data: event.data.object,
      signature,
      livemode: event.livemode,
    });
    if (claim.kind === 'respond') {
      console.log(`Event ${event.id}: ${claim.message}`);
      return new Response(
        JSON.stringify({
          received: claim.status === 200,
          message: claim.message,
        }),
        {
          status: claim.status,
          headers: { 'Content-Type': 'application/json' },
        }
      );
    }
    const webhookEvent = { id: claim.id };

    // THE TEST ENDPOINT POSTS TO THIS SAME URL. A sandbox event therefore reaches these
    // PRODUCTION tables -- which is how 74 test-mode rows got into them. Keep the audit row
    // written above so the delivery stays visible, and touch nothing else. Returning 200 is
    // deliberate: a non-2xx here would count against BOTH endpoints being disabled (#1180).
    let processResult;
    try {
      if (event.livemode === false) {
        console.warn(
          `Test-mode event ${event.id} (${event.type}) acknowledged, not processed`
        );
        processResult = { handled: false, reason: 'test_mode_event' };
      } else {
        switch (event.type) {
          case 'payment_intent.succeeded':
            processResult = await handlePaymentIntentSucceeded(
              supabase,
              event,
              webhookEvent.id
            );
            break;
          case 'checkout.session.completed':
            processResult = await handleCheckoutSessionCompleted(
              supabase,
              event,
              webhookEvent.id
            );
            break;
          case 'customer.subscription.created':
          case 'customer.subscription.updated':
            processResult = await handleSubscriptionEvent(
              supabase,
              event,
              webhookEvent.id
            );
            break;
          case 'customer.subscription.deleted':
            processResult = await handleSubscriptionDeleted(
              supabase,
              event,
              webhookEvent.id
            );
            break;
          case 'charge.refunded': {
            const refund = stripeRefund(event.data.object);
            processResult = refund
              ? await settleRefund(supabase, refund)
              : { handled: false, reason: 'no_payment_intent_on_refund' };
            break;
          }
          case 'invoice.payment_failed':
            processResult = await handleInvoicePaymentFailed(
              supabase,
              event,
              webhookEvent.id
            );
            break;
          default:
            console.log(`Unhandled event type: ${event.type}`);
            processResult = { handled: false };
        }
      }
    } catch (handlerError) {
      // Record it and decide: retry (500) while the event is replay-safe and under the cap,
      // otherwise give up with 200 and leave it permanently_failed for the liveness alarm.
      const outcome = await failWebhookEvent(
        supabase,
        claim.id,
        claim.attempt,
        // Never a retry for a second charge: it gives up at once, permanently_failed, which
        // Webhook Liveness reports as needing a refund (#1342).
        retryable(replaySafe('stripe', event.type), handlerError),
        handlerError
      );
      console.error(
        `Handler failed for ${event.id} (attempt ${claim.attempt}, gave up: ${outcome.giveUp}):`,
        handlerError
      );
      return new Response(
        JSON.stringify({
          error: errorMessage(handlerError) || 'Internal server error',
          gave_up: outcome.giveUp,
        }),
        {
          status: outcome.status,
          headers: { 'Content-Type': 'application/json' },
        }
      );
    }

    // Throws if the row was not marked, so a success whose bookkeeping failed is retried.
    await finishWebhookEvent(supabase, claim.id, claim.attempt, {
      related_payment_id: processResult.related_payment_id,
      related_subscription_id: processResult.related_subscription_id,
    });

    return new Response(
      JSON.stringify({ received: true, processed: processResult }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  } catch (error) {
    console.error('Webhook processing error:', error);
    return new Response(
      JSON.stringify({ error: errorMessage(error) || 'Internal server error' }),
      { status: 500, headers: { 'Content-Type': 'application/json' } }
    );
  }
});

/**
 * Handle payment_intent.succeeded event
 */
async function handlePaymentIntentSucceeded(
  supabase: any,
  event: Stripe.Event,
  webhookEventId: string
): Promise<WebhookHandlerResult> {
  const paymentIntent = event.data.object as Stripe.PaymentIntent;

  // A Stripe PI without one of OUR intent ids was not created by create-order (a subscription
  // invoice, a dashboard charge, another integration). It is not ours to record, and no retry
  // will change that, so it must not reach a lookup that could throw (see isOurIntentRef).
  const intentId = paymentIntent.metadata?.intent_id;
  if (!isOurIntentRef(intentId)) {
    console.log(`Stripe PI ${paymentIntent.id} carries no intent_id of ours`);
    return { handled: false, reason: 'not_our_intent' };
  }

  // .maybeSingle(), not .single(). .single() ERRORS on zero rows, and the error was never read,
  // so "could not read the intent" looked exactly like "no such intent": the event was marked
  // processed and the payment never recorded. A read error now throws, which the claim turns
  // into a retry (#1307); a genuinely missing row is still a quiet handled:false.
  const { data: intent, error: intentError } = await supabase
    .from('payment_intents')
    .select('*')
    .eq('id', intentId)
    .maybeSingle();
  if (intentError) throw intentError;

  if (!intent) {
    console.warn(`No payment_intent found for Stripe PI: ${paymentIntent.id}`);
    return { handled: false };
  }

  // A success delivered after its refund must not mark it paid again (#1635).
  if (await wasRefunded(supabase, 'stripe', [paymentIntent.id])) {
    return { handled: false, reason: 'payment_refunded' };
  }

  // Create payment_result record
  const { data: paymentResult, error } = await supabase
    .from('payment_results')
    .insert({
      intent_id: intent.id,
      provider: 'stripe',
      transaction_id: paymentIntent.id,
      status: 'succeeded',
      charged_amount: paymentIntent.amount,
      charged_currency: paymentIntent.currency,
      provider_fee: paymentIntent.application_fee_amount || null,
      webhook_verified: true,
      verification_method: 'webhook',
    })
    .select()
    .single();

  // BOTH payment handlers now write this row — checkout.session.completed was dead until the
  // correlation fix, so this was the only writer and could never collide. Now whichever event
  // Stripe delivers second hits idx_payment_results_one_succeeded_per_intent. A 500 here would
  // be retried for three days and count toward the endpoint being disabled; the payment is
  // already recorded, so acknowledge it and still advance (advance-order is compare-and-swap).
  if (error?.code === PG_UNIQUE_VIOLATION) {
    // ...unless the row that won is a DIFFERENT charge (#1342). The index admits one success per
    // intent, so a second payment for the same intent lands here too, and used to be acknowledged
    // as a replay. Throws SecondChargeError for that, which gives up on the event at once.
    await assertSameCharge(supabase, intent.id, [paymentIntent.id]);
    console.log(
      `payment_result for intent ${intent.id} already recorded by the other event — advancing only`
    );
    await advanceOrderAndNotify(supabase, {
      intentId: intent.id,
      amount: paymentIntent.amount ?? null,
      currency: paymentIntent.currency ?? null,
      provider: 'stripe',
    });
    return { handled: false, reason: 'payment_already_recorded' };
  }

  if (error) {
    console.error('Failed to create payment_result:', error);
    throw error;
  }

  // THE ORDER TRANSITION LIVES HERE (#1151), and nowhere earlier: payment is proven at this
  // line — `webhook_verified: true` was just written — and `intent.id` is the join key to
  // `orders.intent_id`. Throws only when it could not read or advance the order, which the
  // webhook claim retries (#1307); a missing order and a failed receipt email do not throw.
  await advanceOrderAndNotify(supabase, {
    intentId: intent.id,
    amount: paymentIntent.amount ?? null,
    currency: paymentIntent.currency ?? null,
    provider: 'stripe',
  });

  // Ad attribution, last and least: the order is already advanced and the buyer already emailed
  // before this runs, so a slow or broken ad network cannot delay either. `oppref` is present
  // only when the buyer arrived from an ad AND granted marketing consent (create-order puts it
  // on the intent); organic traffic reports nothing. Never throws — see ad-conversions.ts.
  await reportAdConversion({
    id: event.id,
    type: 'order_created',
    oppref: String(paymentIntent.metadata?.oppref ?? ''),
    amountCents: paymentIntent.amount ?? null,
    currency: paymentIntent.currency ?? null,
  });

  return {
    handled: true,
    related_payment_id: paymentResult.id,
  };
}

/**
 * Handle checkout.session.completed event
 */
async function handleCheckoutSessionCompleted(
  supabase: any,
  event: Stripe.Event,
  webhookEventId: string
): Promise<WebhookHandlerResult> {
  const session = event.data.object as Stripe.Checkout.Session;

  if (session.mode === 'subscription') {
    // Handle subscription checkout
    return await handleSubscriptionCheckout(supabase, session, webhookEventId);
  } else {
    // Handle one-time payment checkout
    return await handlePaymentCheckout(supabase, session, webhookEventId);
  }
}

/**
 * Handle one-time payment checkout
 */
async function handlePaymentCheckout(
  supabase: any,
  session: Stripe.Checkout.Session,
  webhookEventId: string
): Promise<WebhookHandlerResult> {
  // session.metadata is EMPTY on every session this app creates — the intent id travels in
  // client_reference_id. See resolveCheckoutIntentId for what that cost.
  const intentId = resolveCheckoutIntentId(session);
  if (!isOurIntentRef(intentId)) {
    console.warn(
      `Checkout session ${session.id} carries no intent reference of ours (metadata.intent_id or client_reference_id)`
    );
    return { handled: false, reason: 'no_intent_reference' };
  }

  // .maybeSingle() and a checked error, for the same reason as handlePaymentIntentSucceeded:
  // a read error must not be mistaken for a missing intent (#1307).
  const { data: intent, error: intentError } = await supabase
    .from('payment_intents')
    .select('*')
    .eq('id', intentId)
    .maybeSingle();
  if (intentError) throw intentError;

  if (!intent) {
    console.warn(
      `No payment_intent ${intentId} for checkout session: ${session.id}`
    );
    return { handled: false };
  }

  // An UNPAID session records a pending row, and nothing unique stopped a replay inserting a
  // second one (#1307 prerequisite 5; the unique index covers only 'succeeded'). Look first.
  if (session.payment_status !== 'paid') {
    const { data: pending, error: pendingError } = await supabase
      .from('payment_results')
      .select('id')
      .eq('intent_id', intent.id)
      .eq('provider', 'stripe')
      .eq('status', 'pending')
      .limit(1)
      .maybeSingle();
    if (pendingError) throw pendingError;
    if (pending) {
      return { handled: false, reason: 'pending_already_recorded' };
    }
  }

  // As in handlePaymentIntentSucceeded (#1635).
  if (
    session.payment_intent &&
    (await wasRefunded(supabase, 'stripe', [session.payment_intent as string]))
  ) {
    return { handled: false, reason: 'payment_refunded' };
  }

  const { data: paymentResult, error } = await supabase
    .from('payment_results')
    .insert({
      intent_id: intent.id,
      provider: 'stripe',
      transaction_id: session.payment_intent as string,
      status: session.payment_status === 'paid' ? 'succeeded' : 'pending',
      charged_amount: session.amount_total,
      charged_currency: session.currency,
      webhook_verified: true,
      verification_method: 'webhook',
    })
    .select()
    .single();

  // See the matching note in handlePaymentIntentSucceeded: whichever event arrives second
  // collides on the one-succeeded-per-intent index, and must not 500.
  if (error?.code === PG_UNIQUE_VIOLATION) {
    // Only a 'succeeded' insert can collide (the index covers nothing else), so this session was
    // paid. Same rule as above: the other event of THIS charge, or a second charge (#1342).
    await assertSameCharge(supabase, intent.id, [
      session.payment_intent as string,
    ]);
    console.log(
      `payment_result for intent ${intent.id} already recorded by the other event — advancing only`
    );
    if (session.payment_status === 'paid') {
      await advanceOrderAndNotify(supabase, {
        intentId: intent.id,
        amount: session.amount_total ?? null,
        currency: session.currency ?? null,
        provider: 'stripe',
      });
    }
    return { handled: false, reason: 'payment_already_recorded' };
  }

  if (error) {
    console.error('Failed to create payment_result:', error);
    throw error;
  }

  // THIS IS THE PATH PRODUCTION ACTUALLY TAKES (#1151). `/checkout` sends buyers to hosted
  // Stripe Checkout, so `checkout.session.completed` is the event a real purchase produces —
  // `payment_intent.succeeded` is the inline path. Both advance the order; the compare-and-swap
  // in advance-order.ts is what stops two events for one order emailing the buyer twice.
  //
  // Gated on the session actually being paid: an unpaid session is not a completed purchase.
  if (session.payment_status === 'paid') {
    await advanceOrderAndNotify(supabase, {
      intentId: intent.id,
      amount: session.amount_total ?? null,
      currency: session.currency ?? null,
      provider: 'stripe',
    });
  }

  return {
    handled: true,
    related_payment_id: paymentResult.id,
  };
}

/**
 * Handle subscription checkout
 */
async function handleSubscriptionCheckout(
  supabase: any,
  session: Stripe.Checkout.Session,
  webhookEventId: string
): Promise<WebhookHandlerResult> {
  const subscription = session.subscription as string;

  // Subscription details will come via customer.subscription.created event
  return {
    handled: true,
    subscription_id: subscription,
  };
}

/**
 * Handle subscription created/updated events
 */
async function handleSubscriptionEvent(
  supabase: any,
  event: Stripe.Event,
  webhookEventId: string
): Promise<WebhookHandlerResult> {
  const subscription = event.data.object as Stripe.Subscription;
  const eventAt = stripeEventAt(event.created);

  // template_user_id and customer_email come from the metadata that
  // create-stripe-subscription sets via subscription_data.metadata when
  // creating the Checkout Session. Without these the NOT NULL
  // constraints on subscriptions.template_user_id / customer_email fail.
  // (Phase 0b — issue #102 — paired this webhook fix with the new
  // create-stripe-subscription function.)
  const templateUserId = subscription.metadata?.template_user_id;
  const customerEmail = subscription.metadata?.customer_email;

  if (!templateUserId) {
    console.error(
      `customer.subscription event missing template_user_id metadata; ` +
        `subscription_id=${subscription.id}. Ensure the Checkout Session was ` +
        `created via create-stripe-subscription which sets ` +
        `subscription_data.metadata.template_user_id.`
    );
    return { handled: false };
  }

  // Pre-payment states never become rows: the table models real (paid)
  // subscriptions and its status CHECK has no 'pending'. Checkout fires
  // customer.subscription.created with status=incomplete BEFORE the card is
  // confirmed; the paid state arrives seconds later as .updated (active).
  if (subscription.status === 'incomplete') {
    return { handled: true, reason: 'incomplete_not_persisted' };
  }
  if (subscription.status === 'incomplete_expired') {
    // Abandoned checkout — only relevant if an earlier state made a row.
    await supabase
      .from('subscriptions')
      .update({ status: 'expired', updated_at: new Date().toISOString() })
      .eq('provider_subscription_id', subscription.id);
    return { handled: true, reason: 'incomplete_expired' };
  }

  // Stripe API 2025-03-31+ moved current_period_start/end from the
  // subscription onto its items; the payload shape follows the WEBHOOK
  // ENDPOINT's API version (2025+), not this SDK's pin. Read the item first,
  // fall back to the legacy top-level fields, and never throw on absence.
  const firstItem = subscription.items.data[0] as
    | (Stripe.SubscriptionItem & {
        current_period_start?: number;
        current_period_end?: number;
      })
    | undefined;
  const periodStartSecs =
    firstItem?.current_period_start ?? subscription.current_period_start;
  const periodEndSecs =
    firstItem?.current_period_end ?? subscription.current_period_end;
  const toDateString = (secs: number | undefined | null) =>
    secs ? new Date(secs * 1000).toISOString().split('T')[0] : null;

  // #242: Local 'canceling' = user canceled-at-period-end but STILL LIVE at
  // Stripe through the paid period. Stripe represents that as status=active +
  // cancel_at_period_end=true and fires .updated for it. Map it to 'canceling'
  // (NOT 'canceled') so the row keeps occupying the one-live-per-user slot until
  // Stripe finally fires customer.subscription.deleted at true period end (which
  // handleSubscriptionDeleted maps to 'canceled'). Previously this mapped to
  // 'canceled' immediately, dropping the row out of the live index and letting
  // the user start a second subscription while the first was still billing.
  const mappedStatus = mapStripeSubscriptionStatus(subscription.status);
  const localStatus =
    subscription.cancel_at_period_end && mappedStatus === 'active'
      ? 'canceling'
      : mappedStatus;

  const subscriptionData = {
    provider: 'stripe',
    provider_subscription_id: subscription.id,
    template_user_id: templateUserId,
    customer_email: customerEmail || '',
    plan_amount: firstItem?.price.unit_amount || 0,
    plan_interval: firstItem?.price.recurring?.interval || 'month',
    status: localStatus,
    current_period_start: toDateString(periodStartSecs),
    current_period_end: toDateString(periodEndSecs),
    next_billing_date:
      localStatus === 'active' ? toDateString(periodEndSecs) : null,
    // Reconcile cancellation fields both ways: a Stripe-side cancel carries
    // canceled_at; a resume (cancel_at_period_end back to false) clears it.
    canceled_at: subscription.canceled_at
      ? new Date(subscription.canceled_at * 1000).toISOString()
      : null,
    cancellation_reason: subscription.cancellation_details?.reason ?? null,
    // The provider's time for this snapshot, so an older one can never overwrite it (#1307).
    last_provider_event_at: eventAt,
  };

  // ORDERED BY THE PROVIDER'S CLOCK (#1307 stage 2). A snapshot older than the one already
  // applied, whether replayed or delivered out of order, would roll the row back. See
  // snapshotDecision.
  const { data: stored, error: storedError } = await supabase
    .from('subscriptions')
    .select('status, last_provider_event_at')
    .eq('provider_subscription_id', subscription.id)
    .maybeSingle();
  if (storedError) throw storedError;
  const decision = snapshotDecision(stored, eventAt);
  if (!decision.apply) {
    console.log(
      `subscription ${subscription.id}: ${event.type} not applied (${decision.reason})`
    );
    return { handled: false, reason: decision.reason };
  }

  // Upsert subscription (create or update)
  const { data: sub, error } = await supabase
    .from('subscriptions')
    .upsert(subscriptionData, {
      onConflict: 'provider_subscription_id',
    })
    .select()
    .single();

  if (error) {
    // idx_subscriptions_one_live_per_user (partial unique index) rejects a
    // SECOND live subscription for a user who already has one. Don't 500 — the
    // provider would retry forever; acknowledge and report the reason instead.
    if (error.code === '23505') {
      console.warn(
        'Duplicate live subscription rejected by unique index:',
        error.message
      );
      return { handled: false, reason: 'duplicate_live_subscription' };
    }
    console.error('Failed to upsert subscription:', error);
    throw error;
  }

  return {
    handled: true,
    related_subscription_id: sub.id,
  };
}

/**
 * Handle subscription deleted event
 */
async function handleSubscriptionDeleted(
  supabase: any,
  event: Stripe.Event,
  webhookEventId: string
): Promise<WebhookHandlerResult> {
  const subscription = event.data.object as Stripe.Subscription;

  // NO ORDERING GUARD HERE, deliberately. Cancellation is terminal at Stripe and canceled_at now
  // comes from the event, so applying it again is harmless, and skipping it could leave a dead
  // subscription holding the user's one live slot (the review that rejected the first stage-2
  // draft found exactly that). It does STAMP the provider time, so an older snapshot arriving
  // later is refused by snapshotDecision instead of reviving the row.
  const { data: stored, error: storedError } = await supabase
    .from('subscriptions')
    .select('last_provider_event_at')
    .eq('provider_subscription_id', subscription.id)
    .maybeSingle();
  if (storedError) throw storedError;

  const { data: sub, error } = await supabase
    .from('subscriptions')
    .update({
      status: 'canceled',
      last_provider_event_at: laterOf(
        stored?.last_provider_event_at ?? null,
        stripeEventAt(event.created)
      ),
      // From the event, not now(): a replay days later must not move the date (#1307).
      canceled_at: canceledAtFromStripe(subscription, event.created),
      cancellation_reason: subscription.cancellation_details?.reason || null,
    })
    .eq('provider_subscription_id', subscription.id)
    .select()
    .maybeSingle();

  if (error) {
    console.error('Failed to update subscription:', error);
    throw error;
  }

  // .single() ERRORS ON ZERO ROWS, and that threw a 500 here. Stripe RETRIES a 500 for
  // three days and counts it toward disabling the endpoint, so a subscription we never
  // recorded -- one created outside the app, or predating the row -- turned an
  // unremarkable event into pressure on the whole webhook (#1180). Acknowledge it instead.
  if (!sub) {
    console.warn(
      `subscription.deleted for a subscription not in the database: ${subscription.id}`
    );
    return { handled: false, reason: 'unknown_subscription' };
  }

  return {
    handled: true,
    related_subscription_id: sub.id,
  };
}

/**
 * Handle invoice payment failed event
 */
async function handleInvoicePaymentFailed(
  supabase: any,
  event: Stripe.Event,
  webhookEventId: string
): Promise<WebhookHandlerResult> {
  const invoice = event.data.object as Stripe.Invoice;

  if (!invoice.subscription) {
    return { handled: false };
  }

  const providerSubId = invoice.subscription as string;

  // Read the current row: its status, failure count, grace deadline and provider time.
  const { data: existing, error: readError } = await supabase
    .from('subscriptions')
    .select(
      'id, status, failed_payment_count, grace_period_expires, last_provider_event_at'
    )
    .eq('provider_subscription_id', providerSubId)
    .maybeSingle();
  // A read error is not "no subscription" (#1307): throw, and the claim retries.
  if (readError) throw readError;

  if (!existing) {
    return { handled: false };
  }

  // Idempotent, so a replay is safe (#1307): the count is Stripe's own attempt_count, a live grace
  // deadline is kept, an ended subscription is never revived, and one a newer snapshot shows
  // active has recovered. GRACE_PERIOD_DAYS mirrors subscriptionConfig.gracePeriodDays in
  // src/config/payment.ts (Deno can't import that browser module, so it is duplicated here).
  if (!(invoice.attempt_count > 0)) {
    // The rule falls back to adding one, which a replay would repeat. Stripe documents
    // attempt_count as always set on a failed invoice; this line says so if it ever is not.
    console.warn(`invoice ${invoice.id} carries no attempt_count; counting +1`);
  }
  const decision = failurePatch(existing, {
    providerCount: invoice.attempt_count,
    eventAt: stripeEventAt(event.created),
    nowMs: Date.now(),
    graceDays: GRACE_PERIOD_DAYS,
  });
  if (decision.kind === 'skip') {
    return { handled: false, reason: decision.reason };
  }

  const { data: sub, error } = await supabase
    .from('subscriptions')
    .update(decision.patch)
    .eq('id', existing.id)
    .select()
    .single();

  if (error) {
    console.error('Failed to update subscription:', error);
    throw error;
  }

  return {
    handled: true,
    related_subscription_id: sub.id,
  };
}

/**
 * Map Stripe subscription status to our schema
 */
function mapStripeSubscriptionStatus(
  status: Stripe.Subscription.Status
): string {
  const statusMap: Record<Stripe.Subscription.Status, string> = {
    active: 'active',
    past_due: 'past_due',
    unpaid: 'grace_period',
    canceled: 'canceled',
    incomplete: 'pending',
    incomplete_expired: 'expired',
    trialing: 'active', // Treat trial as active
    paused: 'canceled',
  };

  return statusMap[status] || 'canceled';
}
