/**
 * Tells an open conversation when to re-read its messages (#1253, #57).
 *
 * A realtime change to this conversation's rows is only a refetch trigger: the
 * payload is never read, so the re-read still goes through the
 * authorization-scoped history method (C29).
 *
 * A timer stays behind it, because a dropped event is silent. It runs at the old
 * 10s cadence until realtime reports it is connected, and once a minute after.
 */

import { useEffect, useRef } from 'react';
import { createClient } from '@/lib/supabase/client';
import { messagingProvider } from '@/services/messaging/providers';
import { authContextFromSession } from '@/services/messaging/providers/auth-context';
import type { Subscription } from '@/services/messaging/providers';
import { createLogger } from '@/lib/logger';

const logger = createLogger('hooks:useConversationMessageFeed');

/** Timer cadence while realtime is not connected. */
export const DISCONNECTED_POLL_MS = 10_000;
/** Longest gap between reads while realtime is connected. */
export const CONNECTED_POLL_MS = 60_000;
/** A burst of row changes (marking many messages read) becomes one read. */
export const CHANGE_BATCH_MS = 250;

// supabase-js hands back the existing channel for a repeated name, and adding a
// listener to a subscribed channel throws. Removal is async, so every
// subscription needs a name of its own.
let subscriptionCount = 0;

export function useConversationMessageFeed(
  conversationId: string,
  reload: () => void
): void {
  const reloadRef = useRef(reload);
  useEffect(() => {
    reloadRef.current = reload;
  }, [reload]);

  useEffect(() => {
    let cancelled = false;
    let connected = false;
    let lastRead = Date.now();
    let batch: ReturnType<typeof setTimeout> | undefined;
    let subscription: Subscription | undefined;

    const readIfVisible = () => {
      if (document.hidden) return;
      lastRead = Date.now();
      reloadRef.current();
    };

    const readSoon = () => {
      if (cancelled || batch !== undefined) return;
      batch = setTimeout(() => {
        batch = undefined;
        readIfVisible();
      }, CHANGE_BATCH_MS);
    };

    const timer = setInterval(() => {
      if (connected && Date.now() - lastRead < CONNECTED_POLL_MS) return;
      readIfVisible();
    }, DISCONNECTED_POLL_MS);

    // Changes that arrived while the tab was hidden were not read.
    const handleVisibility = () => readSoon();
    document.addEventListener('visibilitychange', handleVisibility);

    const subscribe = async () => {
      const { data } = await createClient().auth.getSession();
      if (cancelled || !data.session) return;

      subscriptionCount += 1;
      subscription = messagingProvider.realtime.subscribe(
        authContextFromSession(data.session),
        {
          table: 'messages',
          channelKey: `conversation-messages-${conversationId}-${subscriptionCount}`,
          filter: { column: 'conversation_id', value: conversationId },
          onStatus: (isConnected) => {
            if (cancelled) return;
            // Read once on joining: a message can land between the first
            // history read and the join.
            if (isConnected && !connected) readSoon();
            connected = isConnected;
          },
        },
        readSoon
      );
    };

    subscribe().catch((error: unknown) => {
      // The timer above still delivers messages.
      logger.warn('Realtime subscription failed', { error });
    });

    return () => {
      cancelled = true;
      clearInterval(timer);
      clearTimeout(batch);
      document.removeEventListener('visibilitychange', handleVisibility);
      subscription?.unsubscribe();
    };
  }, [conversationId]);
}
