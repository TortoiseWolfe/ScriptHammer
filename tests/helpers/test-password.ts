/**
 * A password for the throwaway users the contract, integration and unit tests
 * create. It is the lane's TEST_USER_PRIMARY_PASSWORD when that is set, and a
 * fresh random one for this run otherwise, so no password is written down in
 * the repository. It meets the Supabase policy (upper, lower, digit, symbol).
 */
import { randomUUID } from 'node:crypto';

function randomPassword(): string {
  return `Aa1!${randomUUID()}`;
}

export const TEST_PASSWORD: string =
  process.env.TEST_USER_PRIMARY_PASSWORD || randomPassword();
