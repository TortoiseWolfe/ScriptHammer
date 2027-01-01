// Real Dexie over fake-indexeddb: what is under test is that a write to the
// queue reaches the reader with no timer.
import { renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { paymentQueue } from '@/lib/offline-queue/payment-adapter';
import { usePaymentQueueQuery } from './usePaymentQueueQuery';

const count = () => paymentQueue.getCount();

describe('usePaymentQueueQuery', () => {
  afterEach(async () => {
    await paymentQueue.clear();
  });

  it('follows the queue as rows are added and removed', async () => {
    const { result } = renderHook(() => usePaymentQueueQuery(count, -1));
    await waitFor(() => expect(result.current).toBe(0));

    const item = await paymentQueue.queuePaymentIntent({
      amount: 100,
      currency: 'usd',
      type: 'one_time',
      customer_email: 'buyer@example.com',
    });
    await waitFor(() => expect(result.current).toBe(1));

    await paymentQueue.remove(item.id!);
    await waitFor(() => expect(result.current).toBe(0));
  });

  it('keeps the last value when a read fails', async () => {
    const failing = () => Promise.reject(new Error('IndexedDB locked'));
    const { result } = renderHook(() => usePaymentQueueQuery(failing, 7));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(result.current).toBe(7);
  });
});
