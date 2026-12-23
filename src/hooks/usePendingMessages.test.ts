/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { usePendingMessages } from './usePendingMessages';

const queue = vi.hoisted(() => ({
  queue: [] as never[],
  syncQueue: vi.fn(async () => {}),
  refresh: vi.fn(async () => {}),
}));

vi.mock('./useOfflineQueue', () => ({ useOfflineQueue: () => queue }));

describe('usePendingMessages: addPending', () => {
  const setOnline = (value: boolean) =>
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(value);

  beforeEach(() => {
    queue.syncQueue.mockClear();
    queue.refresh.mockClear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  const add = async (conversationId: string | null) => {
    const hook = renderHook(() => usePendingMessages(conversationId));
    await act(async () => {
      hook.result.current.addPending('m1', 'hello');
    });
    return hook;
  };

  it('sends a message queued while online, after reading it from the queue', async () => {
    setOnline(true);
    const hook = await add('c1');

    expect(hook.result.current.pendingMessages.map((m) => m.id)).toEqual([
      'm1',
    ]);
    expect(queue.syncQueue).toHaveBeenCalledTimes(1);
    expect(queue.refresh.mock.invocationCallOrder[0]).toBeLessThan(
      queue.syncQueue.mock.invocationCallOrder[0]
    );
  });

  it('leaves a message queued while offline for the reconnect', async () => {
    setOnline(false);
    await add('c1');

    expect(queue.refresh).toHaveBeenCalledTimes(1);
    expect(queue.syncQueue).not.toHaveBeenCalled();
  });

  it('does nothing without a conversation', async () => {
    setOnline(true);
    await add(null);

    expect(queue.syncQueue).not.toHaveBeenCalled();
  });
});
