import { test, expect, type Page } from '@playwright/test';

/**
 * The fly camera is a photo tool, and its promise is a round trip: fly somewhere, press M, and
 * the pose that lands on the clipboard reopens at the SAME camera from a link.
 *
 *   walk spawn -> F (fly) -> hold Space (rise) -> M (copy)   => pose A, higher than the spawn
 *   open A's ?pose= link -> M (copy again)                   => pose B, equal to A
 *
 * Keyboard only on purpose: pointer lock needs a real gesture in headless Chromium, and the
 * point here is the pose, not the mouse. Reading the pose back through M (rather than a
 * test-only hook) means the spec exercises the same path a photographer uses.
 *
 * WebGL honesty is the same as twin-walk-visible.spec.ts: SwiftShader is enough to build the
 * scene and reach walk; a browser with no WebGL at all skips rather than measure the runner.
 */
test.describe.configure({ timeout: 240_000 });

interface Pose {
  lat: number;
  lon: number;
  h: number;
  heading: number;
  pitch: number;
  fov: number;
}

const base = () => process.env.APP_BASE_PATH ?? '';

/** Reads the `?pose=` return link out of the block `M` puts on the clipboard. */
function poseFromBlock(block: string): { pose: Pose; search: string } {
  const m = block.match(/\?diorama&walk&pose=([-\d.,]+)/);
  expect(m, `no ?pose= link in the copied block:\n${block}`).not.toBeNull();
  const [lat, lon, h, heading, pitch, fov] = m![1].split(',').map(Number);
  return {
    pose: { lat, lon, h, heading, pitch, fov },
    search: `?diorama&walk&pose=${m![1]}`,
  };
}

async function reachWalk(page: Page, search: string) {
  await page.goto(`${base()}/chatt/${search}`);
  await page
    .locator('canvas')
    .first()
    .waitFor({ state: 'attached', timeout: 30_000 });
  const hasWebGL = await page.evaluate(() => {
    const c = document.createElement('canvas');
    return !!(c.getContext('webgl2') || c.getContext('webgl'));
  });
  test.skip(!hasWebGL, 'no WebGL in this browser (see #288)');
  await expect(page.locator('[data-stance]').first()).toBeVisible({
    timeout: 120_000,
  });
}

async function copyPose(page: Page) {
  await page.keyboard.press('KeyM');
  // The clipboard write resolves a moment after the key; poll rather than sleep.
  await expect
    .poll(async () => page.evaluate(() => navigator.clipboard.readText()), {
      timeout: 10_000,
    })
    .toContain('pose=');
  return page.evaluate(() => navigator.clipboard.readText());
}

// Desktop Chromium only, by playwright.config.ts (DESKTOP_CHROMIUM_ONLY): the clipboard grant
// below is a Chromium permission, and the pose maths is unit-tested on every engine.
test('fly up, copy the pose, reopen the link: same camera', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);

  await reachWalk(page, '?diorama&walk');

  // On foot first: the pose M copies from the ground is the reference height.
  await page.keyboard.press('KeyM');
  await expect
    .poll(async () => page.evaluate(() => navigator.clipboard.readText()))
    .toContain('pose=');
  const ground = poseFromBlock(
    await page.evaluate(() => navigator.clipboard.readText())
  );

  // F takes off. The readout is only rendered while flying, so it is the proof we left the ground.
  await page.keyboard.press('KeyF');
  await expect(page.getByTestId('twin-fly-readout')).toBeVisible({
    timeout: 10_000,
  });

  // Rise. Software GL runs a few frames a second and each is capped at 50 ms of travel, so
  // hold long enough to be unmistakable rather than tune to a speed.
  await page.keyboard.down('Space');
  await page.waitForTimeout(5_000);
  await page.keyboard.up('Space');

  const first = poseFromBlock(await copyPose(page));
  expect(
    first.pose.h,
    'Space should have lifted the camera well above the spawn'
  ).toBeGreaterThan(ground.pose.h + 3);

  // Reopen from the link, exactly as a reader of the copied block would.
  await page.goto(`${base()}/chatt/${first.search}`);
  await expect(page.locator('[data-stance]').first()).toBeVisible({
    timeout: 120_000,
  });
  // Held, with no gravity: wait out a few frames that would have dropped a walker.
  await page.waitForTimeout(3_000);

  const second = poseFromBlock(await copyPose(page)).pose;
  const a = first.pose;
  expect(second.lat).toBeCloseTo(a.lat, 5);
  expect(second.lon).toBeCloseTo(a.lon, 5);
  expect(second.h).toBeCloseTo(a.h, 0);
  expect(second.heading).toBeCloseTo(a.heading, 0);
  expect(second.pitch).toBeCloseTo(a.pitch, 0);
  expect(second.fov).toBeCloseTo(a.fov, 0);
});
