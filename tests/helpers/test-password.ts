/**
 * A password for the throwaway users the contract, integration and unit tests
 * create. It is the lane's TEST_USER_PRIMARY_PASSWORD when that is set, and a
 * fresh random one for this run otherwise, so no password is written down in
 * the repository. The random one meets the usual policy (upper, lower, digit,
 * symbol); an environment value is whatever the lane set, so a test of the
 * password rules uses STRONG_TEST_PASSWORD instead.
 */
import { randomUUID } from 'node:crypto';

function randomPassword(): string {
  return `Aa1!${randomUUID()}`;
}

/** Always a fresh random password that meets the policy, whatever the environment holds. */
export const STRONG_TEST_PASSWORD: string = randomPassword();

export const TEST_PASSWORD: string =
  process.env.TEST_USER_PRIMARY_PASSWORD || randomPassword();
