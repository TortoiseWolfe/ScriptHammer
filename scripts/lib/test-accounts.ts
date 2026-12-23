/**
 * Which auth users `db:reset` may delete (#1311).
 *
 * Only accounts that are recognisably test accounts: the two reserved test
 * domains, the exact addresses configured for the seeded test users, and the
 * throwaway addresses E2E generates. `TEST_EMAIL_DOMAIN` is deliberately not
 * consulted: it can be a real mail domain, and matching everyone on it would
 * delete real people.
 */
import type { SupabaseClient, User } from '@supabase/supabase-js';

const TEST_DOMAINS = ['@example.com', '@scripthammer.test'];

/**
 * The ending `generateTestEmail` (tests/e2e/utils/test-user-factory.ts) puts on
 * its throwaway accounts: a millisecond timestamp and a random tag.
 */
const GENERATED_BY_E2E = /-\d{13}-[a-z0-9]{1,6}@/;

const PAGE_SIZE = 200;

export function isTestAccount(
  email: string | undefined,
  env: Partial<NodeJS.ProcessEnv> = process.env
): boolean {
  if (!email) return false;
  const address = email.toLowerCase();
  if (TEST_DOMAINS.some((domain) => address.endsWith(domain))) return true;
  if (GENERATED_BY_E2E.test(address)) return true;
  return [
    env.TEST_USER_PRIMARY_EMAIL,
    env.TEST_USER_SECONDARY_EMAIL,
    env.TEST_USER_TERTIARY_EMAIL,
  ].some((configured) => configured?.toLowerCase() === address);
}

/**
 * Every auth user, not just the first page `listUsers()` returns.
 *
 * Reads all pages before anything is deleted, so deleting cannot shift rows
 * between pages. Throws if a page cannot be read.
 */
export async function listAllUsers(client: SupabaseClient): Promise<User[]> {
  const users: User[] = [];
  for (let page = 1; ; page++) {
    const { data, error } = await client.auth.admin.listUsers({
      page,
      perPage: PAGE_SIZE,
    });
    if (error) throw new Error(`Could not list users: ${error.message}`);
    // The server may cap a page below the size asked for, so only an empty
    // page means the end.
    if (data.users.length === 0) return users;
    users.push(...data.users);
  }
}
