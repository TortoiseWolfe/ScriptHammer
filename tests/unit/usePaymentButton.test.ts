import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { usePaymentButton } from '@/hooks/usePaymentButton';
import {
  createPaymentIntent,
  retryFailedPayment,
} from '@/lib/payments/payment-service';
import {
  createCheckoutSession,
  createSubscriptionCheckout,
} from '@/lib/payments/stripe';
import {
  renderPayPalButtons,
  createPayPalOrder,
  approvePayPalOrder,
} from '@/lib/payments/paypal';
import { createPayPalSubscription } from '@/lib/payments/paypal';

// Mock dependencies
vi.mock('@/hooks/usePaymentConsent', () => ({
  usePaymentConsent: () => ({
    hasConsent: true,
    ready: true,
    requestConsent: vi.fn(),
  }),
}));

vi.mock('@/lib/payments/payment-service', () => ({
  createPaymentIntent: vi.fn(() => Promise.resolve({ id: 'intent-123' })),
  // The retry branch's child of 'parent-1': a second attempt at the same purchase.
  retryFailedPayment: vi.fn(() => Promise.resolve({ id: 'child-456' })),
}));

vi.mock('@/lib/payments/stripe', () => ({
  createCheckoutSession: vi.fn(() => Promise.resolve()),
  createSubscriptionCheckout: vi.fn(() => Promise.resolve()),
}));

vi.mock('@/lib/payments/paypal', () => ({
  createPayPalOrder: vi.fn(() => Promise.resolve('paypal-order-id')),
  approvePayPalOrder: vi.fn(() => Promise.resolve({ success: true })),
  createPayPalSubscription: vi.fn(() => Promise.resolve('paypal-sub-id')),
  renderPayPalButtons: vi.fn(() => Promise.resolve()),
}));

vi.mock('@/lib/payments/offline-queue', () => ({
  getPendingCount: vi.fn(() => Promise.resolve(0)),
}));

// Mutable so individual tests can unset the price/plan ids (vi.mock factories
// are hoisted, so the shared objects must be hoisted too).
// stripeConfig no longer carries a subscription price — the price is resolved
// server-side from products.stripe_price_id (#772). Kept as an empty object so
// the module mock still supplies the export the hook's module graph expects.
const mockStripeConfig = vi.hoisted(() => ({}));
// Empty for the same reason as mockStripeConfig above: the only field the hook
// read was subscriptionPlanId, and that is gone (#774). The PayPal plan is now
// resolved server-side from products.paypal_plan_id.
const mockPaypalConfig = vi.hoisted(() => ({}));
vi.mock('@/config/payment', () => ({
  stripeConfig: mockStripeConfig,
  paypalConfig: mockPaypalConfig,
}));

