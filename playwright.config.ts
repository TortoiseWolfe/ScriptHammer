import { defineConfig, devices } from '@playwright/test';
import { TEST_VIEWPORTS } from './src/config/test-viewports';
import type { TestViewport } from './src/types/mobile-first';

/**
 * Read environment variables from file.
 * https://github.com/motdotla/dotenv
 */
require('dotenv').config();

/**
 * Convert TestViewport to Playwright device config
 */
function createDeviceConfig(viewport: TestViewport) {
  return {
    viewport: {
      width: viewport.width,
      height: viewport.height,
    },
    deviceScaleFactor: viewport.deviceScaleFactor,
    hasTouch: viewport.hasTouch,
    isMobile: viewport.isMobile,
    ...(viewport.userAgent && { userAgent: viewport.userAgent }),
  };
}

/**
 * Specs that need live payment-provider keys (#188, #1464). No CI lane carries
 * those keys, so these are EXCLUDED from every project rather than skipped:
 * a skipped test reports as skipped on the required check, and the zero-skip
 * gate in e2e-local.yml refuses a required run that contains one. They run
 * through `scripts/e2e-live-acceptance.sh`, which sets LIVE_PROVIDER_TESTS=1.
 * Excluded here (not tag + grep) because e2e.yml must stay grep-free: see
 * scripts/__tests__/hosted-tag-lanes.test.js.
 */
const LIVE_PROVIDER_GLOBS = process.env.LIVE_PROVIDER_TESTS
  ? []
  : ['**/payment/08-subscription-lifecycle.spec.ts'];

/**
 * #116 Phase 2 — messaging specs converted to per-test fixture isolation
 * (seedIsolatedConversation / openAsViewer). These own their data, so they run
 * in a parallel `*-msg-iso` project at workers>1 instead of the serial
 * `*-msg` shard. Add a spec here as it is converted; the serial `*-msg` project
 * `testIgnore`s this same list so nothing runs twice.
 *
 * NOTE: this is the SINGLE source of truth — `MSG_ISO_GLOBS` is used as the iso
 * projects' `testMatch` AND the serial projects' `testIgnore`.
 */
const MSG_ISO_GLOBS = [
  '**/messaging/encrypted-messaging.spec.ts',
  '**/messaging/real-time-delivery.spec.ts',
  '**/messaging/offline-queue.spec.ts',
  '**/messaging/offline-queue-sync.spec.ts',
  '**/messaging/cross-window-delivery.spec.ts',
  '**/messaging/complete-user-workflow.spec.ts',
  '**/messaging/message-delete-placeholder.spec.ts',
  '**/messaging/message-editing.spec.ts',
  '**/messaging/performance.spec.ts',
  '**/messaging/oauth-setup-modal.spec.ts',
  '**/messaging/gdpr-compliance.spec.ts',
  '**/messaging/friend-requests.spec.ts',
  '**/messaging/group-chat-multiuser.spec.ts',
];

/**
 * Specs that only make sense in desktop Chromium. The fly-camera pose round trip flies with
 * the keyboard and reads its pose from the page, so on the touch viewports (no keyboard) it
 * could only ever report a skip, and the pose maths is unit-tested on every engine. Ignoring
 * it there keeps "0 skipped" honest instead of hiding the skip inside the spec.
 */
const DESKTOP_CHROMIUM_ONLY = ['**/twin-fly-pose.spec.ts'];

const SWIFTSHADER_ARGS = [
  '--use-gl=angle',
  '--use-angle=swiftshader',
  '--ignore-gpu-blocklist',
  '--enable-unsafe-swiftshader',
];

/* Parallelism for the iso projects is driven by Playwright's `--workers` CLI
 * flag passed per CI job (so only the iso shard runs workers>1; gen/serial msg
 * stay at the global `workers:1`). Locally, `fullyParallel` on the iso project
 * + the default worker pool gives parallelism for free. */

