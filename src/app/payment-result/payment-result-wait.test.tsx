/**
 * What the result page does when the provider has not reported back yet (#1614).
 *
 * It used to read `payment_results` once, promise to update by itself, and never look again.
 * A buyer who believed the payment had failed could pay twice.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';

const INTENT_ID = '11111111-1111-4111-8111-111111111111';

const { params, getPaymentStatus, getPaymentIntent, usePaymentReturn } =
  vi.hoisted(() => ({
    params: { current: new URLSearchParams() },
    getPaymentStatus: vi.fn(),
    getPaymentIntent: vi.fn(),
    usePaymentReturn: vi.fn(),
  }));

vi.mock('next/navigation', () => ({
  useSearchParams: () => params.current,
}));
vi.mock('@/components/auth/ProtectedRoute', () => ({
  default: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock('@/config/payment', () => ({
  featureFlags: { stripeEnabled: true, paypalEnabled: false },
}));
vi.mock('@/lib/payments/payment-service', () => ({
  getPaymentStatus,
  getPaymentIntent,
}));
vi.mock('@/lib/payments/stripe', () => ({ handleStripeRedirect: vi.fn() }));
vi.mock('@/hooks/usePaymentReturn', () => ({ usePaymentReturn }));
vi.mock(
  '@/components/payment/PaymentStatusDisplay/PaymentStatusDisplay',
  () => ({
    PaymentStatusDisplay: ({
      paymentResultId,
    }: {
      paymentResultId: string;
    }) => <p>result {paymentResultId}</p>,
  })
);
vi.mock('@/components/payment/OfflineRetryBanner', () => ({
  OfflineRetryBanner: () => null,
}));

import PaymentResultPage from './page';

const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

beforeEach(() => {
  vi.useFakeTimers();
  params.current = new URLSearchParams({ id: INTENT_ID });
  getPaymentStatus.mockReset().mockResolvedValue(null);
  getPaymentIntent.mockReset().mockResolvedValue({ id: INTENT_ID });
  usePaymentReturn.mockReset().mockReturnValue({ kind: 'idle' });
});

afterEach(() => {
  vi.useRealTimers();
});

describe('payment result page while the result is missing (#1614)', () => {
  it('looks again and shows the result when it lands', async () => {
    getPaymentStatus
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(null)
      .mockResolvedValue({ id: 'res-1' });

    render(<PaymentResultPage />);
    await wait(0);
    expect(screen.getByText(/still processing/i)).toBeInTheDocument();
    expect(usePaymentReturn).toHaveBeenLastCalledWith(null, 0);

    await wait(5_000);

    expect(screen.getByText('result res-1')).toBeInTheDocument();
    // The order is read again, so the booking link can appear.
    expect(usePaymentReturn).toHaveBeenLastCalledWith(null, 1);
  });

  it('keeps looking after a look fails', async () => {
    getPaymentStatus
      .mockResolvedValueOnce(null)
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValue({ id: 'res-2' });

    render(<PaymentResultPage />);
    await wait(0);
    await wait(5_000);

    expect(screen.getByText('result res-2')).toBeInTheDocument();
  });

  it('says when it has stopped, and looks at once when asked', async () => {
    render(<PaymentResultPage />);
    await wait(0);
    await wait(200_000);

    expect(screen.getByText(/stopped checking/i)).toBeInTheDocument();
    const looks = getPaymentStatus.mock.calls.length;
    expect(looks).toBe(9);
    await wait(200_000);
    expect(getPaymentStatus).toHaveBeenCalledTimes(looks);

    getPaymentStatus.mockResolvedValue({ id: 'res-3' });
    fireEvent.click(screen.getByRole('button', { name: /check again/i }));
    await wait(0);

    expect(screen.getByText('result res-3')).toBeInTheDocument();
  });

  it('does not wait for a payment this account does not have', async () => {
    getPaymentIntent.mockResolvedValue(null);

    render(<PaymentResultPage />);
    await wait(0);

    expect(screen.getByText(/find that payment/i)).toBeInTheDocument();
    expect(screen.queryByText(/still processing/i)).not.toBeInTheDocument();
    await wait(200_000);
    expect(getPaymentStatus).toHaveBeenCalledTimes(1);
  });
});
