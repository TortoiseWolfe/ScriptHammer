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

/**
 * What the page last asked the clipboard to hold. The page's `M` handler calls
 * `navigator.clipboard.writeText`; this records that call instead of depending on the
 * runner's real system clipboard, whose read permission, document focus and secure-context
 * rules differ between a developer's container and a CI runner (the first CI run copied
 * nothing readable there although the key had fired). The code under test is the key wiring
 * and the pose it writes, and both are still exercised end to end.
 */
const recordClipboard = () => {
  const w = window as unknown as { __copied?: string };
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: {
      writeText: (text: string) => {
        w.__copied = text;
        return Promise.resolve();
      },
      readText: () => Promise.resolve(w.__copied ?? ''),
    },
  });
};

const copied = (page: Page) =>
  page.evaluate(
    () => (window as unknown as { __copied?: string }).__copied ?? ''
  );

async function copyPose(page: Page) {
  // Clear first, so a block left by an earlier copy can never satisfy the wait.
  await page.evaluate(() => {
    (window as unknown as { __copied?: string }).__copied = '';
  });
  // The sampler that feeds M takes a frame or two to produce its first pose after walk starts,
  // and M before that copies nothing, so press again until the block lands.
  await expect
    .poll(
      async () => {
        await page.keyboard.press('KeyM');
        return copied(page);
      },
      { timeout: 30_000, intervals: [500, 1_000, 2_000] }
    )
    .toContain('pose=');
  return copied(page);
}

// Desktop Chromium only, by playwright.config.ts (DESKTOP_CHROMIUM_ONLY): it flies with the
// keyboard, which the touch viewports do not have, and the pose maths is unit-tested everywhere.
test('fly up, copy the pose, reopen the link: same camera', async ({
  page,
}) => {
  await page.addInitScript(recordClipboard);

  await reachWalk(page, '?diorama&walk');

  // On foot first: the pose M copies from the ground is the reference height.
  const ground = poseFromBlock(await copyPose(page));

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

  // Reopen from the link, exactly as a reader of the copied block would. Flying with the
  // keyboard never tilts the camera, so every pitch above is 0 and a reopen that levelled the
  // view (the "arrive level" first-entry reset did exactly that) would still match it. Hand the
  // link a heading, a downward pitch and a zoom of its own, so each one has to survive.
  const [lat, lon, h] = first.search.split('pose=')[1].split(',');
  const tilted = {
    heading: 123,
    pitch: -22,
    fov: 55,
  };
  const link = `?diorama&walk&pose=${lat},${lon},${h},${tilted.heading},${tilted.pitch},${tilted.fov}`;
  await page.goto(`${base()}/chatt/${link}`);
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
  expect(second.heading).toBeCloseTo(tilted.heading, 0);
  expect(second.pitch).toBeCloseTo(tilted.pitch, 0);
  expect(second.fov).toBeCloseTo(tilted.fov, 0);
});
