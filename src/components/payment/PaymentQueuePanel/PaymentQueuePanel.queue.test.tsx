// The panel against the real queue (Dexie over fake-indexeddb): it has no timer
// and no manual re-read, so these only pass if a write reaches the screen.
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { paymentQueue } from '@/lib/offline-queue/payment-adapter';
import PaymentQueuePanel from './PaymentQueuePanel';

vi.mock('@/hooks/useOfflineStatus', () => ({
  useOfflineStatus: () => ({ isOffline: false }),
}));

const queueOne = () =>
  paymentQueue.queuePaymentIntent({
    amount: 100,
    currency: 'usd',
    type: 'one_time',
    customer_email: 'buyer@example.com',
  });

const count = () => screen.getByTestId('queue-count');

describe('PaymentQueuePanel with the real queue', () => {
  afterEach(async () => {
    vi.restoreAllMocks();
    await paymentQueue.clear();
  });

  it('shows a payment queued after it mounted', async () => {
    render(<PaymentQueuePanel />);
    await waitFor(() =>
      expect(count()).toHaveTextContent(/no queued payments/i)
    );

    await queueOne();

    await waitFor(() => expect(count()).toHaveTextContent(/1 pending/i));
  });

  it('shows the queue empty after Retry drains the last payment', async () => {
    const item = await queueOne();
    // Stands in for the server: the drain marks the row finished.
    vi.spyOn(paymentQueue, 'sync').mockImplementation(async () => {
      await paymentQueue.table('queuedOperations').update(item.id!, {
        status: 'completed',
      });
      return { success: 1, failed: 0, skipped: 0, conflicted: 0 };
    });
    render(<PaymentQueuePanel />);
    await waitFor(() => expect(count()).toHaveTextContent(/1 pending/i));

    fireEvent.click(screen.getByTestId('queue-retry'));

    await waitFor(() =>
      expect(count()).toHaveTextContent(/no queued payments/i)
    );
  });
});
