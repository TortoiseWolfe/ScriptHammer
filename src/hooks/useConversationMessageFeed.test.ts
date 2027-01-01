import { renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CHANGE_BATCH_MS,
  CONNECTED_POLL_MS,
  DISCONNECTED_POLL_MS,
  useConversationMessageFeed,
} from './useConversationMessageFeed';
import type { SubscribeOptions } from '@/services/messaging/providers';

const { subscribe, unsubscribe } = vi.hoisted(() => ({
  subscribe: vi.fn(),
  unsubscribe: vi.fn(),
}));

vi.mock('@/services/messaging/providers', () => ({
  messagingProvider: { realtime: { subscribe } },
}));

vi.mock('@/lib/supabase/client', () => ({
  createClient: () => ({
    auth: {
      getSession: vi.fn().mockResolvedValue({
        data: { session: { user: { id: 'me' }, access_token: 't' } },
      }),
    },
  }),
}));

/** The options and change callback of the most recent subscription. */
function latest(): { opts: SubscribeOptions; change: () => void } {
  const [, opts, onChange] = subscribe.mock.lastCall!;
  return {
    opts,
    change: () => onChange({ eventType: 'INSERT', new: null, old: null }),
  };
}

async function mount(conversationId = 'conv-1') {
  const reload = vi.fn();
  const view = renderHook(({ id }) => useConversationMessageFeed(id, reload), {
    initialProps: { id: conversationId },
  });
  // Let getSession resolve so the subscription exists.
  await vi.advanceTimersByTimeAsync(0);
  return { reload, ...view };
}

describe('useConversationMessageFeed', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    subscribe.mockReset().mockReturnValue({ unsubscribe });
    unsubscribe.mockReset();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('subscribes to this conversation only', async () => {
    await mount('conv-7');
    expect(latest().opts.table).toBe('messages');
    expect(latest().opts.filter).toEqual({
      column: 'conversation_id',
      value: 'conv-7',
    });
  });

  it('reads once for a burst of changes', async () => {
    const { reload } = await mount();
    const { change } = latest();

    change();
    change();
    change();
    expect(reload).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(CHANGE_BATCH_MS);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('keeps the 10s timer while realtime is not connected', async () => {
    const { reload } = await mount();
    await vi.advanceTimersByTimeAsync(DISCONNECTED_POLL_MS * 3);
    expect(reload).toHaveBeenCalledTimes(3);
  });

  it('reads on joining, then once a minute while connected', async () => {
    const { reload } = await mount();
    latest().opts.onStatus!(true);

    await vi.advanceTimersByTimeAsync(CHANGE_BATCH_MS);
    expect(reload).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(CONNECTED_POLL_MS - DISCONNECTED_POLL_MS);
    expect(reload).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(DISCONNECTED_POLL_MS * 2);
    expect(reload).toHaveBeenCalledTimes(2);
  });

  it('goes back to the 10s timer when the connection drops', async () => {
    const { reload } = await mount();
    const { opts } = latest();
    opts.onStatus!(true);
    await vi.advanceTimersByTimeAsync(CHANGE_BATCH_MS);
    opts.onStatus!(false);
    reload.mockClear();

    await vi.advanceTimersByTimeAsync(DISCONNECTED_POLL_MS * 2);
    expect(reload).toHaveBeenCalledTimes(2);
  });

  it('reads nothing while hidden, and reads when the tab returns', async () => {
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
    const { reload } = await mount();

    latest().change();
    await vi.advanceTimersByTimeAsync(DISCONNECTED_POLL_MS * 3);
    expect(reload).not.toHaveBeenCalled();

    hidden.mockReturnValue(false);
    document.dispatchEvent(new Event('visibilitychange'));
    await vi.advanceTimersByTimeAsync(CHANGE_BATCH_MS);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('uses a new channel name each time, and drops the old one', async () => {
    const { rerender } = await mount('conv-a');
    const first = latest().opts.channelKey;

    rerender({ id: 'conv-b' });
    await vi.advanceTimersByTimeAsync(0);
    rerender({ id: 'conv-a' });
    await vi.advanceTimersByTimeAsync(0);

    expect(unsubscribe).toHaveBeenCalledTimes(2);
    expect(latest().opts.channelKey).not.toBe(first);
  });

  it('stops everything on unmount', async () => {
    const { reload, unmount } = await mount();
    const { change } = latest();
    change();

    unmount();
    await vi.advanceTimersByTimeAsync(CONNECTED_POLL_MS);

    expect(unsubscribe).toHaveBeenCalledTimes(1);
    expect(reload).not.toHaveBeenCalled();
  });
});
