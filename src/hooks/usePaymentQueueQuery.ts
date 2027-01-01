/**
 * Reads the offline payment queue and re-reads it when the queue changes (#1262).
 *
 * Dexie's `liveQuery` watches what the query touched, so a row added, changed or
 * removed (in this tab or another) re-runs it. An idle queue costs nothing.
 */

import { useEffect, useState } from 'react';
import { liveQuery } from 'dexie';
import { createLogger } from '@/lib/logger';

const logger = createLogger('hooks:usePaymentQueueQuery');

/**
 * @param query - Must be stable between renders (declare it outside the
 *   component), and must read through the queue's own Dexie tables.
 * @param initial - Returned until the first read finishes, and kept if a read
 *   fails.
 */
export function usePaymentQueueQuery<T>(
  query: () => Promise<T>,
  initial: T
): T {
  const [value, setValue] = useState(initial);

  useEffect(() => {
    const subscription = liveQuery(query).subscribe({
      next: setValue,
      error: (error: unknown) => {
        logger.warn('Payment queue read failed', { error });
      },
    });
    return () => subscription.unsubscribe();
  }, [query]);

  return value;
}
