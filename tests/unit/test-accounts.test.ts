import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';
import { isTestAccount, listAllUsers } from '../../scripts/lib/test-accounts';

const env = {
  TEST_USER_PRIMARY_EMAIL: 'Owner+e2e@Mail.example.org',
  TEST_EMAIL_DOMAIN: 'mail.example.org',
};

describe('isTestAccount', () => {
  it.each([
    'test@example.com',
    'test-user-b@EXAMPLE.com',
    'test-user-a@scripthammer.test',
    'owner+e2e@mail.example.org',
    'myname+e2e-signup-1765000000000-a1b2c3@gmail.com',
  ])('counts %s as a test account', (email) => {
    expect(isTestAccount(email, env)).toBe(true);
  });

  it.each([
    'someone@mail.example.org',
    'person@gmail.com',
    'admin@scripthammer.com',
    'x@notexample.com',
    undefined,
  ])('leaves %s alone', (email) => {
    expect(isTestAccount(email, env)).toBe(false);
  });
});

describe('listAllUsers', () => {
  const clientWithPages = (pages: string[][]) => {
    const listUsers = vi.fn(async ({ page }: { page: number }) => ({
      data: { users: (pages[page - 1] ?? []).map((id) => ({ id })) },
      error: null,
    }));
    return {
      listUsers,
      client: { auth: { admin: { listUsers } } } as unknown as SupabaseClient,
    };
  };

  it('reads every page until an empty one', async () => {
    const { client, listUsers } = clientWithPages([['a', 'b'], ['c']]);
    const users = await listAllUsers(client);
    expect(users.map((u) => u.id)).toEqual(['a', 'b', 'c']);
    expect(listUsers).toHaveBeenCalledTimes(3);
  });

  it('throws rather than return part of the list', async () => {
    const client = {
      auth: {
        admin: {
          listUsers: async () => ({
            data: { users: [] },
            error: { message: 'nope' },
          }),
        },
      },
    } as unknown as SupabaseClient;
    await expect(listAllUsers(client)).rejects.toThrow('nope');
  });
});
