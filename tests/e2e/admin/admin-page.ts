/**
 * Shared navigation for the admin specs (#1521).
 *
 * These specs used to wait for `networkidle` after every navigation, then sleep
 * 3 s. `networkidle` is a guess about the network ("500 ms with no requests"),
 * not a statement about the page: it can fire before the admin check has
 * answered, and never fire on a page that keeps a realtime socket or a retry
 * loop busy. Each test also paid for it twice, because the old `beforeEach`
 * loaded the home page, reloaded it and waited for `networkidle` before the
 * test's own load began, all inside the 30 s test budget.
 *
 * `gotoAdminPage` waits for the thing the test actually needs: the first
 * element each page draws only once its data has arrived. Every admin panel
 * renders its container (same `data-testid`) as a spinner while it loads, so
 * the container alone does not mean "loaded"; its stat tiles do. `AdminGate`
 * draws only a spinner until the admin check answers, so these tiles appearing
 * also means the gate has let the admin through.
 *
 * It adds no clock of its own. `timeout: 0` means only the test's own timeout
 * bounds the wait, so a slow runner gets the whole budget and a real failure
 * still fails naming the element, not a bare timeout.
 */
import { expect, type Page } from '@playwright/test';

const BP = process.env.NEXT_PUBLIC_BASE_PATH || '';

/** The first element each admin page draws once its data has loaded. */
export const ADMIN_LOADED = {
  '/admin': '[data-testid^="stat-"]',
  '/admin/payments': '[data-testid="stat-total-payments"]',
  '/admin/audit': '[data-testid="stat-logins-today"]',
  '/admin/users': '[data-testid="user-table"]',
  '/admin/messaging': '[data-testid="stat-total-conversations"]',
} as const;

export type AdminPath = keyof typeof ADMIN_LOADED;

/** Go to `${BP}${path}` and return once the page's data has rendered. */
export async function gotoAdminPage(
  page: Page,
  path: AdminPath
): Promise<void> {
  await page.goto(`${BP}${path}`);
  await expect(page.locator(ADMIN_LOADED[path]).first()).toBeVisible({
    timeout: 0,
  });
}