/* Per-test budget for the iso messaging projects. A bidirectional test opens
 * TWO browser contexts, each paying a gate-load (~11s) + Argon2id unlock (~3s,
 * TIME_COST=3 — never lowered) before the first send. The Playwright default
 * (30s) is exhausted by the two opens alone, so the test would time out and its
 * afterEach would cascade-delete the partner's key mid-send → a spurious 406
 * "needs to sign in". Size the budget to the work this slice actually does.
 * Scoped to the iso projects so real hangs elsewhere still fail fast. */
const MSG_ISO_TIMEOUT = 180_000;

// Headless Firefox in the CI image gets no WebGL at all, so the 3D game
// and twin tests skip themselves. Headed Firefox on a virtual display gets
// software WebGL. scripts/ci/playwright-in-container.sh starts that display
// and exports DISPLAY for the firefox-gen project only, so Firefox runs headed
// only there in CI; local dev containers stay headless. Only firefox-gen needs
// it: every WebGL test is outside messaging/, and the messaging projects stay
// headless like main's (a headed firefox-msg-iso flaked "locator.click timed
// out" on the Send button in two full runs, main's headless runs in none).
const FIREFOX_HEADLESS = !(process.env.CI && process.env.DISPLAY);

/**
 * See https://playwright.dev/docs/test-configuration.
 */
