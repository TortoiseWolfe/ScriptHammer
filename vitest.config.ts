import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import path from 'path';

export default defineConfig({
  plugins: [react()],
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: './tests/setup.ts',
    css: {
      modules: {
        classNameStrategy: 'non-scoped',
      },
    },
    exclude: [
      'node_modules/**',
      '.next/**',
      'out/**',
      // Sibling build outputs. `out/**` alone was not enough — see the coverage
      // exclude below for what that cost (#978).
      'out-basepath/**',
      '.pay-verify/**',
      '.chatt-verify/**',
      'scripts/**/*.test.js', // Exclude Node.js test runner tests
      'scripts/__tests__/**', // Exclude all script tests
      'tests/e2e/**', // Exclude Playwright E2E tests
      // EVERY Playwright directory must be listed here, not just tests/e2e (#1209).
      // A Playwright spec collected by Vitest fails with "did not expect
      // test.beforeEach() to be called here", which names neither the runner nor the
      // directory — it reads like a duplicate @playwright/test install. The #1209 probe
      // lives outside tests/e2e deliberately (playwright-env-forwarding.test.js walks
      // that tree), so it needed its own line. Pinned by playwright-dirs-excluded.test.js.
      'tests/idb/**', // Playwright: IndexedDB capability probe
      'supabase/functions/**', // Deno Edge Function tests — run via `deno test`, not Vitest
      '**/.component-backup-*/**', // Exclude backup directories
      // Excluded because each file still holds `expect(true).toBe(false)` placeholders AND
      // posts to a live Edge Function URL, so neither would pass here. The functions now exist
      // (supabase/functions/send-payment-email, paypal-webhook), so "not yet implemented" is no
      // longer the reason: these are kept, not deleted, until the placeholders become real
      // assertions run against a local Supabase (tracked in #1263).
      'tests/contract/email-notifications.test.ts', // 15 placeholders + 2 live Edge Function calls
      'tests/contract/paypal-webhook.test.ts', // 12 placeholders + 3 live Edge Function calls
      // Exclude contract/integration tests requiring dedicated test Supabase instance
      // These tests require specific configuration and will hit rate limits on shared instances
      // Run with: pnpm test tests/contract --run or pnpm test tests/integration when test DB is properly configured
      'tests/contract/auth/oauth.contract.test.ts', // 1 test - config mismatch
      'tests/integration/auth/oauth-flow.test.ts', // 6 tests - rate limit
      'tests/integration/auth/password-reset-flow.test.ts', // 2 tests - rate limit
      'tests/integration/auth/protected-routes.test.ts', // 10 tests - flaky/rate limit
      'tests/integration/auth/sign-in-flow.test.ts', // 7 tests - rate limit
      'tests/integration/auth/sign-up-flow.test.ts', // 5 tests - rate limit + config
      // Exclude avatar integration tests requiring real browser Canvas API
      // These are covered by E2E tests in /e2e/avatar/upload.spec.ts
      'src/lib/avatar/__tests__/image-processing.test.ts', // 6 tests - requires real Canvas
      'src/lib/avatar/__tests__/validation.test.ts', // 7 tests - createImageBitmap dimension checks need real browser
      'tests/integration/avatar/upload-flow.integration.test.ts', // 4 tests - requires real browser
      // Exclude messaging schema verification - hits real Supabase, rate limit / transient failures
      'tests/integration/messaging/database-setup.test.ts', // DB schema verification - run manually after migrations
      // Exclude RLS tests — require local Supabase instance with correct schema.
      // CI has Supabase credentials (for build/deploy) so the skipIf guard passes,
      // but the CI instance doesn't have the right schema for these tests.
      // Run locally with: docker compose --profile supabase up && pnpm test:rls
      'tests/rls/**',
      // #266 provider-conformance runners are live cross-user round-trips (same
      // infra needs as tests/rls/**). They run via `pnpm test:rls`
      // (vitest.rls.config.ts), never in the default jsdom/mock suite.
      'tests/contract/messaging-provider.supabase.test.ts',
      'tests/contract/messaging-provider.dotnet.test.ts',
      // Seven contract suites need a live local Supabase, the service role key and
      // Mailpit. They run in the Conformance lane via vitest.rls.config.ts, never here.
      'tests/contract/auth/sign-out.contract.test.ts',
      'tests/contract/auth/sign-in.contract.test.ts',
      'tests/contract/auth/sign-up.contract.test.ts',
      'tests/contract/auth/password-reset.contract.test.ts',
      'tests/contract/profile/get-profile.contract.test.ts',
      'tests/contract/profile/update-profile.contract.test.ts',
      'tests/contract/profile/delete-account.contract.test.ts',
      // Real-Supabase integration suites (RLS on connections and on payment rows): both need a
      // live Supabase with seeded or created users (connections.test.ts also needs the service
      // role key; payment-isolation.test.ts signs in two seeded users), so neither can run in
      // the jsdom suite. NOTE:
      // vitest.rls.config.ts does not include them either, so today they run in NO lane (#1263).
      // Moving them into tests/rls or the conformance include list is the fix.
      'tests/integration/messaging/connections.test.ts',
      'src/tests/integration/payment-isolation.test.ts',
      // Admin contract tests need live Supabase + a seeded admin; they run in conformance via vitest.rls.config.ts (#1379)
      'tests/contract/admin/admin-access.contract.test.ts',
    ],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'json', 'html'],
      exclude: [
        'node_modules/**',
        '**/*.stories.tsx',
        '**/*.config.*',
        '.next/**',
        'out/**',
        // BUILD OUTPUT IS NOT SOURCE, AND `out/**` DID NOT COVER ALL OF IT (#978).
        //
        // The repo's own scripts write export directories next to `out/`, and every
        // file in them counted as 0%-covered source. Measured on one checkout: 9,778
        // statements across out-basepath (5,445, from scripts/serve-basepath.sh),
        // .pay-verify (3,293) and .chatt-verify (1,040) — dragging a 70.52% tree to
        // 59.22% and failing all four thresholds on a clean checkout with all 452 test
        // files passing.
        //
        // The failure only reaches people who have run the verification builds the
        // docs tell them to run, and it reads as "your branch broke coverage" rather
        // than "your working tree has build output in it". It cost exactly that
        // misdiagnosis, twice, before being measured.
        'out-basepath/**',
        '.pay-verify/**',
        '.chatt-verify/**',
        'coverage/**',
        'public/**',
        '.storybook/**',
        'storybook-static/**',
        '**/*.bundle.js',
        '**/mockServiceWorker.js',
        '**/sw.js',
        '**/__mocks__/**',
        '**/test/**',
        '**/*.test.*',
        '**/*.accessibility.test.*',
        'tests/**',
        'scripts/**',
        // Next.js route files — integration-level, covered by E2E not unit tests
        '**/app/**/page.tsx',
        '**/app/**/layout.tsx',
        '**/app/**/loading.tsx',
        '**/app/**/error.tsx',
        '**/app/**/not-found.tsx',
        '**/app/**/template.tsx',
        '**/app/**/global-error.tsx',
        '**/app/api/**',
        '**/middleware.ts',
        // Barrel exports (re-exports only)
        '**/index.tsx',
        '**/index.ts',
        // Type-only and declaration files. `**/types/**` is gone (#1263): src/types/result.ts
        // carries runtime code with its own test, and a directory glob hid it.
        '**/types.ts',
        '**/*.d.ts',
        // Mocks
        '**/mocks/**',
        // Config/generated files
        'plopfile.js',
        '**/config/project-detected.ts',
        // Static config/data files (no logic to test)
        'src/config/**',
        // Docs/specs contract stubs (design artifacts, not runtime code)
        'docs/**',
        'specs/**',
        'supabase/**',
        // Pages directory (legacy, not used with App Router)
        'src/pages/**',
        // Browser-only APIs not available in jsdom
        '**/utils/pwa-test.ts',
        '**/utils/web-vitals.ts',
        '**/utils/performance.ts',
        '**/PWAInstall.tsx',
        '**/useOfflineStatus.ts',
        '**/useNetworkStatus.ts',
        '**/ThemeScript.tsx',
        '**/theme/ThemeSwitcher.tsx',
        // Server-only Supabase (requires Node runtime, not jsdom)
        '**/lib/supabase/server.ts',
        '**/lib/auth/protected-route.tsx',
        // Third-party widget wrappers (Disqus, etc.)
        '**/DisqusComments.tsx',
        // Map components (require Leaflet/browser geolocation)
        '**/map/**',
        // Calendar provider wrappers (third-party embeds)
        '**/calendar/**',
        // Test utilities (not application code)
        '**/utils/test-utils.ts',
        // Error boundaries (tested via E2E, need real error propagation)
        '**/ErrorBoundary.tsx',
        '**/error-boundary.tsx',
      ],
      thresholds: {
        statements: 60,
        branches: 60,
        functions: 60,
        lines: 60,
      },
    },
  },
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
      '@tests': path.resolve(__dirname, './tests'),
    },
  },
});
