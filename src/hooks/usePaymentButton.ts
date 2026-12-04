/**
 * usePaymentButton Hook
 * Payment initiation logic with provider selection and offline support
 */

'use client';

import { useState, useEffect, useRef } from 'react';
import { usePaymentConsent } from './usePaymentConsent';
import {
  createPaymentIntent,
  retryFailedPayment,
} from '@/lib/payments/payment-service';
import {
  createCheckoutSession as createStripeCheckout,
  createSubscriptionCheckout,
} from '@/lib/payments/stripe';
// Neither stripeConfig nor paypalConfig is imported any more. The only fields
// this hook read from them were subscriptionPriceId and subscriptionPlanId —
// one global id per provider, shared by every recurring SKU. Both are gone
// (#772 for Stripe, #774 for PayPal); each provider's id now comes from the
// catalog row on the server.
import {
  createPayPalOrder,
  approvePayPalOrder,
  createPayPalSubscription,
  renderPayPalButtons,
} from '@/lib/payments/paypal';
import { getPendingCount } from '@/lib/payments/offline-queue';
import type { Currency, PaymentType, PaymentProvider } from '@/types/payment';

export interface UsePaymentButtonOptions {
  amount: number;
  currency: Currency;
  type: PaymentType;
  customerEmail: string;
  /**
   * Catalog SKU (`products.id`, e.g. `svc-care-pro`).
   *
   * REQUIRED for every payment now (#559 T025), not just recurring ones. It was
   * optional for one-time payments while the browser INSERTed its own intent and
   * named its own amount; that write is gone, so the price resolves from this row.
   * A one-time button without it throws before any request is made.
   */
  productId?: string;
  description?: string;
  metadata?: Record<string, unknown>;
  /**
   * The declined intent, when this ONE-TIME payment is a second attempt at it
   * (the provider switch, #1337). The intent is then created by create-order's
   * RETRY branch, not as a new purchase: it copies the parent's amount,
   * currency and buyer, writes no second order, and links the child by
   * `parent_intent_id`, which the webhook and the return page follow back to
   * the purchase's order (#1308). The server's refusals apply too: a chain
   * already paid (#1338), the retry cap, expiry, and the cooling period.
   * `productId` is not needed on this path. With `type: 'recurring'` it is
   * refused: a subscription has no intent to retry.
   */
  parentIntentId?: string;
  onSuccess?: (paymentIntentId: string) => void;
  onError?: (error: Error) => void;
}

export interface UsePaymentButtonReturn {
  selectedProvider: PaymentProvider | null;
  isProcessing: boolean;
  error: Error | null;
  /** Set when PayPal is still processing a capture (#1349): a status, not an error. */
  pendingNotice: string | null;
  queuedCount: number;
  hasConsent: boolean;
  /** False until the underlying consent hook has read localStorage. */
  consentReady: boolean;
  selectProvider: (provider: PaymentProvider) => void;
  initiatePayment: () => Promise<void>;
  /**
   * Mount PayPal's SDK Buttons into `containerId`. Unlike Stripe (a redirect),
   * PayPal one-time payments approve inside PayPal's own popup driven by the
   * SDK: createOrder → user approves → onApprove → capture. Call this instead
   * of initiatePayment when the PayPal provider is selected.
   */
  mountPayPalButtons: (containerId: string) => Promise<void>;
  clearError: () => void;
}

/**
 * Hook for payment button with provider selection
 *
 * @example
 * ```tsx
 * function CheckoutButton() {
 *   const { selectedProvider, isProcessing, initiatePayment, selectProvider } =
 *     usePaymentButton({
 *       amount: 2000, // $20.00 in cents
 *       currency: 'usd',
 *       type: 'one_time',
 *       customerEmail: 'user@example.com',
 *       onSuccess: (id) => router.push(`/payment/success?id=${id}`),
 *     });
 *
 *   return (
 *     <>
 *       <ProviderTabs onSelect={selectProvider} />
 *       <button onClick={initiatePayment} disabled={!selectedProvider || isProcessing}>
 *         {isProcessing ? 'Processing...' : 'Pay Now'}
 *       </button>
 *     </>
 *   );
 * }
 * ```
 */