describe('usePaymentButton', () => {
  const defaultOptions = {
    amount: 2000,
    currency: 'usd' as const,
    type: 'one_time' as const,
    customerEmail: 'test@example.com',
  };

  const recurringOptions = {
    ...defaultOptions,
    amount: 999,
    type: 'recurring' as const,
    // The catalog SKU. The server resolves its price; the client never names one.
    productId: 'svc-care',
  };

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('should initialize with default state', () => {
    const { result } = renderHook(() => usePaymentButton(defaultOptions));

    expect(result.current.selectedProvider).toBeNull();
    expect(result.current.isProcessing).toBe(false);
    expect(result.current.error).toBeNull();
  });

  it('should allow selecting a provider', () => {
    const { result } = renderHook(() => usePaymentButton(defaultOptions));

    act(() => {
      result.current.selectProvider('stripe');
    });

    expect(result.current.selectedProvider).toBe('stripe');
  });

  it('should have consent status', () => {
    const { result } = renderHook(() => usePaymentButton(defaultOptions));
    expect(typeof result.current.hasConsent).toBe('boolean');
  });

  it('should provide initiatePayment function', () => {
    const { result } = renderHook(() => usePaymentButton(defaultOptions));
    expect(typeof result.current.initiatePayment).toBe('function');
  });

  it('should provide clearError function', () => {
    const { result } = renderHook(() => usePaymentButton(defaultOptions));
    expect(typeof result.current.clearError).toBe('function');
  });

  it('routes one_time Stripe payments through intent + checkout session', async () => {
    const { result } = renderHook(() => usePaymentButton(defaultOptions));

    act(() => {
      result.current.selectProvider('stripe');
    });
    await act(async () => {
      await result.current.initiatePayment();
    });

    expect(createPaymentIntent).toHaveBeenCalledTimes(1);
    expect(retryFailedPayment).not.toHaveBeenCalled();
    expect(createCheckoutSession).toHaveBeenCalledWith('intent-123');
    expect(createSubscriptionCheckout).not.toHaveBeenCalled();
    expect(result.current.error).toBeNull();
  });

  it('routes recurring Stripe payments through subscription checkout (no intent)', async () => {
    const { result } = renderHook(() => usePaymentButton(recurringOptions));

    act(() => {
      result.current.selectProvider('stripe');
    });
    await act(async () => {
      await result.current.initiatePayment();
    });

    // The SKU, not a price. #772: this used to assert a price id that came from
    // one global env var and was therefore identical for every tier.
    expect(createSubscriptionCheckout).toHaveBeenCalledWith(
      'svc-care',
      'test@example.com'
    );
    expect(createPaymentIntent).not.toHaveBeenCalled();
    expect(createCheckoutSession).not.toHaveBeenCalled();
    expect(result.current.error).toBeNull();
  });

  it('THE #772 REGRESSION: two tiers send two different SKUs', async () => {
    // The original bug returned a valid price id every time — just the SAME one,
    // from one global env var. So "a price id was sent" passes on the bug and
    // proves nothing. Only comparing two tiers catches it.
    for (const sku of ['svc-care', 'svc-care-pro']) {
      const { result } = renderHook(() =>
        usePaymentButton({ ...recurringOptions, productId: sku })
      );
      act(() => {
        result.current.selectProvider('stripe');
      });
      await act(async () => {
        await result.current.initiatePayment();
      });
    }

    const sent = (
      createSubscriptionCheckout as unknown as {
        mock: { calls: unknown[][] };
      }
    ).mock.calls.map((c) => c[0]);
    expect(sent).toEqual(['svc-care', 'svc-care-pro']);
    expect(new Set(sent).size).toBe(2);
  });

  it('errors clearly when a recurring payment names no product', async () => {
    const onError = vi.fn();
    const { result } = renderHook(() =>
      usePaymentButton({ ...recurringOptions, productId: undefined, onError })
    );

    act(() => {
      result.current.selectProvider('stripe');
    });
    await act(async () => {
      await result.current.initiatePayment();
    });

    expect(createSubscriptionCheckout).not.toHaveBeenCalled();
    expect(result.current.error?.message).toMatch(/productId/);
    expect(onError).toHaveBeenCalled();
  });

  it('mounts PayPal subscription buttons for recurring payments (#104)', async () => {
    const { result } = renderHook(() => usePaymentButton(recurringOptions));

    await act(async () => {
      await result.current.mountPayPalButtons('container-id');
    });

    // Subscription mode uses createSubscription (not createOrder), driving
    // the configured Plan; no one-time order is created.
    expect(renderPayPalButtons).toHaveBeenCalledWith(
      'container-id',
      expect.objectContaining({
        createSubscription: expect.any(Function),
        onApprove: expect.any(Function),
        onError: expect.any(Function),
      })
    );
    const call = (renderPayPalButtons as ReturnType<typeof vi.fn>).mock
      .calls[0][1];
    expect(call.createOrder).toBeUndefined();
    await call.createSubscription();
    // The SKU, not a plan id — the server resolves the plan (#774).
    expect(createPayPalSubscription).toHaveBeenCalledWith(
      recurringOptions.productId,
      'test@example.com'
    );
    expect(result.current.error).toBeNull();
  });

  it('errors clearly for recurring PayPal without a productId', async () => {
    // The failure mode moved: it used to be "the one global plan id is unset",
    // now it is "you did not name a SKU". Same shape as the Stripe lane (#772).
    const { result } = renderHook(() =>
      usePaymentButton({ ...recurringOptions, productId: undefined })
    );

    await act(async () => {
      await result.current.mountPayPalButtons('container-id');
    });

    expect(renderPayPalButtons).not.toHaveBeenCalled();
    expect(result.current.error?.message).toMatch(/productId/);
  });

  it('still mounts PayPal buttons for one_time payments', async () => {
    const { result } = renderHook(() => usePaymentButton(defaultOptions));

    await act(async () => {
      await result.current.mountPayPalButtons('container-id');
    });

    expect(renderPayPalButtons).toHaveBeenCalledWith(
      'container-id',
      expect.objectContaining({
        createOrder: expect.any(Function),
        onApprove: expect.any(Function),
        onError: expect.any(Function),
      })
    );
    expect(result.current.error).toBeNull();
  });

  // #1337. "Use a different payment method" is a second attempt at the SAME purchase.
  // Sent through createPaymentIntent it needed a catalog product id the panel never has,
  // so every switch threw before anything was created; and had it worked, a fresh
  // purchase would have meant a second order for one payment. create-order's retry
  // branch copies the declined intent's amount, currency and buyer, writes no order, and
  // links the child by parent_intent_id, which the webhook and the return page follow.
  describe('a provider switch after a decline (#1337)', () => {
    const switchOptions = { ...defaultOptions, parentIntentId: 'parent-1' };

    it('Stripe: the intent is the retry child of the declined one, and checkout opens on it', async () => {
      const { result } = renderHook(() => usePaymentButton(switchOptions));
      act(() => {
        result.current.selectProvider('stripe');
      });
      await act(async () => {
        await result.current.initiatePayment();
      });

      expect(retryFailedPayment).toHaveBeenCalledWith('parent-1');
      expect(createPaymentIntent).not.toHaveBeenCalled();
      expect(createCheckoutSession).toHaveBeenCalledWith('child-456');
      expect(result.current.error).toBeNull();
    });

    it('PayPal: the order is created for the retry child', async () => {
      const { result } = renderHook(() => usePaymentButton(switchOptions));
      await act(async () => {
        await result.current.mountPayPalButtons('container-id');
      });
      const { createOrder } = vi.mocked(renderPayPalButtons).mock
        .calls[0][1] as {
        createOrder: () => Promise<string>;
      };
      await act(async () => {
        await createOrder();
      });

      expect(retryFailedPayment).toHaveBeenCalledWith('parent-1');
      expect(createPaymentIntent).not.toHaveBeenCalled();
      expect(createPayPalOrder).toHaveBeenCalledWith('child-456');
    });

    it("a refusal from the retry branch reaches the buyer in the server's words, and nothing opens", async () => {
      // e.g. #1338: the declined attempt went through after all.
      const paid =
        'This payment has already gone through, so it has not been charged again.';
      vi.mocked(retryFailedPayment).mockRejectedValueOnce(new Error(paid));
      const { result } = renderHook(() => usePaymentButton(switchOptions));
      act(() => {
        result.current.selectProvider('stripe');
      });
      await act(async () => {
        await result.current.initiatePayment();
      });

      expect(result.current.error?.message).toBe(paid);
      expect(createCheckoutSession).not.toHaveBeenCalled();
    });

    it('PayPal: a refusal from the retry branch fails createOrder, so no order is created', async () => {
      // The SDK hands a rejected createOrder to its onError, which sets the error state;
      // what the hook owns is that the refusal propagates and nothing reaches PayPal.
      const paid =
        'This payment has already gone through, so it has not been charged again.';
      vi.mocked(retryFailedPayment).mockRejectedValueOnce(new Error(paid));
      const { result } = renderHook(() => usePaymentButton(switchOptions));
      await act(async () => {
        await result.current.mountPayPalButtons('container-id');
      });
      const { createOrder } = vi.mocked(renderPayPalButtons).mock
        .calls[0][1] as {
        createOrder: () => Promise<string>;
      };

      await expect(createOrder()).rejects.toThrow(paid);
      expect(createPayPalOrder).not.toHaveBeenCalled();
    });

    it('a switch with a recurring type is refused in both lanes, not silently run as a new subscription', async () => {
      // Both recurring lanes run before the intent step, so the parent would be ignored.
      const recurringSwitch = {
        ...recurringOptions,
        parentIntentId: 'parent-1',
      };
      const { result } = renderHook(() => usePaymentButton(recurringSwitch));
      act(() => {
        result.current.selectProvider('stripe');
      });
      await act(async () => {
        await result.current.initiatePayment();
      });
      expect(result.current.error?.message).toMatch(/cannot be switched/);
      expect(createSubscriptionCheckout).not.toHaveBeenCalled();

      await act(async () => {
        await result.current.mountPayPalButtons('container-id');
      });
      expect(renderPayPalButtons).not.toHaveBeenCalled();
      expect(retryFailedPayment).not.toHaveBeenCalled();
    });
  });
});