export default defineConfig({
  testDir: './tests/e2e',
  /* Global setup runs once before all tests - validates prerequisites */
  globalSetup: './tests/e2e/global-setup.ts',
  /* Run test files sequentially on CI to avoid parallel database contention.
   * Shard 2 messaging tests share test users in Supabase — parallel execution
   * causes page.goto timeouts, missing conversations, and Realtime failures.
   * Locally, parallel is fine (single user, no contention). */
  fullyParallel: !process.env.CI,
  /* Fail the build on CI if you accidentally left test.only in the source code. */
  forbidOnly: !!process.env.CI,
  /* Retry on CI only */
  retries: process.env.CI ? 2 : 0,
  /* Default to 1 worker on CI. The *-gen and serial *-msg projects share
   * fixed test users, so intra-shard parallelism would cause cross-file
   * interference. The per-test-isolated *-msg-iso projects override this to
   * workers>1 via the CI job's --workers flag (#116 Phase 2) — each of their
   * tests owns its own throwaway users, so there is no shared state to race. */
  workers: process.env.CI ? 1 : undefined,
  /* Reporter to use. See https://playwright.dev/docs/test-reporters */
  reporter: [
    ['html', { open: 'never' }],
    ['list'],
    process.env.CI ? ['github'] : ['line'],
    ['json', { outputFile: 'test-results/results.json' }],
    ['junit', { outputFile: 'test-results/junit.xml' }],
    // Names any test that finished having run ZERO assertions (#396). Reports
    // only — it cannot fail a run. The `json` reporter above cannot do this: its
    // result objects carry no `steps`, so assertion counts are reachable only
    // through the reporter API.
    ['./tests/e2e/reporters/assertion-count-reporter.ts'],
  ],
  /* Shared settings for all the projects below. See https://playwright.dev/docs/api/class-testoptions. */
  use: {
    /* Base URL to use in actions like `await page.goto('/')`. */
    baseURL: process.env.BASE_URL || 'http://localhost:3000',
    /* Collect trace when retrying the failed test. See https://playwright.dev/docs/trace-viewer
     * Do NOT trace the first attempt ('retain-on-first-failure' or 'on'): it makes
     * Playwright's WebKit build crash in libsoup 3.6.5 (Playwright issue 42803), which shows
     * up as "page.reload: WebKit encountered an internal error" flakes (#1480). Same code,
     * WebKit only: tracing the first attempt gave 2 flaky; 'on-first-retry' gave 0 of 786. */
    trace: 'on-first-retry',
    /* Screenshot on failure — and `only-on-failure` is the value that means that.
     * This read `'on'`, which captures one for EVERY test, while the comment beside
     * it claimed failures only. Across 24 shards that is thousands of images nobody
     * looks at, and it is why uploading `test-results/` was not viable before (#766). */
    screenshot: 'only-on-failure',
    /* Retain video on failure */
    video: 'retain-on-failure',
    /* Maximum time each action can take. 15s accounts for Supabase free tier
     * query latency after conversation selection in messaging tests. */
    actionTimeout: 15000,
    /* Navigation timeout — 60s to account for Argon2id key derivation
     * during handleReAuthModal after each page.goto('/messages') */
    navigationTimeout: 60000,
    /* Emulate mobile device capabilities */
    isMobile: false,
    /* Block service workers — they intercept navigations and cause
     * ERR_ABORTED / "frame was detached" errors during page.goto()
     * and page.reload() across all browsers, not just WebKit. */
    serviceWorkers: 'block',
    /* Context options */
    contextOptions: {
      ignoreHTTPSErrors: true,
    },
  },

  /* Configure projects with ordered execution for rate-limiting isolation */
  /* Note: storageState is set per-project (setup uses base, others use authenticated) */
  projects: [
    // ============================================================
    // AUTH SETUP: Runs once, saves authenticated browser state
    // All parallel projects depend on this and reuse the cached state.
    // ============================================================
    {
      name: 'setup',
      testMatch: /auth\.setup\.ts/,
      use: {
        storageState: './tests/e2e/fixtures/storage-state.json',
        launchOptions: { args: SWIFTSHADER_ARGS },
      },
    },

    // ============================================================
    // ORDERED PROJECTS: Rate-limiting tests run FIRST (unauthenticated)
    // This kept sign-up tests from exhausting Supabase's IP-based rate
    // limits before the lockout specs ran. Since #1245 neither of the
    // first two spends real quota (one mocks Auth's 429, the other seeds
    // its own victim), so the order is harmless rather than load-bearing.
    // ============================================================

    // Rate-limiting tests - run FIRST with clean IP quota
    {
      name: 'rate-limiting',
      testDir: './tests/e2e/auth',
      testMatch: /rate-limiting\.spec\.ts/,
      use: {
        ...devices['Desktop Chrome'],
        storageState: './tests/e2e/fixtures/storage-state.json',
        launchOptions: { args: SWIFTSHADER_ARGS },
      },
    },

    // Brute-force tests - run after rate-limiting
    {
      name: 'brute-force',
      testDir: './tests/e2e/security',
      testMatch: /brute-force\.spec\.ts/,
      dependencies: ['rate-limiting'],
      use: {
        ...devices['Desktop Chrome'],
        storageState: './tests/e2e/fixtures/storage-state.json',
        launchOptions: { args: SWIFTSHADER_ARGS },
      },
    },

    // Sign-up tests - run LAST (consumes rate limit quota)
    {
      name: 'signup',
      testDir: './tests/e2e/auth',
      testMatch: /sign-up\.spec\.ts/,
      dependencies: ['brute-force'],
      use: {
        ...devices['Desktop Chrome'],
        storageState: './tests/e2e/fixtures/storage-state.json',
        launchOptions: { args: SWIFTSHADER_ARGS },
      },
    },

    // basePath project (#157): runs ONLY against a dedicated
    // NEXT_PUBLIC_BASE_PATH=/ScriptHammer build served under a /ScriptHammer
    // prefix (see .github/workflows/e2e.yml). It inherits the prefixed
    // baseURL from BASE_URL (global `use.baseURL`), needs no auth/setup
    // (the smoke intercepts the signup POST), and is EXCLUDED from every
    // root-anchored project below via `**/basepath/**` in their testIgnore.
    {
      name: 'basepath',
      testMatch: '**/basepath/**',
      use: {
        ...devices['Desktop Chrome'],
        launchOptions: { args: SWIFTSHADER_ARGS },
      },
    },

    // ============================================================
    // PARALLEL PROJECTS: Pre-authenticated via storageState
    // These exclude rate-limiting, brute-force, and sign-up tests
    // ============================================================

    // Messaging tests isolated into their own project — sharded separately
    // in CI to prevent state contention (friend-requests deletes connections
    // that encrypted-messaging/group-chat/offline-queue need).
    // Serial (workers:1): the UNconverted specs that still share PRIMARY/TERTIARY.
    {
      name: 'chromium-msg',
      testMatch: '**/messaging/**',
      testIgnore: ['**/examples/**', ...MSG_ISO_GLOBS],
      dependencies: ['setup'],
      use: {
        ...devices['Desktop Chrome'],
        storageState: './tests/e2e/fixtures/storage-state-auth.json',
        launchOptions: { args: SWIFTSHADER_ARGS },
      },
    },

    // #116 Phase 2: messaging specs converted to per-test fixture isolation.
    // These own their data, so they run fully parallel (workers>1 via the CI
    // job's `--workers` flag). storageState is irrelevant — each test injects
    // its own throwaway viewer session — but kept for parity.
    {
      name: 'chromium-msg-iso',
      testMatch: MSG_ISO_GLOBS,
      fullyParallel: true,
      timeout: MSG_ISO_TIMEOUT,
      dependencies: ['setup'],
      use: {
        ...devices['Desktop Chrome'],
        storageState: './tests/e2e/fixtures/storage-state-auth.json',
        launchOptions: { args: SWIFTSHADER_ARGS },
      },
    },

    // General (non-messaging) tests
    {
      name: 'chromium-gen',
      testIgnore: [
        '**/messaging/**', // handled by chromium-msg
        '**/examples/**', // POM tutorial, not production tests
        '**/rate-limiting.spec.ts',
        '**/brute-force.spec.ts',
        '**/sign-up.spec.ts',
        '**/basepath/**', // basePath project only (root-anchored build here)
        '**/signup-mailer/**', // local-Mailpit only — playwright.signup-mailer.config.ts
        '**/smoke/**', // live-prod only — playwright.smoke.config.ts
        ...LIVE_PROVIDER_GLOBS, // needs live Stripe keys — see the constant
      ],
      dependencies: ['setup'],
      use: {
        ...devices['Desktop Chrome'],
        storageState: './tests/e2e/fixtures/storage-state-auth.json',
        launchOptions: { args: SWIFTSHADER_ARGS },
      },
    },

    // Firefox: split into msg/gen the same way as chromium
    {
      name: 'firefox-msg',
      testMatch: '**/messaging/**',
      testIgnore: ['**/examples/**', ...MSG_ISO_GLOBS],
      dependencies: ['setup'],
      use: {
        ...devices['Desktop Firefox'],
        storageState: './tests/e2e/fixtures/storage-state-auth.json',
      },
    },
    {
      name: 'firefox-msg-iso',
      testMatch: MSG_ISO_GLOBS,
      fullyParallel: true,
      timeout: MSG_ISO_TIMEOUT,
      dependencies: ['setup'],
      use: {
        ...devices['Desktop Firefox'],
        storageState: './tests/e2e/fixtures/storage-state-auth.json',
      },
    },
    {
      name: 'firefox-gen',
      testIgnore: [
        '**/messaging/**',
        '**/examples/**',
        '**/rate-limiting.spec.ts',
        '**/brute-force.spec.ts',
        '**/sign-up.spec.ts',
        '**/basepath/**', // basePath project only (root-anchored build here)
        '**/signup-mailer/**', // local-Mailpit only — playwright.signup-mailer.config.ts
        '**/smoke/**', // live-prod only — playwright.smoke.config.ts
        ...LIVE_PROVIDER_GLOBS, // needs live Stripe keys — see the constant
        ...DESKTOP_CHROMIUM_ONLY, // clipboard + keyboard fly: Chromium desktop only
      ],
      dependencies: ['setup'],
      use: {
        ...devices['Desktop Firefox'],
        storageState: './tests/e2e/fixtures/storage-state-auth.json',
        headless: FIREFOX_HEADLESS,
      },
    },

    // WebKit: split into msg/gen the same way as chromium
    {
      name: 'webkit-msg',
      testMatch: '**/messaging/**',
      testIgnore: ['**/examples/**', ...MSG_ISO_GLOBS],
      dependencies: ['setup'],
      use: {
        ...devices['Desktop Safari'],
        storageState: './tests/e2e/fixtures/storage-state-auth.json',
      },
    },
    {
      name: 'webkit-msg-iso',
      testMatch: MSG_ISO_GLOBS,
      fullyParallel: true,
      timeout: MSG_ISO_TIMEOUT,
      dependencies: ['setup'],
      use: {
        ...devices['Desktop Safari'],
        storageState: './tests/e2e/fixtures/storage-state-auth.json',
      },
    },
    {
      name: 'webkit-gen',
      testIgnore: [
        '**/messaging/**',
        '**/examples/**',
        '**/rate-limiting.spec.ts',
        '**/brute-force.spec.ts',
        '**/sign-up.spec.ts',
        '**/basepath/**', // basePath project only (root-anchored build here)
        '**/signup-mailer/**', // local-Mailpit only — playwright.signup-mailer.config.ts
        '**/smoke/**', // live-prod only — playwright.smoke.config.ts
        ...LIVE_PROVIDER_GLOBS, // needs live Stripe keys — see the constant
        ...DESKTOP_CHROMIUM_ONLY, // clipboard + keyboard fly: Chromium desktop only
      ],
      dependencies: ['setup'],
      use: {
        ...devices['Desktop Safari'],
        storageState: './tests/e2e/fixtures/storage-state-auth.json',
      },
    },

    /* Mobile-first test viewports (PRP-017) */
    ...TEST_VIEWPORTS.filter((v) => v.category === 'mobile').map(
      (viewport) => ({
        name: `Mobile - ${viewport.name}`,
        testIgnore: [
          '**/examples/**',
          '**/rate-limiting.spec.ts',
          '**/brute-force.spec.ts',
          '**/sign-up.spec.ts',
          '**/basepath/**', // basePath project only (root-anchored build here)
          '**/signup-mailer/**', // local-Mailpit only — playwright.signup-mailer.config.ts
          '**/smoke/**', // live-prod only — playwright.smoke.config.ts
          ...LIVE_PROVIDER_GLOBS, // needs live Stripe keys — see the constant
          ...DESKTOP_CHROMIUM_ONLY, // clipboard + keyboard fly: Chromium desktop only
        ],
        dependencies: ['setup'],
        use: {
          ...createDeviceConfig(viewport),
          storageState: './tests/e2e/fixtures/storage-state-auth.json',
          launchOptions: { args: SWIFTSHADER_ARGS },
        },
      })
    ),

    /* Tablet viewports */
    ...TEST_VIEWPORTS.filter((v) => v.category === 'tablet').map(
      (viewport) => ({
        name: `Tablet - ${viewport.name}`,
        testIgnore: [
          '**/examples/**',
          '**/rate-limiting.spec.ts',
          '**/brute-force.spec.ts',
          '**/sign-up.spec.ts',
          '**/basepath/**', // basePath project only (root-anchored build here)
          '**/signup-mailer/**', // local-Mailpit only — playwright.signup-mailer.config.ts
          '**/smoke/**', // live-prod only — playwright.smoke.config.ts
          ...LIVE_PROVIDER_GLOBS, // needs live Stripe keys — see the constant
          ...DESKTOP_CHROMIUM_ONLY, // clipboard + keyboard fly: Chromium desktop only
        ],
        dependencies: ['setup'],
        use: {
          ...createDeviceConfig(viewport),
          storageState: './tests/e2e/fixtures/storage-state-auth.json',
          launchOptions: { args: SWIFTSHADER_ARGS },
        },
      })
    ),

    /* Test against branded browsers. */
    // {
    //   name: 'Microsoft Edge',
    //   use: { ...devices['Desktop Edge'], channel: 'msedge' },
    // },
    // {
    //   name: 'Google Chrome',
    //   use: { ...devices['Desktop Chrome'], channel: 'chrome' },
    // },
  ],

  /* Run your local dev server before starting the tests */
  webServer: process.env.SKIP_WEBSERVER
    ? undefined
    : process.env.CI
      ? {
          command: 'npx serve out -l 3000',
          url: 'http://localhost:3000',
          reuseExistingServer: false,
          timeout: 60 * 1000,
          stdout: 'pipe',
          stderr: 'pipe',
        }
      : {
          command: 'pnpm run dev',
          url: 'http://localhost:3000',
          reuseExistingServer: true,
          timeout: 120 * 1000,
          stdout: 'pipe',
          stderr: 'pipe',
        },

  /* Output folders */
  outputDir: 'test-results/',
});