export function usePaymentButton(
  options: UsePaymentButtonOptions
): UsePaymentButtonReturn {
  const [selectedProvider, setSelectedProvider] =
    useState<PaymentProvider | null>(null);
  const [isProcessing, setIsProcessing] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  // A PayPal capture PayPal is still holding (#1349): not a failure, so not `error`.
  const [pendingNotice, setPendingNotice] = useState<string | null>(null);
  const [queuedCount, setQueuedCount] = useState(0);
  // The PayPal SDK's onApprove only hands us order data, so we stash the
  // intent id created in createOrder to report it back via onSuccess.
  const pendingIntentId = useRef<string | null>(null);
  // Set once PayPal answers a capture as PENDING (#1349). Read by the two ways to start another
  // payment on this page, because both begin with newIntent() and no parent: a brand-new purchase
  // whose retry chain does not include the held one, so the server's paid gate would not see it.
  // A ref, not the notice state, so a click in the same tick as the approval is already refused,
  // and nothing on the page clears it. A reload does clear it, and a new purchase after one is a
  // new chain the server gate does not see, the same limit #1342 accepts for a paid purchase.
  const captureHeld = useRef(false);

  const { hasConsent, ready: consentReady } = usePaymentConsent();

  // Poll for queued operations count. Prior implementation used `useState`
  // with a function initializer, which runs once but discards the returned
  // cleanup — leaking the interval and causing re-renders that detached
  // child DOM nodes (e.g. provider tabs) mid-interaction.
  useEffect(() => {
    let cancelled = false;
    const checkQueue = async () => {
      const count = await getPendingCount();
      if (!cancelled) setQueuedCount(count);
    };
    checkQueue();
    const interval = setInterval(checkQueue, 5000);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, []);

  const selectProvider = (provider: PaymentProvider) => {
    setSelectedProvider(provider);
    setError(null);
  };

  // Shared: create the Supabase payment_intent that both providers build on.
  //
  // A second attempt at a declined payment is a RETRY of it, not a new purchase
  // (#1337). Sent through createPaymentIntent it needed a product id the switch
  // panel never has, so every switch threw before anything was created; and a new
  // purchase would have written a second order for one payment.
  const newIntent = () =>
    options.parentIntentId
      ? retryFailedPayment(options.parentIntentId)
      : createPaymentIntent(
          options.amount,
          options.currency,
          options.type,
          options.customerEmail,
          {
            description: options.description,
            metadata: options.metadata,
            // REQUIRED now (#559 T025). The browser no longer writes payment_intents,
            // so create-order prices the intent from this SKU; `amount` above is a
            // request honoured only for a variable-amount row, within its bounds.
            product_id: options.productId,
          }
        );

  // A switch retries a ONE-TIME intent (#1337). A subscription never has one to
  // retry (recurring checkout creates no payment_intent), and both recurring lanes
  // below run before newIntent(), so a parent passed with a recurring type would be
  // silently ignored and start a fresh, unlinked subscription. Refused instead.
  const refusesSubscriptionSwitch = (): boolean => {
    if (!options.parentIntentId || options.type !== 'recurring') return false;
    const e = new Error(
      'A subscription payment cannot be switched to another provider here.'
    );
    setError(e);
    options.onError?.(e);
    return true;
  };

  // Stripe path: one_time creates an intent then redirects to hosted
  // Checkout; recurring goes straight to subscription-mode Checkout on the
  // configured Price. (PayPal does NOT go through here — its approval
  // happens in the SDK Buttons popup, see mountPayPalButtons.)
  const initiatePayment = async () => {
    // A PayPal capture is still being held: the notice already says so. Starting a card payment
    // now is the second charge #1349 is about.
    if (captureHeld.current) return;
    if (!selectedProvider) {
      setError(new Error('Please select a payment provider'));
      return;
    }
    if (selectedProvider === 'paypal') {
      // PayPal is driven by the SDK Buttons, not this click handler.
      setError(
        new Error('Use the PayPal button to approve payment in PayPal.')
      );
      return;
    }
    if (!hasConsent) {
      setError(
        new Error('Payment consent required. Please accept the consent modal.')
      );
      return;
    }
    if (refusesSubscriptionSwitch()) return;

    setIsProcessing(true);
    setError(null);

    try {
      if (options.type === 'recurring') {
        // Subscription checkout: the plan amount/interval live on the Stripe
        // Price the SERVER resolves from `products.stripe_price_id`, and the
        // webhook owns the subscriptions row — so no payment_intent is created
        // here and navigation to hosted Checkout IS the success signal.
        //
        // #772: this used to read one global NEXT_PUBLIC_STRIPE_PRICE_ID for
        // EVERY tier, so all three Care Plans would have billed whatever that
        // single variable pointed at. We now send the SKU the customer actually
        // chose and never name a price at all — the server resolves it (see
        // supabase/functions/create-stripe-subscription/resolve.ts).
        if (!options.productId) {
          throw new Error(
            'A recurring payment requires productId — the catalog SKU whose ' +
              'stripe_price_id the server resolves (#772).'
          );
        }
        await createSubscriptionCheckout(
          options.productId,
          options.customerEmail
        );
        return;
      }
      const intent = await newIntent();
      await createStripeCheckout(intent.id); // navigates away on success
      options.onSuccess?.(intent.id);
    } catch (err) {
      const errorObj = err instanceof Error ? err : new Error('Payment failed');
      setError(errorObj);
      options.onError?.(errorObj);
    } finally {
      setIsProcessing(false);
    }
  };

  // PayPal path: render the SDK Buttons. createOrder creates our intent +
  // the PayPal order; onApprove captures it via the capture Edge Function.
  const mountPayPalButtons = async (containerId: string) => {
    if (!hasConsent) {
      setError(
        new Error('Payment consent required. Please accept the consent modal.')
      );
      return;
    }
    if (refusesSubscriptionSwitch()) return;

    // Recurring: PayPal subscription flow (createSubscription → user approves
    // → onApprove gets subscriptionID). No capture step — paypal-webhook owns
    // the subscriptions row on BILLING.SUBSCRIPTION.ACTIVATED, mirroring the
    // Stripe subscription path (#104).
    if (options.type === 'recurring') {
      // Same rule as the Stripe lane (#772): name the SKU, not the plan. The
      // server resolves `products.paypal_plan_id` and refuses a request that
      // names its own plan_id (#774).
      if (!options.productId) {
        setError(
          new Error(
            'A recurring payment requires productId — the catalog SKU whose ' +
              'paypal_plan_id the server resolves (#774).'
          )
        );
        return;
      }
      setError(null);
      try {
        await renderPayPalButtons(containerId, {
          createSubscription: async () =>
            await createPayPalSubscription(
              options.productId!,
              options.customerEmail
            ),
          onApprove: (data: { subscriptionID?: string }) => {
            // The subscription is created + attributed to the user by the
            // webhook; the SDK hands us the subscription id as the receipt.
            options.onSuccess?.(data?.subscriptionID || '');
          },
          onError: (err: unknown) => {
            const e = err instanceof Error ? err : new Error('PayPal error');
            setError(e);
            options.onError?.(e);
          },
        });
      } catch (err) {
        const e =
          err instanceof Error ? err : new Error('Failed to load PayPal');
        setError(e);
        options.onError?.(e);
      }
      return;
    }

    setError(null);
    try {
      await renderPayPalButtons(containerId, {
        createOrder: async () => {
          if (captureHeld.current) {
            throw new Error(
              'Your PayPal payment is still processing. Please wait for it before paying another way.'
            );
          }
          const intent = await newIntent();
          // Stash for onApprove's success callback (SDK only hands us order data).
          pendingIntentId.current = intent.id;
          return await createPayPalOrder(intent.id);
        },
        onApprove: async (data: { orderID?: string }) => {
          setIsProcessing(true);
          try {
            const orderId = data?.orderID;
            if (!orderId) throw new Error('PayPal approval missing orderID');
            setPendingNotice(null);
            const result = await approvePayPalOrder(orderId);
            if (result.pending) {
              captureHeld.current = true;
              // Processing, not failed: say so, and fire neither onSuccess nor onError, whose
              // callers would treat it as a payment or as a prompt to try another way.
              setPendingNotice(
                result.error ?? 'Your PayPal payment is still processing.'
              );
              return;
            }
            if (!result.success) {
              throw new Error(result.error || 'PayPal capture failed');
            }
            options.onSuccess?.(pendingIntentId.current || orderId);
          } catch (err) {
            const e = err instanceof Error ? err : new Error('Capture failed');
            setError(e);
            options.onError?.(e);
          } finally {
            setIsProcessing(false);
          }
        },
        onError: (err: unknown) => {
          const e = err instanceof Error ? err : new Error('PayPal error');
          setError(e);
          options.onError?.(e);
        },
      });
    } catch (err) {
      const e = err instanceof Error ? err : new Error('Failed to load PayPal');
      setError(e);
      options.onError?.(e);
    }
  };

  // Clears the error only. The processing notice stays: it is not an error the buyer can dismiss,
  // it is the reason the pay buttons are off (#1349).
  const clearError = () => {
    setError(null);
  };

  return {
    selectedProvider,
    isProcessing,
    error,
    pendingNotice,
    queuedCount,
    hasConsent,
    consentReady,
    selectProvider,
    initiatePayment,
    mountPayPalButtons,
    clearError,
  };
}