describe('usePaymentButton: a PayPal capture PayPal is still holding (#1349)', () => {
  const options = {
    amount: 2000,
    currency: 'usd' as const,
    type: 'one_time' as const,
    customerEmail: 'test@example.com',
  };

  it('tells the buyer it is processing: no error, no onError, no onSuccess', async () => {
    const sentence =
      'Your PayPal payment is still processing. Please wait for it before paying another way.';
    vi.mocked(approvePayPalOrder).mockResolvedValueOnce({
      success: false,
      pending: true,
      error: sentence,
    });
    const onError = vi.fn();
    const onSuccess = vi.fn();
    const { result } = renderHook(() =>
      usePaymentButton({ ...options, onError, onSuccess })
    );
    await act(async () => {
      await result.current.mountPayPalButtons('container-id');
    });
    const { onApprove } = vi.mocked(renderPayPalButtons).mock.calls[0][1] as {
      onApprove: (d: { orderID: string }) => Promise<void>;
    };
    await act(async () => {
      await onApprove({ orderID: 'order-1' });
    });

    expect(result.current.pendingNotice).toBe(sentence);
    expect(result.current.error).toBeNull();
    expect(onError).not.toHaveBeenCalled();
    expect(onSuccess).not.toHaveBeenCalled();
    expect(result.current.isProcessing).toBe(false);

    // The notice is not an error the buyer can dismiss: it is the reason the pay buttons are off.
    act(() => {
      result.current.clearError();
    });
    expect(result.current.pendingNotice).toBe(sentence);
  });

  it('refuses a card payment and a new PayPal order on the same page while the capture is held', async () => {
    vi.mocked(approvePayPalOrder).mockResolvedValueOnce({
      success: false,
      pending: true,
      error: 'Your PayPal payment is still processing.',
    });
    vi.mocked(createPaymentIntent).mockClear();
    vi.mocked(createCheckoutSession).mockClear();
    vi.mocked(createPayPalOrder).mockClear();
    vi.mocked(renderPayPalButtons).mockClear();

    const { result } = renderHook(() => usePaymentButton(options));
    await act(async () => {
      await result.current.mountPayPalButtons('container-id');
    });
    const { onApprove, createOrder } = vi.mocked(renderPayPalButtons).mock
      .calls[0][1] as {
      onApprove: (d: { orderID: string }) => Promise<void>;
      createOrder: () => Promise<string>;
    };
    await act(async () => {
      await onApprove({ orderID: 'order-1' });
    });

    // Both start with newIntent() and no parent: a new purchase whose chain does not include the
    // held capture, so the server's paid gate would let it through.
    act(() => {
      result.current.selectProvider('stripe');
    });
    await act(async () => {
      await result.current.initiatePayment();
    });
    await expect(createOrder()).rejects.toThrow(/still processing/);

    expect(createPaymentIntent).not.toHaveBeenCalled();
    expect(createCheckoutSession).not.toHaveBeenCalled();
    expect(createPayPalOrder).not.toHaveBeenCalled();
  });
});
