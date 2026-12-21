-- ============================================================================
-- COMPLETE MONOLITHIC SETUP
-- Everything in one file: Payment + Auth + Security
-- ============================================================================
-- Purpose: Single migration to create entire database from scratch
-- Created: 2025-10-06
--
-- This migration includes:
-- - Payment System (PRP-015)
-- - User Authentication (PRP-016)
-- - Security Hardening (Feature 017)
--   - Rate limiting (brute force protection)
--   - OAuth CSRF protection
--   - Row Level Security (RLS)
--   - Audit logging
--   - Webhook retry
-- ============================================================================

-- Clean up any existing test user BEFORE transaction
-- (auth.users changes can't be rolled back, so do this first)
--
-- GUARDED, BECAUSE THIS IS THE FIRST STATEMENT AND IT USED TO ABORT EVERYTHING.
-- `auth.users` is owned by `supabase_auth_admin` on Supabase Cloud, and the
-- `postgres` role the Management API connects as has no DELETE on it. So this
-- line raised `42501: permission denied for schema auth` before the transaction
-- below even opened — the whole file applied nothing, and the error named the
-- schema rather than the statement, which sent the search to the auth.users
-- TRIGGER further down instead of here (#567 org migration).
--
-- The delete is convenience for re-running against a stack that already has a
-- seeded test user. It is not required for a fresh project, so failing to
-- perform it must not stop the schema from being created.
DO $cleanup_test_user$
BEGIN
  DELETE FROM auth.users WHERE email = 'test@example.com';
EXCEPTION
  WHEN insufficient_privilege THEN
    RAISE NOTICE 'skipping test-user cleanup: no DELETE on auth.users (expected on Supabase Cloud)';
END
$cleanup_test_user$;

-- Wrap everything in a transaction - all or nothing
BEGIN;

-- Enable required extensions
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- ============================================================================
-- PART 1: PAYMENT SYSTEM TABLES
-- ============================================================================

-- Payment intents (24hr expiry)
CREATE TABLE IF NOT EXISTS payment_intents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  template_user_id UUID NOT NULL REFERENCES auth.users(id),
  amount INTEGER NOT NULL CHECK (amount >= 100 AND amount <= 99999),
  currency TEXT NOT NULL DEFAULT 'usd' CHECK (currency IN ('usd', 'eur', 'gbp', 'cad', 'aud')),
  type TEXT NOT NULL CHECK (type IN ('one_time', 'recurring')),
  interval TEXT CHECK (interval IN ('month', 'year') OR interval IS NULL),
  description TEXT,
  customer_email TEXT NOT NULL,
  metadata JSONB DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '24 hours')
);

CREATE INDEX IF NOT EXISTS idx_payment_intents_customer_email ON payment_intents(customer_email);
CREATE INDEX IF NOT EXISTS idx_payment_intents_created_at ON payment_intents(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_payment_intents_user_id ON payment_intents(template_user_id);
CREATE INDEX IF NOT EXISTS idx_payment_intents_expires_at ON payment_intents(expires_at);

-- Idempotency key for offline-queue retries (#52). Partial unique index:
-- only enforced when set, so direct-server INSERTs (admin tooling, edge
-- functions) without a key remain valid. Only client-queued INSERTs
-- participate in dedupe.
ALTER TABLE payment_intents
  ADD COLUMN IF NOT EXISTS idempotency_key TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS idx_payment_intents_idempotency_key
  ON payment_intents(idempotency_key)
  WHERE idempotency_key IS NOT NULL;

-- Retry tracking (#43, B1). Each retry creates a new INSERT-only row that
-- references its parent and bumps retry_count. The "Payment intents are
-- immutable" UPDATE policy below ensures retry_count only ever moves
-- forward (set on INSERT, never UPDATEd).
ALTER TABLE payment_intents
  ADD COLUMN IF NOT EXISTS retry_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE payment_intents
  ADD COLUMN IF NOT EXISTS parent_intent_id UUID REFERENCES payment_intents(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_payment_intents_parent
  ON payment_intents(parent_intent_id)
  WHERE parent_intent_id IS NOT NULL;

COMMENT ON TABLE payment_intents IS 'Customer payment intentions before provider redirect (24hr expiry)';

-- Payment results
CREATE TABLE IF NOT EXISTS payment_results (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  intent_id UUID NOT NULL REFERENCES payment_intents(id) ON DELETE CASCADE,
  provider TEXT NOT NULL CHECK (provider IN ('stripe', 'paypal', 'cashapp', 'chime')),
  transaction_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending', 'succeeded', 'failed', 'refunded')),
  charged_amount INTEGER,
  charged_currency TEXT,
  provider_fee INTEGER,
  webhook_verified BOOLEAN NOT NULL DEFAULT FALSE,
  verification_method TEXT CHECK (verification_method IN ('webhook', 'redirect') OR verification_method IS NULL),
  error_code TEXT,
  error_message TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_payment_results_intent_id ON payment_results(intent_id);
CREATE INDEX IF NOT EXISTS idx_payment_results_transaction_id ON payment_results(transaction_id);
CREATE INDEX IF NOT EXISTS idx_payment_results_status ON payment_results(status);
CREATE INDEX IF NOT EXISTS idx_payment_results_created_at ON payment_results(created_at DESC);

-- #239: defense-in-depth against double-counting a single payment. Each
-- payment_intent may yield AT MOST ONE 'succeeded' result. Previously the
-- PayPal redirect-capture and the out-of-band webhook each wrote their own
-- 'succeeded' row (keyed on different transaction_ids — order id vs capture id),
-- inflating admin revenue. The paypal-webhook handler now reconciles onto the
-- existing row, but this partial unique index makes a regression impossible: a
-- second 'succeeded' INSERT for the same intent hits 23505 instead of silently
-- duplicating. Partial (WHERE status='succeeded') so pending/failed rows and
-- retries via a NEW intent are unaffected.
CREATE UNIQUE INDEX IF NOT EXISTS idx_payment_results_one_succeeded_per_intent
  ON payment_results(intent_id)
  WHERE status = 'succeeded';

COMMENT ON TABLE payment_results IS 'Outcome of payment attempts with webhook verification';

-- The Stripe Checkout sessions create-stripe-checkout has opened, by intent (#1345). Before it
-- opens a new one it asks Stripe about every session recorded for the purchase's retry chain:
-- an open one is expired, a complete one means the buyer has paid and the new one is refused.
-- Without this record two sessions created while a purchase was unpaid could both be paid, a
-- second charge the webhooks can detect (#1342) but nothing could prevent: Stripe offers no
-- way to find a purchase's open sessions by our intent id.
--
-- A table of its own rather than a 'pending' payment_results row keyed by the session id: that
-- table's readers (the return page, the admin stats, the webhooks' reconciliation) take its rows
-- as payment outcomes. Written and read only by the service role; no client policy.
CREATE TABLE IF NOT EXISTS stripe_checkout_sessions (
  session_id TEXT PRIMARY KEY,
  intent_id UUID NOT NULL REFERENCES payment_intents(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_stripe_checkout_sessions_intent_id
  ON stripe_checkout_sessions(intent_id);
ALTER TABLE stripe_checkout_sessions ENABLE ROW LEVEL SECURITY;
COMMENT ON TABLE stripe_checkout_sessions IS 'Stripe Checkout sessions opened per intent, so a new one can expire the chain''s earlier open sessions (#1345). Service role only.';

-- Subscriptions
CREATE TABLE IF NOT EXISTS subscriptions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  template_user_id UUID NOT NULL REFERENCES auth.users(id),
  provider TEXT NOT NULL CHECK (provider IN ('stripe', 'paypal')),
  provider_subscription_id TEXT NOT NULL UNIQUE,
  customer_email TEXT NOT NULL,
  plan_amount INTEGER NOT NULL CHECK (plan_amount >= 100),
  plan_interval TEXT NOT NULL CHECK (plan_interval IN ('month', 'year')),
  -- #242: 'canceling' = user canceled-at-period-end but the sub is STILL LIVE at
  -- the provider through the paid period. It counts as live (see the one-live
  -- partial index below) so a second subscription can't be started during the
  -- window; the terminal provider event flips it to 'canceled' at period end.
  status TEXT NOT NULL CHECK (status IN ('active', 'past_due', 'grace_period', 'canceling', 'canceled', 'expired')),
  current_period_start TEXT,
  current_period_end TEXT,
  next_billing_date TEXT,
  failed_payment_count INTEGER NOT NULL DEFAULT 0,
  retry_schedule JSONB DEFAULT '{"day_1": false, "day_3": false, "day_7": false}'::jsonb,
  grace_period_expires TEXT,
  canceled_at TIMESTAMPTZ,
  cancellation_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_subscriptions_customer_email ON subscriptions(customer_email);
CREATE INDEX IF NOT EXISTS idx_subscriptions_status ON subscriptions(status);
CREATE INDEX IF NOT EXISTS idx_subscriptions_next_billing_date ON subscriptions(next_billing_date) WHERE status = 'active';
CREATE UNIQUE INDEX IF NOT EXISTS idx_subscriptions_provider_id ON subscriptions(provider, provider_subscription_id);

-- #242: idempotently extend the status CHECK to include 'canceling' on EXISTING
-- DBs (the CREATE TABLE IF NOT EXISTS above only applies the inline CHECK on a
-- fresh table). Mirrors the auth_audit_logs event_type extension pattern.
ALTER TABLE subscriptions DROP CONSTRAINT IF EXISTS subscriptions_status_check;
ALTER TABLE subscriptions ADD CONSTRAINT subscriptions_status_check
  CHECK (status IN ('active', 'past_due', 'grace_period', 'canceling', 'canceled', 'expired'));

-- Duplicate-subscription guard (#5): a user may hold at most ONE live
-- subscription at a time. Server-side root-cause enforcement — the webhook
-- upsert that would create a second live row hits this and is rejected (23505),
-- which the handlers catch and acknowledge gracefully. No trigger / SECURITY
-- DEFINER needed.
--
-- #242: 'canceling' is included in the live set. A cancel-at-period-end sub
-- (still active at the provider through the paid period) must keep occupying
-- the one-live slot, so a user can't start a SECOND subscription while the
-- first is still billing at the provider. Previously cancel wrote 'canceled'
-- immediately, dropping the row out of this index and letting a second sub slip
-- in. DROP + CREATE so the predicate change applies to existing DBs too.
DROP INDEX IF EXISTS idx_subscriptions_one_live_per_user;
CREATE UNIQUE INDEX IF NOT EXISTS idx_subscriptions_one_live_per_user
  ON subscriptions(template_user_id)
  WHERE status IN ('active', 'grace_period', 'past_due', 'canceling');

COMMENT ON TABLE subscriptions IS 'Recurring payment subscriptions';

-- Payment provider config
CREATE TABLE IF NOT EXISTS payment_provider_config (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  provider TEXT NOT NULL CHECK (provider IN ('stripe', 'paypal', 'cashapp', 'chime')),
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  config_status TEXT NOT NULL DEFAULT 'not_configured' CHECK (config_status IN ('not_configured', 'configured', 'invalid')),
  priority INTEGER NOT NULL DEFAULT 0,
  features JSONB DEFAULT '{"one_time": false, "recurring": false, "requires_consent": false}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(provider)
);

CREATE INDEX IF NOT EXISTS idx_provider_config_enabled ON payment_provider_config(enabled, priority DESC);

COMMENT ON TABLE payment_provider_config IS 'Payment provider settings and failover';

-- Edge-function idempotency keys (#106). Lets outbound payment functions
-- dedupe retried operations (offline-queue replay, double-click, network
-- retry) by returning the previously-stored result instead of re-calling the
-- provider. Written/read only by service-role (the Edge Functions); not
-- client-facing. See supabase/functions/_shared/idempotency.ts.
CREATE TABLE IF NOT EXISTS edge_idempotency_keys (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  idempotency_key TEXT NOT NULL,
  function_name TEXT NOT NULL,
  result JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (idempotency_key, function_name)
);

CREATE INDEX IF NOT EXISTS idx_edge_idempotency_lookup
  ON edge_idempotency_keys(idempotency_key, function_name);

-- Fingerprint of the request that first used a key (#558). Without it, a client
-- that reuses one key across two different SKUs gets the FIRST order replayed
-- back silently — a wrong-product order with nothing to surface it. create-order
-- compares this and returns 409 on a mismatch, which is the rule Stripe applies:
-- a key is a promise about one request.
--
-- Nullable on purpose. Rows written before this column existed have no
-- fingerprint, and the safe reading of NULL is "cannot prove it was different",
-- so those replay rather than 409.
ALTER TABLE edge_idempotency_keys
  ADD COLUMN IF NOT EXISTS request_fingerprint TEXT;

COMMENT ON TABLE edge_idempotency_keys IS 'Idempotency cache for outbound payment Edge Functions (#106)';

-- "not client-facing" IS NOW ACTUALLY ENFORCED (#1039). The comment above has
-- said that since #106, and nothing made it true. On Supabase, saying NOTHING
-- about a table in `public` is not neutral: `pg_default_acl` has already granted
-- anon and authenticated arwdDxtm on it, and PostgREST exposes the whole schema.
-- This was the ONLY one of 19 public tables with no RLS, so that default grant
-- had nothing behind it. An anonymous caller holding just the publishable key
-- could read, overwrite and delete the payment idempotency cache -- defeating
-- the #558 replay guard that `request_fingerprint` exists to provide. Confirmed
-- live over the REST API before this landed: HTTP 200 and three full rows.
--
-- Both lines are needed and they do different jobs: RLS with no policy denies
-- every ordinary role, and the REVOKE removes the privilege that RLS is not
-- responsible for. service_role has rolbypassrls (verified), so the Edge
-- Functions that own this table are unaffected.
ALTER TABLE edge_idempotency_keys ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON edge_idempotency_keys FROM anon, authenticated;

-- Webhook events (with retry fields from Feature 017)
CREATE TABLE IF NOT EXISTS webhook_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  provider TEXT NOT NULL CHECK (provider IN ('stripe', 'paypal')),
  provider_event_id TEXT NOT NULL,
  event_type TEXT NOT NULL,
  event_data JSONB NOT NULL,
  signature TEXT NOT NULL,
  signature_verified BOOLEAN NOT NULL DEFAULT FALSE,
  livemode BOOLEAN,
  processed BOOLEAN NOT NULL DEFAULT FALSE,
  processing_attempts INTEGER NOT NULL DEFAULT 0,
  processing_error TEXT,
  related_payment_id UUID REFERENCES payment_results(id),
  related_subscription_id UUID REFERENCES subscriptions(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  processed_at TIMESTAMPTZ,
  -- Feature 017: Webhook retry fields
  next_retry_at TIMESTAMPTZ,
  retry_count INTEGER NOT NULL DEFAULT 0,
  permanently_failed BOOLEAN NOT NULL DEFAULT FALSE,
  last_retry_at TIMESTAMPTZ
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_webhook_events_provider_event_id ON webhook_events(provider, provider_event_id);
CREATE INDEX IF NOT EXISTS idx_webhook_events_processed ON webhook_events(processed, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_webhook_events_event_type ON webhook_events(event_type);
CREATE INDEX IF NOT EXISTS idx_webhook_events_retry ON webhook_events(next_retry_at, permanently_failed) WHERE processed = FALSE AND permanently_failed = FALSE;
CREATE INDEX IF NOT EXISTS idx_webhook_events_failed ON webhook_events(permanently_failed, created_at DESC) WHERE permanently_failed = TRUE;

-- One URL serves BOTH Stripe modes: the live endpoint and the test endpoint post to the
-- same Edge Function, so without this column real money and sandbox traffic are
-- indistinguishable in this table. 74 test-mode rows sit here for exactly that reason (#1180).
-- Nullable on purpose: rows written before this column existed have an unknown mode, and
-- defaulting them either way would assert something untrue about them.
ALTER TABLE webhook_events ADD COLUMN IF NOT EXISTS livemode BOOLEAN;

COMMENT ON TABLE webhook_events IS 'Webhook notifications with idempotency and retry';
COMMENT ON COLUMN webhook_events.livemode IS
  'Stripe event.livemode. NULL for rows predating the column. Sandbox events are recorded here but never processed.';

-- ----------------------------------------------------------------------------
-- COMMERCE CATALOG (Feature 050, Phase 1 — #557)
-- ----------------------------------------------------------------------------
--
-- The premise of this feature in one line: THE BUYER'S DEVICE STOPS BEING ABLE
-- TO NAME A PRICE. `products` is the only authority on what something costs;
-- create-order (#558) resolves from it and DISCARDS any amount in the request.
-- FR-002 says "discarded, not validated" deliberately — a validator that rejects
-- a mismatched amount leaks the real price and turns a silent server-authoritative
-- design into an oracle.

-- Raise the payment ceiling to $3,500 (T002).
--
-- THE CEILING IS A BLAST-RADIUS CONTROL, NOT A BUSINESS RULE, so it is set to the
-- most expensive thing actually sold (svc-site, $3,500) rather than to a round
-- number with room to spare. The PRD proposed $25,000; at that height a bug or a
-- compromised client could mint a charge seven times larger than anything real,
-- and nothing downstream would question it.
--
-- scripts/__tests__/payment-ceiling.test.js asserts this stays >= the priciest
-- active product, so adding a dearer SKU fails loudly instead of silently
-- creating one that cannot be sold.
--
-- THE INLINE CHECK AT payment_intents.amount IS NOT ENOUGH ON ITS OWN. That
-- constraint lives inside `CREATE TABLE IF NOT EXISTS`, so on an already
-- provisioned database (i.e. production) re-running this file does NOT change it
-- — editing the line above is a no-op there. The DROP + ADD below is what
-- actually moves it, the same idiom used at subscriptions_status_check and
-- auth_audit_logs_event_type_check for exactly this reason.
--
-- Two of the three business packages ($1,200 Landing Page, $3,500 Business Site)
-- sat above the old $999.99 ceiling, so the catalog advertised prices the system
-- could not charge.
ALTER TABLE payment_intents DROP CONSTRAINT IF EXISTS payment_intents_amount_check;
ALTER TABLE payment_intents ADD CONSTRAINT payment_intents_amount_check
  CHECK (amount >= 100 AND amount <= 350000);  -- $1.00 .. $3,500.00

-- #1307 stage 2: the time of the newest PROVIDER event applied to this row (Stripe event.created,
-- PayPal create_time). The webhooks refuse a subscription snapshot older than it, so a replayed
-- or out-of-order event cannot roll the row back. NULL means no event has stamped it yet.
-- Readable by the owner through the table-level SELECT grant; writable only by service_role,
-- because authenticated's UPDATE grant names three columns and not this one.
ALTER TABLE subscriptions ADD COLUMN IF NOT EXISTS last_provider_event_at TIMESTAMPTZ;

-- subscriptions.plan_amount had a floor and NO ceiling at all, so the $999.99
-- limit never applied to subscriptions in the first place (T003).
ALTER TABLE subscriptions DROP CONSTRAINT IF EXISTS subscriptions_plan_amount_check;
ALTER TABLE subscriptions ADD CONSTRAINT subscriptions_plan_amount_check
  CHECK (plan_amount >= 100 AND plan_amount <= 350000);

-- Guest checkout: a buyer must be able to hold an intent without an account.
-- An anonymous Supabase session still yields a real auth.uid(), so every existing
-- RLS policy keeps working unmodified; this only stops requiring one.
ALTER TABLE payment_intents ALTER COLUMN template_user_id DROP NOT NULL;

-- Catalog. Seeded here, edited only by service_role or the admin panel.
CREATE TABLE IF NOT EXISTS products (
  id                TEXT PRIMARY KEY,                        -- 'svc-landing'
  lane              TEXT NOT NULL CHECK (lane IN ('service','product')),
  name              TEXT NOT NULL,
  tagline           TEXT,
  description       TEXT,
  -- Cents. For amount_mode='variable' this is the SUGGESTED default.
  amount            INTEGER NOT NULL CHECK (amount >= 0),
  amount_mode       TEXT NOT NULL DEFAULT 'fixed'
                      CHECK (amount_mode IN ('fixed','variable')),
  min_amount        INTEGER,
  max_amount        INTEGER,
  currency          TEXT NOT NULL DEFAULT 'usd'
                      CHECK (currency IN ('usd','eur','gbp','cad','aud')),
  type              TEXT NOT NULL CHECK (type IN ('one_time','recurring')),
  interval          TEXT CHECK (interval IN ('month','year') OR interval IS NULL),
  stripe_price_id   TEXT,
  paypal_plan_id    TEXT,
  features          JSONB NOT NULL DEFAULT '[]'::jsonb,
  metadata          JSONB NOT NULL DEFAULT '{}'::jsonb,
  sort_order        INTEGER NOT NULL DEFAULT 0,
  active            BOOLEAN NOT NULL DEFAULT true,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Named, and added via DROP/ADD rather than inline, for the same reason as the
-- amount ceiling above: an inline constraint never reaches an existing database.
--
-- A variable SKU without bounds is an unbounded charge.
ALTER TABLE products DROP CONSTRAINT IF EXISTS products_variable_bounds_check;
ALTER TABLE products ADD CONSTRAINT products_variable_bounds_check
  CHECK (amount_mode = 'fixed'
         OR (min_amount IS NOT NULL AND max_amount IS NOT NULL
             AND min_amount <= max_amount));

-- A recurring SKU with no provider price is an unresolvable subscription.
--
-- DELIBERATE DEVIATION FROM PRD §6, which omits the `NOT active` clause. Without
-- it the three recurring SKUs cannot be seeded at all — we have no real Stripe
-- price ids yet, and the constraint would reject the INSERT outright. Seeding
-- obvious placeholder ids instead would satisfy the check while leaving a SKU
-- that looks sellable and is not, which is worse.
-- This version encodes the rule that actually matters: an ACTIVE recurring SKU
-- must have somewhere to bill. Inactive rows are catalog entries awaiting
-- configuration, and cannot be activated until they have one.
ALTER TABLE products DROP CONSTRAINT IF EXISTS products_recurring_provider_check;
ALTER TABLE products ADD CONSTRAINT products_recurring_provider_check
  CHECK (type = 'one_time'
         OR NOT active
         OR stripe_price_id IS NOT NULL
         OR paypal_plan_id IS NOT NULL);

CREATE INDEX IF NOT EXISTS idx_products_lane_sort ON products(lane, sort_order) WHERE active;

COMMENT ON TABLE products IS 'Commerce catalog — the ONLY authority on price. Client-supplied amounts are discarded, never validated (FR-002, #557).';

-- Orders. One item per order; a Care Plan attached at checkout is a second order.
CREATE TABLE IF NOT EXISTS orders (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  intent_id         UUID REFERENCES payment_intents(id),
  subscription_id   UUID REFERENCES subscriptions(id),
  product_id        TEXT NOT NULL REFERENCES products(id),
  buyer_user_id     UUID REFERENCES auth.users(id),   -- nullable: guest checkout
  buyer_email       TEXT NOT NULL,
  quantity          INTEGER NOT NULL DEFAULT 1 CHECK (quantity > 0),
  amount_charged    INTEGER NOT NULL,                 -- cents, resolved server-side
  promo_code        TEXT,
  discount_amount   INTEGER NOT NULL DEFAULT 0,
  status            TEXT NOT NULL DEFAULT 'pending'
                      CHECK (status IN ('pending','paid','fulfilling','delivered','refunded','canceled')),
  fulfillment_notes TEXT,
  -- Includes `phone`. Not politeness: the catalog promises every build ships with
  -- click-to-call and a form wired to the buyer's phone, and the product cannot
  -- deliver what it sells without asking for the number (FR-013). In Phase 1
  -- deliberately, so the very first sale carries it.
  intake_data       JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- An order must point at something that can actually be charged.
ALTER TABLE orders DROP CONSTRAINT IF EXISTS orders_payable_check;
ALTER TABLE orders ADD CONSTRAINT orders_payable_check
  CHECK (intent_id IS NOT NULL OR subscription_id IS NOT NULL);

CREATE INDEX IF NOT EXISTS idx_orders_buyer_user_id ON orders(buyer_user_id);
CREATE INDEX IF NOT EXISTS idx_orders_buyer_email ON orders(buyer_email);
CREATE INDEX IF NOT EXISTS idx_orders_status_created ON orders(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_orders_product_id ON orders(product_id);
CREATE INDEX IF NOT EXISTS idx_orders_intent_id ON orders(intent_id);

COMMENT ON TABLE orders IS 'One order per purchase. status is advanced by the webhook and the admin panel only — never by the buyer (FR-011).';

-- Catalog seed (T006). Ten SKUs, ids matching the storefront exactly so a card on
-- /pricing and a row here are the same thing. Idempotent: ON CONFLICT re-asserts
-- price and copy, so this file remains the source of truth for both.
--
-- The three RECURRING rows are seeded INACTIVE. They have no Stripe price id or
-- PayPal plan id yet, and products_recurring_provider_check will not let them be
-- activated until they do. That is the intended safety property, not an oversight
-- — a subscription SKU that is visible but unbillable is how you take money you
-- cannot fulfil.
--
-- prd-forge is $0 and can never produce a payment_intent (that table's floor is
-- 100 cents). It is display-only by design: its call to action is "Clone the
-- repo", pointing at GitHub, not at checkout.
INSERT INTO products (id, lane, name, tagline, amount, amount_mode, min_amount, max_amount,
                      type, interval, features, metadata, sort_order, active)
VALUES
  ('svc-discovery', 'service', 'Discovery', 'Prove it works before you commit.',
   25000, 'fixed', NULL, NULL, 'one_time', NULL,
   '["Deployed staging page on a real URL","Working contact form","Mobile + Lighthouse pass","Credited in full toward any build within 30 days"]'::jsonb,
   '{"credits_toward":["svc-landing","svc-site"],"credit_window_days":30}'::jsonb, 10, true),

  ('svc-landing', 'service', 'Landing Page', 'One page. Live on your domain. Leads in your inbox.',
   120000, 'fixed', NULL, NULL, 'one_time', NULL,
   '["Single page, your domain, SSL","Form wired to your inbox and phone","Click-to-call + LocalBusiness schema","Lighthouse >= 90, OG tags, favicon","2 revision rounds"]'::jsonb,
   '{"deposit_pct":50}'::jsonb, 20, true),

  ('svc-site', 'service', 'Business Site', 'The full presence, built to rank locally.',
   350000, 'fixed', NULL, NULL, 'one_time', NULL,
   '["5-7 pages incl. service pages","Project gallery","Local SEO + structured data","Blog scaffold + analytics","3 revision rounds"]'::jsonb,
   '{"deposit_pct":50}'::jsonb, 30, true),

  ('svc-care', 'service', 'Care Plan', 'Someone answers when it breaks.',
   9900, 'fixed', NULL, NULL, 'recurring', 'month',
   -- NAMING THE TWO ACCOUNTS IS THE WHOLE POINT (#1158). The site's front end runs on
   -- GitHub Pages, which is free and the buyer's; its backend runs on the buyer's OWN
   -- Supabase account, which has a free tier and which we offer to set up with them.
   -- Neither is ours to switch off -- which is what makes the terms' promise, that
   -- cancelling takes nothing down, true rather than a hope. The old string, "Hosting,
   -- SSL, daily backups", read as a service that ends with the subscription and
   -- contradicted both /terms and spec.md.
   '["Hosting, SSL and daily backups — on your own GitHub and Supabase accounts","Dependency + security updates","Uptime monitoring","30 min of edits per month"]'::jsonb,
   '{"attach_at_checkout":true}'::jsonb, 40, false),

  ('svc-care-pro', 'service', 'Care Plan Pro', 'Care Plan, plus someone who keeps it current.',
   24900, 'fixed', NULL, NULL, 'recurring', 'month',
   '["Everything in Care Plan","Content updates","Monthly performance report","2 hrs of edits, priority turnaround"]'::jsonb,
   '{"attach_at_checkout":true}'::jsonb, 50, false),

  ('prd-forge', 'product', 'Forge', 'The starter. Take it, ship it, keep it.',
   0, 'fixed', NULL, NULL, 'one_time', NULL,
   '["Next.js 15 + React 19 + TypeScript","2,400+ tests, PWA, 35 themes","Auth, payments, encrypted messaging","AGPL-3.0 licensed, community support"]'::jsonb,
   '{"purchasable":false,"external_url":"https://github.com/TortoiseWolfe/ScriptHammer"}'::jsonb, 10, true),

  ('prd-anvil', 'product', 'Anvil', 'A vertical, productized.',
   14900, 'fixed', NULL, NULL, 'one_time', NULL,
   '["One industry template (Roofer, HVAC, Plumber, Landscaper)","Copy, layout, and schema tuned for the trade","Lifetime updates to that pack"]'::jsonb,
   '{}'::jsonb, 20, false),  -- #1201: inactive until it delivers something. The licence
                             -- bullet is gone for good: the AGPL-3.0 licence already grants it, free.

  ('prd-foundry', 'product', 'Foundry', 'Every pack, and the ones not built yet.',
   4900, 'fixed', NULL, NULL, 'recurring', 'month',
   '["All vertical packs","New packs as they ship","Private channel","Priority issue triage"]'::jsonb,
   '{}'::jsonb, 30, false),

  ('prd-office-hours', 'product', 'Office Hours', 'Bring a goal. Leave with something running.',
   3900, 'fixed', NULL, NULL, 'one_time', NULL,
   '["One focused 40-minute working session","Bring a goal, leave with something running","Screen-share, real code, your questions","Recording is yours to keep"]'::jsonb,
   '{}'::jsonb, 35, true),

  ('prd-field-study', 'product', 'Field Study', 'Your first client site, built with you, on stream.',
   250000, 'fixed', NULL, NULL, 'one_time', NULL,
   '["Two weeks, done-with-you","Real client, real deployment","Recorded and yours to keep","Pricing and scoping coaching included"]'::jsonb,
   '{}'::jsonb, 40, true),

  -- The ONLY variable-amount SKU. Bounds are the ones the tip-jar screen states
  -- to the visitor: "$1 to $500. Whole dollars."
  ('tip-jar', 'product', 'Tip Jar', 'The template is free and stays free. This is only if you want to.',
   1500, 'variable', 100, 50000, 'one_time', NULL,
   '["Suggested $5 / $15 / $50","Nothing is gated","Any amount, once"]'::jsonb,
   '{"presets":[500,1500,5000],"whole_dollars_only":true}'::jsonb, 50, true),

  -- /payment-demo's two one-time buttons ($20.00 Stripe, $15.00 PayPal), #559 T025.
  --
  -- They exist so a fork can drive a real Stripe and a real PayPal leg end to end, and
  -- until now they did it by naming their own amount in the browser: PaymentButton took
  -- `amount={2000}` and the client INSERTed an intent for it. Once the client INSERT
  -- grant goes (T027) every intent must price from this table like any other purchase,
  -- so the demo needs a row.
  --
  -- Variable because one SKU serves two different amounts, and capped at $50 so a
  -- misconfigured fork's blast radius is a rounding error. This is STRICTLY NARROWER
  -- than what it replaces: today the browser can name any amount at all.
  --
  -- It does not appear in the storefront. /pricing renders hardcoded BUSINESS and
  -- DEVELOPERS arrays rather than querying products, so adding a row here lists it
  -- nowhere; it is reachable only by naming the id, which is what /payment-demo does.
  ('demo-checkout', 'product', 'Demo Payment',
   'A real charge against the template''s payment demo.',
   2000, 'variable', 100, 5000, 'one_time', NULL,
   '["Exercises the full Stripe and PayPal legs","Any amount from $1 to $50"]'::jsonb,
   '{"demo":true}'::jsonb, 90, true)
ON CONFLICT (id) DO UPDATE SET
  lane = EXCLUDED.lane, name = EXCLUDED.name, tagline = EXCLUDED.tagline,
  amount = EXCLUDED.amount, amount_mode = EXCLUDED.amount_mode,
  min_amount = EXCLUDED.min_amount, max_amount = EXCLUDED.max_amount,
  type = EXCLUDED.type, interval = EXCLUDED.interval,
  features = EXCLUDED.features, metadata = EXCLUDED.metadata,
  sort_order = EXCLUDED.sort_order, updated_at = NOW();

-- ============================================================================
-- ACCOUNT ERASURE KEEPS PAYMENT RECORDS
-- ============================================================================
-- #1309: erasing an account must not be blocked by the buyer's payment records.
--
-- payment_intents.template_user_id, subscriptions.template_user_id and orders.buyer_user_id
-- were created as plain REFERENCES auth.users(id), which is NO ACTION. Every checkout writes
-- a payment_intents row and an orders row, so for any buyer auth.admin.deleteUser (the
-- delete-account Edge Function) failed with a foreign-key violation and the account survived.
--
-- RETENTION DECISION: anonymise, not delete. The rows are the accounting trail (amounts,
-- provider ids, the buyer's email as typed at checkout), so ON DELETE SET NULL keeps them and
-- only cuts the pointer to the erased account. CASCADE would have deleted payment history, and
-- through orders.intent_id and payment_results a refund's audit trail with it.
--
-- Written as DROP/ADD rather than inline: CREATE TABLE IF NOT EXISTS never runs on a database
-- that already has the table, so an inline ON DELETE would reach fresh databases only. The
-- constraint names are Postgres's defaults (<table>_<column>_fkey), so the DROP finds them
-- on existing databases and the ADD gives fresh ones the same names. Idempotent.
--
-- RLS is unaffected: every policy keyed on these columns is `auth.uid() = <column>`, and
-- NULL never equals a uid, so an anonymised row is readable by nobody but service_role.
-- subscriptions.template_user_id was NOT NULL (payment_intents already dropped it for guest
-- checkout, above); SET NULL on a NOT NULL column would turn the FK error into a not-null one.
ALTER TABLE subscriptions ALTER COLUMN template_user_id DROP NOT NULL;

ALTER TABLE payment_intents DROP CONSTRAINT IF EXISTS payment_intents_template_user_id_fkey;
ALTER TABLE payment_intents
  ADD CONSTRAINT payment_intents_template_user_id_fkey
  FOREIGN KEY (template_user_id) REFERENCES auth.users(id) ON DELETE SET NULL;

ALTER TABLE subscriptions DROP CONSTRAINT IF EXISTS subscriptions_template_user_id_fkey;
ALTER TABLE subscriptions
  ADD CONSTRAINT subscriptions_template_user_id_fkey
  FOREIGN KEY (template_user_id) REFERENCES auth.users(id) ON DELETE SET NULL;

ALTER TABLE orders DROP CONSTRAINT IF EXISTS orders_buyer_user_id_fkey;
ALTER TABLE orders
  ADD CONSTRAINT orders_buyer_user_id_fkey
  FOREIGN KEY (buyer_user_id) REFERENCES auth.users(id) ON DELETE SET NULL;

-- ============================================================================
-- PART 2: AUTHENTICATION TABLES
-- ============================================================================

-- User profiles
CREATE TABLE IF NOT EXISTS user_profiles (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  username TEXT UNIQUE CHECK (length(username) >= 3 AND length(username) <= 30),
  display_name TEXT CHECK (length(display_name) <= 100),
  avatar_url TEXT,
  bio TEXT CHECK (length(bio) <= 500),
  welcome_message_sent BOOLEAN NOT NULL DEFAULT FALSE,
  is_admin BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_user_profiles_username ON user_profiles(username);
CREATE INDEX IF NOT EXISTS idx_user_profiles_updated_at ON user_profiles(updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_user_profiles_welcome_pending ON user_profiles(id) WHERE welcome_message_sent = FALSE;

COMMENT ON TABLE user_profiles IS 'User profile information 1:1 with auth.users';

-- Auth audit logs (90-day retention)
CREATE TABLE IF NOT EXISTS auth_audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE,
  event_type TEXT NOT NULL CHECK (event_type IN (
    'sign_up',
    'sign_in', 'sign_in_success', 'sign_in_failed',
    'sign_out',
    'password_change', 'password_reset_request', 'password_reset_complete',
    'email_verification', 'email_verification_sent', 'email_verification_complete',
    'token_refresh',
    'account_delete',
    'oauth_link', 'oauth_unlink',
    'payment_retry'
  )),
  event_data JSONB,
  ip_address INET,
  user_agent TEXT CHECK (length(user_agent) <= 500),
  success BOOLEAN NOT NULL DEFAULT TRUE,
  error_message TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_auth_audit_logs_user_id ON auth_audit_logs(user_id);
CREATE INDEX IF NOT EXISTS idx_auth_audit_logs_event_type ON auth_audit_logs(event_type);
CREATE INDEX IF NOT EXISTS idx_auth_audit_logs_created_at ON auth_audit_logs(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_auth_audit_logs_ip_address ON auth_audit_logs(ip_address);
CREATE INDEX IF NOT EXISTS idx_audit_logs_user_event ON auth_audit_logs(user_id, event_type, created_at DESC);
-- Serves log_auth_event()'s hourly ceiling on rows with no session (#1284): partial, so it
-- holds only those rows and the check reads at most the ceiling's worth of them.
CREATE INDEX IF NOT EXISTS idx_auth_audit_logs_anonymous_recent
  ON auth_audit_logs(created_at) WHERE user_id IS NULL;

-- What that ceiling turned away, counted per hour (#1284). The ceiling bounds the disk, but on
-- its own it would also hide a flood: past 30 an hour a real failed sign-in is not stored, and
-- nothing would say so. One row per clock hour carries at least how many were turned away
-- (never exact: counting must not make callers wait, see log_auth_event), so the dashboard
-- can show the flood the audit rows no longer can. A separate table rather than a
-- row in auth_audit_logs, because that table is append-only and this one is a counter.
-- At most 24 rows a day; pruned with the audit log at 90 days.
CREATE TABLE IF NOT EXISTS auth_audit_overflow (
  hour    TIMESTAMPTZ PRIMARY KEY,
  dropped INTEGER NOT NULL CHECK (dropped > 0)
);
ALTER TABLE auth_audit_overflow ENABLE ROW LEVEL SECURITY;
COMMENT ON TABLE auth_audit_overflow IS 'Anonymous auth events past log_auth_event''s hourly ceiling, counted per hour instead of stored (#1284). Written only by log_auth_event; read by admin_auth_stats.';

-- The "(90-day retention)" half of this comment was untrue for ten months: the
-- function existed, nothing called it (#585). It now names its own enforcer, so
-- the claim is checkable rather than asserted.
COMMENT ON TABLE auth_audit_logs IS 'Security audit trail for all auth events. 90-day retention, enforced by cleanup_old_audit_logs() via .github/workflows/data-retention.yml (#585).';

-- Idempotent extension of auth_audit_logs.event_type CHECK to include
-- 'payment_retry' (#43, B1). The CREATE TABLE above picks up the new
-- value on a fresh DB; this DROP + ADD applies it to existing DBs.
ALTER TABLE auth_audit_logs DROP CONSTRAINT IF EXISTS auth_audit_logs_event_type_check;
ALTER TABLE auth_audit_logs ADD CONSTRAINT auth_audit_logs_event_type_check
  CHECK (event_type IN (
    'sign_up',
    'sign_in', 'sign_in_success', 'sign_in_failed',
    'sign_out',
    'password_change', 'password_reset_request', 'password_reset_complete',
    'email_verification', 'email_verification_sent', 'email_verification_complete',
    'token_refresh',
    'account_delete',
    'oauth_link', 'oauth_unlink',
    'payment_retry'
  ));

-- ============================================================================
-- PART 3: SECURITY TABLES (Feature 017)
-- ============================================================================

-- Rate limiting (brute force protection)
CREATE TABLE IF NOT EXISTS rate_limit_attempts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  identifier TEXT NOT NULL,  -- Email or IP
  attempt_type TEXT NOT NULL CHECK (attempt_type IN ('sign_in', 'sign_up', 'password_reset')),
  ip_address INET,
  user_agent TEXT,
  window_start TIMESTAMPTZ NOT NULL DEFAULT now(),
  attempt_count INTEGER NOT NULL DEFAULT 1,
  locked_until TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- #784: the contact form is an ANONYMOUS endpoint that sends mail, so it needs the
-- same ceiling the auth forms had (they stopped using it in #1245). It reused the
-- limiter those forms used, `check_rate_limit` / `record_failed_attempt`, and since
-- #1245 stage A3 calls the atomic `consume_rate_limit` over the same table instead —
-- one implementation to get right either way —
-- but the CHECK above predates that caller and rejected 'contact_form' with a 23514,
-- which surfaced only because the live probe was run rather than assumed.
--
-- Widening a CHECK permits strictly more values and rewrites no rows. Written as
-- DROP-then-ADD so re-running this file is idempotent, matching the rest of it.
ALTER TABLE rate_limit_attempts
  DROP CONSTRAINT IF EXISTS rate_limit_attempts_attempt_type_check;
ALTER TABLE rate_limit_attempts
  ADD CONSTRAINT rate_limit_attempts_attempt_type_check
  CHECK (attempt_type IN ('sign_in', 'sign_up', 'password_reset', 'contact_form'));

CREATE INDEX IF NOT EXISTS idx_rate_limit_identifier ON rate_limit_attempts(identifier, attempt_type);
CREATE INDEX IF NOT EXISTS idx_rate_limit_window ON rate_limit_attempts(window_start);
CREATE INDEX IF NOT EXISTS idx_rate_limit_locked ON rate_limit_attempts(locked_until) WHERE locked_until IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_rate_limit_unique ON rate_limit_attempts(identifier, attempt_type);

COMMENT ON TABLE rate_limit_attempts IS 'Per-identifier limits for the anonymous Edge Functions (contact form, booking lead). Written only by the service role since #1245; sign-in brute force is Supabase Auth''s job.';

-- Enable RLS on rate_limit_attempts (system-managed, service role only)
ALTER TABLE rate_limit_attempts ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Service role only access" ON rate_limit_attempts;
CREATE POLICY "Service role only access" ON rate_limit_attempts
  FOR ALL
  USING (false);

COMMENT ON POLICY "Service role only access" ON rate_limit_attempts IS
  'Rate limiting data is system-managed. Only service role can access.';

-- NOTE: the custom `oauth_states` CSRF table + `src/lib/auth/oauth-state.ts`
-- were removed (#183). They had zero production callers — the real OAuth CSRF
-- defense is Supabase's built-in PKCE `state` (see OAuthButtons.tsx /
-- auth/callback). The table also carried fully-public INSERT/SELECT/UPDATE RLS,
-- so it was unused attack surface. Dropped from prod via the Management API.

-- ============================================================================
-- PART 4: FUNCTIONS
-- ============================================================================

-- Update timestamp function
CREATE OR REPLACE FUNCTION update_updated_at_column()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    NEW.updated_at = NOW();
    RETURN NEW;
END;
$$;

-- Auto-create user profile on signup
CREATE OR REPLACE FUNCTION create_user_profile()
RETURNS TRIGGER
SECURITY DEFINER
SET search_path = public
LANGUAGE plpgsql
AS $$
BEGIN
  INSERT INTO public.user_profiles (id, created_at, updated_at)
  VALUES (NEW.id, NOW(), NOW())
  ON CONFLICT (id) DO NOTHING;

  -- #49: write the 'sign_up' audit event here, in the AFTER INSERT ON auth.users
  -- trigger, so EVERY signup path is captured — email/password form, OAuth
  -- redirect, AND admin-API auth.admin.createUser(). The application-level
  -- logAuthEvent() in SignUpForm only fired on the form path, so OAuth/admin
  -- signups were silently missing and admin_auth_stats().signups_this_month
  -- under-reported. The trigger is now the single source of truth for SUCCESSFUL
  -- signups; the form keeps logging only the FAILED-attempt row (no auth.users
  -- INSERT happens on failure, so the trigger can't cover that case).
  -- provider is best-effort from raw_app_meta_data (defaults to 'email').
  INSERT INTO public.auth_audit_logs (user_id, event_type, success, event_data)
  VALUES (
    NEW.id,
    'sign_up',
    TRUE,
    jsonb_build_object(
      'email', NEW.email,
      'provider', COALESCE(NEW.raw_app_meta_data->>'provider', 'email')
    )
  );

  RETURN NEW;
EXCEPTION
  WHEN OTHERS THEN
    RAISE WARNING 'Failed to create user profile / audit log for %: %', NEW.id, SQLERRM;
    RETURN NEW;
END;
$$;

-- record_sign_in(): the database's own record of a successful sign-in (#1284).
--
-- GoTrue sets auth.users.last_sign_in_at each time it issues a NEW session — password, OAuth,
-- magic link, email verification — and not when it refreshes one. No client can write that
-- column, so a row written here is a sign-in count no browser can inflate, and it covers every
-- path, the way the 'sign_up' row above does (#49).
--
-- The browser used to write these rows itself, as 'sign_in_success' through log_auth_event().
-- Any signed-in account could call that as often as it liked, and the browser missed nearly
-- every real sign-in anyway: measured on production 2026-10-10, 14 sessions created in 30 days
-- against ONE client-written success row. 'sign_in' is the server's name for the event; no
-- production row carried it before this, so it separates the two without reading event_data.
--
-- event_data names the source and nothing else. raw_app_meta_data->>'provider' is the provider
-- the account was CREATED with, not the one used for this sign-in, so recording it would be a
-- plausible wrong value.
CREATE OR REPLACE FUNCTION record_sign_in()
RETURNS TRIGGER
SECURITY DEFINER
SET search_path = public
LANGUAGE plpgsql
AS $$
BEGIN
  INSERT INTO public.auth_audit_logs (user_id, event_type, success, event_data)
  VALUES (NEW.id, 'sign_in', TRUE, jsonb_build_object('source', 'auth.users'));
  RETURN NEW;
EXCEPTION
  WHEN OTHERS THEN
    -- Never fail a sign-in because its audit row could not be written.
    RAISE WARNING 'Failed to record sign-in for %: %', NEW.id, SQLERRM;
    RETURN NEW;
END;
$$;

-- Cleanup old audit logs (90 days) — #585
--
-- THIS FUNCTION EXISTED FROM THE INITIAL MIGRATION AND WAS NEVER CALLED. For ten
-- months the table COMMENT above, two security audits and one E2E-teardown design
-- decision all cited its 90-day window as though it were in force, and it deleted
-- nothing; the oldest row was four months old when #585 measured it. The caller
-- now lives in .github/workflows/data-retention.yml. If you ever remove that
-- caller, correct those documents in the same change — a retention claim with no
-- job behind it is precisely the defect this ticket was.
--
-- Batched on purpose: auth_audit_logs carries six indexes besides its primary
-- key, plus a partial one over rows with no user (the CREATE INDEX lines after
-- the table), so every deleted row costs six or seven index updates, and the
-- original unbounded DELETE built one working set as large as the whole backlog. Note the call is still a
-- SINGLE transaction — plpgsql functions cannot COMMIT — so this bounds
-- per-statement work, not transaction duration. That is enough here: the rows are
-- 90+ days old in an append-only table, so no live writer contends for them.
--
-- Returns the number of rows removed, so a caller can log a COUNT. Never log the
-- rows themselves: they carry ip_address, user_agent and event_data.
-- (scripts/cleanup-expired-intents.ts:73-78 prints customer_email per deleted
-- row. Do not copy that here.)
DROP FUNCTION IF EXISTS cleanup_old_audit_logs();
CREATE OR REPLACE FUNCTION cleanup_old_audit_logs(
  p_batch_size INT DEFAULT 5000,
  p_max_batches INT DEFAULT 100
)
RETURNS INT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_cutoff TIMESTAMPTZ := NOW() - INTERVAL '90 days';
  v_batch  INT;
  v_total  INT := 0;
  -- Clamped (#1245): a batch size of 0 never satisfies `v_batch < p_batch_size`, so an
  -- unclamped call spun until statement_timeout. Closed to every client role below as well;
  -- the clamp is what keeps a future grant from reopening the loop.
  v_size   INT := LEAST(GREATEST(COALESCE(p_batch_size, 5000), 1), 50000);
  v_max    INT := LEAST(GREATEST(COALESCE(p_max_batches, 100), 1), 1000);
BEGIN
  FOR i IN 1..v_max LOOP
    DELETE FROM auth_audit_logs
    WHERE id IN (
      SELECT id
      FROM auth_audit_logs
      WHERE created_at < v_cutoff
      ORDER BY created_at
      LIMIT v_size
    );
    GET DIAGNOSTICS v_batch = ROW_COUNT;
    v_total := v_total + v_batch;
    -- A short batch means the cutoff is drained; stop rather than burning
    -- the remaining iterations on empty DELETEs.
    EXIT WHEN v_batch < v_size;
  END LOOP;

  -- The overflow counter keeps the same 90 days (#1284). One row an hour, so no batching, and
  -- not added to the total, which the retention job reports as audit rows.
  DELETE FROM auth_audit_overflow WHERE hour < v_cutoff;

  RETURN v_total;
END;
$$;
-- Its only caller is the data-retention job, which runs it through the Management API as the
-- function's owner — so no client role needs it at all (#1245). PUBLIC, anon and authenticated
-- are named separately: on Supabase the default ACL grants anon and authenticated by NAME, so
-- `REVOKE … FROM PUBLIC` alone leaves both holding EXECUTE.
REVOKE ALL ON FUNCTION cleanup_old_audit_logs(INT, INT) FROM PUBLIC, anon, authenticated, service_role;

-- Rate limiting check (Feature 017). No caller in this repository since #1245 stage A3:
-- the browser stopped calling the pair in A2, and both Edge Functions moved to
-- `consume_rate_limit` in A3. It stays service_role-executable so redeploying the
-- pre-A3 functions remains a working rollback; A4 revokes it from the client roles.
-- (This note sits OUTSIDE the body on purpose: the drift gate compares bodies byte for
-- byte, comments included, so an edit inside would need a production apply.)
CREATE OR REPLACE FUNCTION check_rate_limit(
  p_identifier TEXT,
  p_attempt_type TEXT,
  p_ip_address INET DEFAULT NULL
)
RETURNS JSON
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_record rate_limit_attempts%ROWTYPE;
  v_max_attempts INTEGER := 5;
  v_window_minutes INTEGER := 15;
  v_now TIMESTAMPTZ := now();
BEGIN
  -- Only the service role gets a real answer (#1245 stage A2). A browser used to call this with
  -- the email being signed in to, which made the pair a weapon: five anonymous
  -- record_failed_attempt calls locked anyone out of sign-in, and this function told anyone
  -- whether an email was under attack. A client now gets a constant, before any row is read or
  -- locked. It stays EXECUTE-able so a tab still running the pre-A2 bundle is not refused (its
  -- wrapper read any error as a lockout); stage A4 revokes it. Brute-force protection for
  -- sign-in is GoTrue's: the captcha on every password grant, and its per-IP limits.
  IF auth.role() IS DISTINCT FROM 'service_role' THEN
    RETURN json_build_object('allowed', TRUE, 'remaining', v_max_attempts, 'locked_until', NULL);
  END IF;

  -- Plain FOR UPDATE, never SKIP LOCKED (#1237). SKIP LOCKED returned NO row whenever another
  -- caller held the lock, the branch below read that as "first attempt", and the reset path
  -- zeroed the count and cleared a lockout in force — a limiter strictest against sequential
  -- callers and absent against parallel ones. Waiting for the lock is the correct behaviour.
  -- (Check-then-record is still two transactions; consume_rate_limit below is the atomic
  -- replacement the Edge Functions move to.)
  SELECT * INTO v_record
  FROM rate_limit_attempts
  WHERE identifier = p_identifier AND attempt_type = p_attempt_type
  FOR UPDATE;

  IF v_record.locked_until IS NOT NULL AND v_record.locked_until > v_now THEN
    RETURN json_build_object('allowed', FALSE, 'remaining', 0, 'locked_until', v_record.locked_until, 'reason', 'rate_limited');
  END IF;

  IF v_record.id IS NULL OR (v_now - v_record.window_start) > (v_window_minutes || ' minutes')::INTERVAL THEN
    INSERT INTO rate_limit_attempts (identifier, attempt_type, ip_address, window_start, attempt_count)
    VALUES (p_identifier, p_attempt_type, p_ip_address, v_now, 0)
    ON CONFLICT (identifier, attempt_type) DO UPDATE
      SET window_start = v_now, attempt_count = 0, locked_until = NULL, updated_at = v_now;
    RETURN json_build_object('allowed', TRUE, 'remaining', v_max_attempts, 'locked_until', NULL);
  END IF;

  IF v_record.attempt_count < v_max_attempts THEN
    RETURN json_build_object('allowed', TRUE, 'remaining', v_max_attempts - v_record.attempt_count, 'locked_until', NULL);
  ELSE
    UPDATE rate_limit_attempts
    SET locked_until = v_now + (v_window_minutes || ' minutes')::INTERVAL, updated_at = v_now
    WHERE identifier = p_identifier AND attempt_type = p_attempt_type;
    RETURN json_build_object('allowed', FALSE, 'remaining', 0, 'locked_until', v_now + (v_window_minutes || ' minutes')::INTERVAL, 'reason', 'rate_limited');
  END IF;
END;
$$;

-- Consume one attempt and decide, atomically (#1237).
--
-- check_rate_limit + record_failed_attempt are two RPCs, so N concurrent callers all pass the
-- check before any of them records — a ceiling of 5 admitted 15+ under a burst even with the
-- SKIP LOCKED fix. This does both in one INSERT … ON CONFLICT DO UPDATE, which serialises on
-- the (identifier, attempt_type) unique index: the Nth concurrent caller sees the Nth count.
-- Same JSON contract as check_rate_limit so callers need no new parsing. Server-only: the
-- identifier must be derived by the server, never chosen by the caller (#1245).
CREATE OR REPLACE FUNCTION consume_rate_limit(
  p_identifier TEXT,
  p_attempt_type TEXT,
  p_ip_address INET DEFAULT NULL
)
RETURNS JSON
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_max    INTEGER  := 5;
  v_window INTERVAL := interval '15 minutes';
  v_now    TIMESTAMPTZ := now();
  v_row    rate_limit_attempts%ROWTYPE;
  -- Trim ALL surrounding whitespace, not just spaces: btrim() alone left a trailing tab as a
  -- separate bucket, which the spelling test caught on its first run.
  v_key    TEXT := lower(regexp_replace(p_identifier, '^\s+|\s+$', '', 'g'));
BEGIN
  -- One bucket per identity, not per spelling (#1245 review): 'Victim@Example.com' and
  -- 'victim@example.com ' — or '::1' and '0:0:0:0:0:0:0:1' — each got their own five attempts.
  -- An identifier that parses as an address is keyed on its canonical text form.
  BEGIN
    v_key := host(v_key::inet);
  EXCEPTION WHEN invalid_text_representation THEN
    NULL; -- not an address; the lower-cased, trimmed text is the key
  END;

  INSERT INTO rate_limit_attempts AS r
    (identifier, attempt_type, ip_address, window_start, attempt_count, locked_until)
  VALUES (v_key, p_attempt_type, p_ip_address, v_now, 1, NULL)
  ON CONFLICT (identifier, attempt_type) DO UPDATE SET
    -- A lockout in force is honoured unchanged; an expired window starts again at 1.
    attempt_count = CASE
      WHEN r.locked_until > v_now THEN r.attempt_count
      WHEN v_now - r.window_start > v_window THEN 1
      ELSE r.attempt_count + 1 END,
    window_start = CASE
      WHEN r.locked_until > v_now THEN r.window_start
      WHEN v_now - r.window_start > v_window THEN v_now
      ELSE r.window_start END,
    locked_until = CASE
      WHEN r.locked_until > v_now THEN r.locked_until
      WHEN v_now - r.window_start > v_window THEN NULL
      WHEN r.attempt_count + 1 > v_max THEN v_now + v_window
      ELSE NULL END,
    ip_address = COALESCE(EXCLUDED.ip_address, r.ip_address),
    updated_at = v_now
  RETURNING * INTO v_row;

  IF v_row.locked_until > v_now THEN
    RETURN json_build_object('allowed', FALSE, 'remaining', 0,
      'locked_until', v_row.locked_until, 'reason', 'rate_limited');
  END IF;
  RETURN json_build_object('allowed', TRUE,
    'remaining', GREATEST(v_max - v_row.attempt_count, 0), 'locked_until', NULL);
END;
$$;
REVOKE ALL ON FUNCTION consume_rate_limit(TEXT, TEXT, INET) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION consume_rate_limit(TEXT, TEXT, INET) TO service_role;

-- Record failed auth attempt (Feature 017)
CREATE OR REPLACE FUNCTION record_failed_attempt(
  p_identifier TEXT,
  p_attempt_type TEXT,
  p_ip_address INET DEFAULT NULL
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  -- A client's failure writes nothing (#1245 stage A2) — see check_rate_limit above.
  IF auth.role() IS DISTINCT FROM 'service_role' THEN
    RETURN;
  END IF;

  UPDATE rate_limit_attempts
  SET attempt_count = attempt_count + 1, updated_at = now(), ip_address = COALESCE(p_ip_address, ip_address)
  WHERE identifier = p_identifier AND attempt_type = p_attempt_type;

  IF NOT FOUND THEN
    INSERT INTO rate_limit_attempts (identifier, attempt_type, ip_address, attempt_count)
    VALUES (p_identifier, p_attempt_type, p_ip_address, 1)
    ON CONFLICT (identifier, attempt_type) DO UPDATE
      SET attempt_count = rate_limit_attempts.attempt_count + 1, updated_at = now();
  END IF;
END;
$$;

-- ============================================================================
-- PART 5: TRIGGERS
-- ============================================================================

DROP TRIGGER IF EXISTS update_products_updated_at ON products;
CREATE TRIGGER update_products_updated_at
    BEFORE UPDATE ON products
    FOR EACH ROW
    EXECUTE FUNCTION update_updated_at_column();

DROP TRIGGER IF EXISTS update_orders_updated_at ON orders;
CREATE TRIGGER update_orders_updated_at
    BEFORE UPDATE ON orders
    FOR EACH ROW
    EXECUTE FUNCTION update_updated_at_column();

DROP TRIGGER IF EXISTS update_user_profiles_updated_at ON user_profiles;
CREATE TRIGGER update_user_profiles_updated_at
    BEFORE UPDATE ON user_profiles
    FOR EACH ROW
    EXECUTE FUNCTION update_updated_at_column();

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
    AFTER INSERT ON auth.users
    FOR EACH ROW
    EXECUTE FUNCTION create_user_profile();

-- `UPDATE OF` alone fires whenever the column is in the SET list, even unchanged, so the WHEN
-- clause is what makes this one row per new session (#1284). It is not hypothetical: GoTrue's
-- token refresh rewrites last_sign_in_at with its existing value (measured on v2.177.0 —
-- with the clause removed, every refresh counted as a login). tests/rls/auth-sign-in-events
-- pins both halves.
DROP TRIGGER IF EXISTS on_auth_user_signed_in ON auth.users;
CREATE TRIGGER on_auth_user_signed_in
    AFTER UPDATE OF last_sign_in_at ON auth.users
    FOR EACH ROW
    WHEN (NEW.last_sign_in_at IS NOT NULL
          AND NEW.last_sign_in_at IS DISTINCT FROM OLD.last_sign_in_at)
    EXECUTE FUNCTION record_sign_in();

-- ============================================================================
-- PART 6: STORAGE BUCKETS (Feature 022: Avatar Upload)
-- ============================================================================

-- Create avatars bucket for user profile pictures
--
-- Local-profile caveat: the supabase/postgres image's storage-schema.sql
-- creates storage.buckets with only (id, name, owner, created_at, updated_at).
-- The public / file_size_limit / allowed_mime_types columns are added by the
-- storage SERVICE's own runtime migrations on first connect -- which can't
-- happen during initdb because storage hasn't started yet. Against Supabase
-- Cloud this INSERT works as-is because storage has already migrated there.
-- Forward-fill the three columns here so the INSERT succeeds; storage's own
-- ADD COLUMN IF NOT EXISTS will no-op when it catches up later.
--
-- GUARDED, BECAUSE `IF NOT EXISTS` IS NOT ENOUGH. Postgres checks ownership
-- BEFORE the IF-NOT-EXISTS short-circuit, and on Supabase Cloud storage.buckets
-- is owned by `supabase_storage_admin`. So on cloud these three lines fail with
-- `42501: must be owner of table buckets` even though every column already
-- exists and the statements would be no-ops. That aborts the entire migration
-- in its transaction — 0 tables created — which is exactly what happened when
-- this file was first applied to a fresh cloud project (#567 org migration).
--
-- Checking the catalog first means cloud skips the ALTER entirely and only the
-- local stack, where the columns really are missing and we really are the owner,
-- executes it.
DO $storage_cols$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                 WHERE table_schema = 'storage' AND table_name = 'buckets'
                   AND column_name = 'public') THEN
    ALTER TABLE storage.buckets ADD COLUMN public boolean DEFAULT false;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                 WHERE table_schema = 'storage' AND table_name = 'buckets'
                   AND column_name = 'file_size_limit') THEN
    ALTER TABLE storage.buckets ADD COLUMN file_size_limit bigint;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                 WHERE table_schema = 'storage' AND table_name = 'buckets'
                   AND column_name = 'allowed_mime_types') THEN
    ALTER TABLE storage.buckets ADD COLUMN allowed_mime_types text[];
  END IF;
END
$storage_cols$;

INSERT INTO storage.buckets (
  id,
  name,
  public,
  file_size_limit,
  allowed_mime_types
)
VALUES (
  'avatars',
  'avatars',
  true,                                              -- Public read access
  5242880,                                           -- 5MB max file size
  ARRAY['image/jpeg', 'image/png', 'image/webp']    -- Allowed formats
)
ON CONFLICT (id) DO NOTHING;                         -- Idempotent

-- Drop existing avatar policies (for clean re-run)
DROP POLICY IF EXISTS "Users can upload own avatar" ON storage.objects;
DROP POLICY IF EXISTS "Users can update own avatar" ON storage.objects;
DROP POLICY IF EXISTS "Users can delete own avatar" ON storage.objects;
DROP POLICY IF EXISTS "Anyone can view avatars" ON storage.objects;

-- These three policies used to read:  auth.uid()::text = (storage.foldername(name))[1]
-- That expression creates a pg_depend edge on storage.foldername(text). On Cloud nobody
-- cares because storage-api has already run its storage-schema migration by
-- the time anybody applies app schema. On a fresh local initdb the ordering is
-- inverted: this file runs first, pins the base-image foldername, then
-- storage-api connects and tries DROP FUNCTION foldername(text) to install its
-- canonical version -- and can't, because our three policies depend on it.
-- storage-api crash-loops on "cannot drop function foldername(text) because
-- other objects depend on it" forever.
--
-- split_part(name, '/', 1) is the same thing -- first path segment -- using
-- only pg_catalog built-ins. No pg_depend edge, storage-api free to DROP.
-- Edge cases land identically for policy purposes: bare filename with no '/'
-- produces NULL vs the filename itself, but auth.uid() = NULL and
-- auth.uid() = 'avatar.png' both DENY (uuids can't collide with filenames).

-- Avatar RLS Policy 1: INSERT - Users can upload own avatar
CREATE POLICY "Users can upload own avatar"
ON storage.objects FOR INSERT
TO authenticated
WITH CHECK (
  bucket_id = 'avatars' AND
  auth.uid()::text = split_part(name, '/', 1)
);

-- Avatar RLS Policy 2: UPDATE - Users can update own avatar
CREATE POLICY "Users can update own avatar"
ON storage.objects FOR UPDATE
TO authenticated
USING (
  bucket_id = 'avatars' AND
  auth.uid()::text = split_part(name, '/', 1)
);

-- Avatar RLS Policy 3: DELETE - Users can delete own avatar
CREATE POLICY "Users can delete own avatar"
ON storage.objects FOR DELETE
TO authenticated
USING (
  bucket_id = 'avatars' AND
  auth.uid()::text = split_part(name, '/', 1)
);

-- Avatar RLS Policy 4: SELECT - Anyone can view avatars (public read)
CREATE POLICY "Anyone can view avatars"
ON storage.objects FOR SELECT
TO public
USING (bucket_id = 'avatars');

-- ============================================================================
-- PART 7: ROW LEVEL SECURITY (RLS) POLICIES
-- ============================================================================

-- Enable RLS on all tables
ALTER TABLE payment_intents ENABLE ROW LEVEL SECURITY;
ALTER TABLE payment_results ENABLE ROW LEVEL SECURITY;
ALTER TABLE subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE webhook_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE payment_provider_config ENABLE ROW LEVEL SECURITY;
ALTER TABLE user_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE auth_audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE products ENABLE ROW LEVEL SECURITY;
ALTER TABLE orders ENABLE ROW LEVEL SECURITY;

-- Payment intents (Feature 017: Stricter policies)
DROP POLICY IF EXISTS "Users can view own payment intents" ON payment_intents;
CREATE POLICY "Users can view own payment intents" ON payment_intents
  FOR SELECT USING (auth.uid() = template_user_id);

-- #559 T027. The browser is not a writer of payment_intents any more.
--
-- Every row is written by the create-order Edge Function under service_role, which is
-- the only place that can price a purchase from the catalog or authorise a retry
-- (cap, cooling period, expiry, lineage). The policy this replaces read
-- `WITH CHECK (auth.uid() = template_user_id)`, and that only ever checked WHOSE row
-- it was -- RLS restricts ROWS, never COLUMNS -- so the buyer still chose `amount`,
-- `currency`, `type` and `parent_intent_id` and nothing had an opinion about any of it.
--
-- Kept as a FALSE policy rather than deleted, for the same reason "Payment intents are
-- immutable" is a policy rather than an absence: an absent policy and a false policy
-- behave identically, and only one of them says so out loud to the next reader and to
-- tests/rls. The grant below is what actually removes the privilege.
DROP POLICY IF EXISTS "Users can create own payment intents" ON payment_intents;
DROP POLICY IF EXISTS "Payment intents are server-written" ON payment_intents;
CREATE POLICY "Payment intents are server-written" ON payment_intents
  FOR INSERT WITH CHECK (false);

DROP POLICY IF EXISTS "Payment intents are immutable" ON payment_intents;
CREATE POLICY "Payment intents are immutable" ON payment_intents
  FOR UPDATE USING (false);

DROP POLICY IF EXISTS "Payment intents cannot be deleted by users" ON payment_intents;
CREATE POLICY "Payment intents cannot be deleted by users" ON payment_intents
  FOR DELETE USING (false);

-- Payment results (Feature 017: Stricter policies)
DROP POLICY IF EXISTS "Users can view own payment results" ON payment_results;
CREATE POLICY "Users can view own payment results" ON payment_results
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM payment_intents
      WHERE payment_intents.id = payment_results.intent_id
      AND payment_intents.template_user_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS "Service role can insert payment results" ON payment_results;
CREATE POLICY "Service role can insert payment results" ON payment_results
  FOR INSERT TO service_role WITH CHECK (true);

DROP POLICY IF EXISTS "Payment results are immutable" ON payment_results;
CREATE POLICY "Payment results are immutable" ON payment_results
  FOR UPDATE USING (false);

DROP POLICY IF EXISTS "Payment results cannot be deleted by users" ON payment_results;
CREATE POLICY "Payment results cannot be deleted by users" ON payment_results
  FOR DELETE USING (false);

-- Subscriptions
DROP POLICY IF EXISTS "Users view own subscriptions" ON subscriptions;
CREATE POLICY "Users view own subscriptions" ON subscriptions
  FOR SELECT USING (auth.uid() = template_user_id);

DROP POLICY IF EXISTS "Users create own subscriptions" ON subscriptions;
CREATE POLICY "Users create own subscriptions" ON subscriptions
  FOR INSERT WITH CHECK (auth.uid() = template_user_id);

-- #1089, third and last hole: the STATUS FLIP.
--
-- USING alone gates the ROW -- "is this yours" -- and said nothing about what you may
-- turn it into. A row owner could set status='active' on their own canceled, past_due
-- or expired subscription and have it count as live again, inflating
-- admin_user_stats().active_subscriptions and anything gated on status.
--
-- WITH CHECK constrains the NEW row, so it CAN express this. What it cannot express is
-- "you did not change plan_amount" -- a policy has no binding for the old row, which is
-- why the money columns were closed with a COLUMN GRANT instead (#1093) and why #281
-- needed a trigger for the equivalent job on `messages`. Three holes, three different
-- instruments, and picking the wrong one is what kept this open.
--
-- The cancellation surface is all a user ever needs: `canceled` is what the tested
-- capability writes, `canceling` is its pending form in the CHECK constraint at :150.
-- `active`, `past_due`, `grace_period` and `expired` belong to the system and are set by
-- the cancel-, resume-, retry- and webhook edge functions, which hold SERVICE_ROLE_KEY.
-- service_role has rolbypassrls=true, so this clause cannot reach them -- verified on
-- production rather than assumed.
DROP POLICY IF EXISTS "Users update own subscriptions" ON subscriptions;
CREATE POLICY "Users update own subscriptions" ON subscriptions
  FOR UPDATE USING (auth.uid() = template_user_id)
  WITH CHECK (status IN ('canceled', 'canceling'));

-- Webhook events
DROP POLICY IF EXISTS "Service creates webhook events" ON webhook_events;
CREATE POLICY "Service creates webhook events" ON webhook_events
  FOR INSERT TO service_role WITH CHECK (true);

DROP POLICY IF EXISTS "Service updates webhook events" ON webhook_events;
CREATE POLICY "Service updates webhook events" ON webhook_events
  FOR UPDATE TO service_role WITH CHECK (true);

-- Payment provider config
-- TO authenticated (#1039). Without a TO clause a policy applies to PUBLIC, which
-- includes anon -- so this row-gate disagreed with the file's own
-- `GRANT SELECT ON payment_provider_config TO authenticated` and let anyone
-- holding the publishable key enumerate which payment providers are enabled and
-- configured. No secret is stored here, so this is disclosure rather than a
-- credential leak, and nothing in src/ reads the table at all, so restricting it
-- costs nothing. Aligning the two is the point: a GRANT and a policy that
-- disagree mean the narrower one is decorative.
DROP POLICY IF EXISTS "Users view provider config" ON payment_provider_config;
CREATE POLICY "Users view provider config" ON payment_provider_config
  FOR SELECT TO authenticated USING (true);

-- Commerce catalog (#557).
--
-- products is world-readable when active — a visitor must see prices before they
-- have any session at all. Nothing writes it from a client, ever: price lives
-- here precisely so the browser cannot name one.
DROP POLICY IF EXISTS "Anyone can view active products" ON products;
CREATE POLICY "Anyone can view active products" ON products
  FOR SELECT USING (active = true);

DROP POLICY IF EXISTS "Products are not client-writable" ON products;
CREATE POLICY "Products are not client-writable" ON products
  FOR ALL USING (false) WITH CHECK (false);

-- A buyer reads their own orders and writes none of them. FR-011: buyers must not
-- be able to write an order's fulfillment stage, so there is no client UPDATE
-- policy at all — the webhook and the admin panel are the only writers.
-- An anonymous session is still a session, so a guest cannot read another guest's
-- order; auth.uid() differs per anonymous user.
DROP POLICY IF EXISTS "Buyers can view own orders" ON orders;
CREATE POLICY "Buyers can view own orders" ON orders
  FOR SELECT USING (auth.uid() = buyer_user_id);

DROP POLICY IF EXISTS "Service role can insert orders" ON orders;
CREATE POLICY "Service role can insert orders" ON orders
  FOR INSERT TO service_role WITH CHECK (true);

DROP POLICY IF EXISTS "Service role can update orders" ON orders;
CREATE POLICY "Service role can update orders" ON orders
  FOR UPDATE TO service_role USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "Orders cannot be deleted by users" ON orders;
CREATE POLICY "Orders cannot be deleted by users" ON orders
  FOR DELETE USING (false);

-- User profiles
-- Note: "Users view own profile" provides full access to own profile
DROP POLICY IF EXISTS "Users view own profile" ON user_profiles;
CREATE POLICY "Users view own profile" ON user_profiles
  FOR SELECT USING (auth.uid() = id);

-- Note: "Authenticated users can search profiles" enables Feature 023 friend search
-- Users can view public profile fields (username, display_name, avatar_url) to find friends
DROP POLICY IF EXISTS "Authenticated users can search profiles" ON user_profiles;
CREATE POLICY "Authenticated users can search profiles" ON user_profiles
  FOR SELECT TO authenticated USING (true);

DROP POLICY IF EXISTS "Users update own profile" ON user_profiles;
CREATE POLICY "Users update own profile" ON user_profiles
  FOR UPDATE USING (auth.uid() = id);

-- was `FOR INSERT WITH CHECK (true)` with no role restriction, while `anon`
-- held a platform-default INSERT grant — so an unauthenticated caller could
-- create rows in this table. The signup path does not rely on this policy: the
-- `handle_new_user` trigger (:645) is SECURITY DEFINER and runs as the table
-- owner, which bypasses RLS entirely.
DROP POLICY IF EXISTS "Service creates profiles" ON user_profiles;
CREATE POLICY "Service creates profiles" ON user_profiles
  FOR INSERT TO authenticated WITH CHECK (auth.uid() = id);

-- Auth audit logs (Feature 017)
DROP POLICY IF EXISTS "Users can view own audit logs" ON auth_audit_logs;
CREATE POLICY "Users can view own audit logs" ON auth_audit_logs
  FOR SELECT USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Service role can insert audit logs" ON auth_audit_logs;
CREATE POLICY "Service role can insert audit logs" ON auth_audit_logs
  FOR INSERT TO service_role WITH CHECK (true);

-- log_auth_event(): the client-callable write path for auth audit events (#241).
--
-- Before this, sign-in / failed-sign-in events were written by a client-side
-- `.from('auth_audit_logs').insert()` running as the authenticated/anon role —
-- but the ONLY INSERT policy on the table is service_role, so RLS silently
-- rejected every one of those writes. Result: the audit log was empty for all
-- real sign-ins and failed logins (only the SECURITY DEFINER signup trigger got
-- through), and the "too many failed attempts" detector — which reads
-- event_type='sign_in_failed' — could never fire.
--
-- Rather than open a broad client INSERT policy on a security-sensitive table
-- (which would let clients forge arbitrary audit rows), we expose a narrow
-- SECURITY DEFINER RPC. It bypasses RLS to insert, but ENFORCES that a caller
-- may only attribute an event to themselves (user_id = auth.uid()) or leave it
-- unattributed (user_id IS NULL — the legitimate case for a FAILED login, where
-- no session exists yet). The event_type CHECK on the table is the vocabulary
-- guard. Successful sign-ins are no longer a client's to report at all: the
-- database records them (record_sign_in, #1284), so a client logs only
-- 'sign_in_failed' and the non-sign-in events.
CREATE OR REPLACE FUNCTION public.log_auth_event(
  p_event_type   TEXT,
  p_user_id      UUID DEFAULT NULL,
  p_event_data   JSONB DEFAULT NULL,
  p_success      BOOLEAN DEFAULT TRUE,
  p_error_message TEXT DEFAULT NULL,
  p_user_agent   TEXT DEFAULT NULL
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  -- Anti-forgery: a client may only log for itself or anonymously. Never allow
  -- attributing an event to a DIFFERENT user. (auth.uid() is NULL for anon.)
  IF p_user_id IS NOT NULL AND p_user_id IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION 'log_auth_event: cannot log an event for another user';
  END IF;

  -- A signed-in caller's event is attributed to that caller. It used to accept a NULL user_id,
  -- so any account could write unattributed success rows — measured: 200 forged calls moved the
  -- admin dashboard's logins_today from 1 to 201 (#1245 review).
  IF auth.uid() IS NOT NULL AND p_user_id IS NULL THEN
    p_user_id := auth.uid();
  END IF;

  -- A successful sign-up is recorded by the database itself when the user row is created; no
  -- client — anonymous or signed in — may write one.
  IF p_event_type = 'sign_up' AND COALESCE(p_success, TRUE)
     AND auth.role() IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'log_auth_event: successful sign-ups are recorded server-side'
      USING ERRCODE = '42501';
  END IF;

  -- The same for sign-ins, under either name and whatever p_success says (#1284). The database
  -- writes 'sign_in' when GoTrue issues a session (record_sign_in); 'sign_in_success' was the
  -- browser's name for the same event, and every reader now ignores it. Left writable, either
  -- one would let a signed-in account set the dashboard's login count to anything — measured
  -- before this change: five calls moved logins_today from 2 to 7.
  IF p_event_type IN ('sign_in', 'sign_in_success')
     AND auth.role() IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'log_auth_event: sign-ins are recorded server-side'
      USING ERRCODE = '42501';
  END IF;

  -- A failed sign-in happens before any session exists, so a caller that HAS one has no failed
  -- sign-in to report. Accepting it let any free account raise failed_this_week, and the
  -- dashboard alert it drives, without limit, because the anonymous ceiling below does not
  -- apply to a signed-in caller (#1284 review). Every client-written failed sign-in is now
  -- anonymous, and so inside that ceiling. The cost: someone already signed in who mistypes
  -- another account's password sends their session along, and that one failure goes
  -- unrecorded (the logger swallows the refusal). Rare, and not worth an unbounded path.
  IF p_event_type = 'sign_in_failed' AND auth.uid() IS NOT NULL THEN
    RAISE EXCEPTION 'log_auth_event: a failed sign-in is logged without a session'
      USING ERRCODE = '42501';
  END IF;

  -- Anonymous callers keep EXECUTE on purpose — failed sign-ins, sign-up failures and reset
  -- requests happen before any session exists, and revoking it would silently zero that
  -- telemetry (#241). What anon may WRITE is bounded instead: only those three event types,
  -- never a success except a reset request (#1245), a smaller payload, and a site-wide ceiling
  -- on how many rows (#1284).
  --
  -- WHY THE CEILING IS SITE-WIDE: nothing a caller without a session sends can be tied to anyone,
  -- so there is no honest key to throttle per caller. 30 an hour holds a sustained flood to
  -- ~65,000 rows over the 90-day retention, against 7,439 rows in the whole table today. The
  -- busiest hour production ever saw was 90: 4,526 of the 4,540 rows in its hours over 30 were
  -- plus-addressed gmail aliases, which is how the E2E user factory names accounts.
  --
  -- PAST THE CEILING AN EVENT IS COUNTED, NOT STORED. A flood crowds real failed sign-ins out
  -- of the table until the hour turns, and a cap that did only that would also hide the flood
  -- (the commit security review's finding). So the call adds one to this hour's row in
  -- auth_audit_overflow, when it can do so without waiting (see below), and returns without
  -- error; admin_auth_stats reports the week's total as a lower bound, and the dashboard says
  -- the failure counts are incomplete. It cannot RAISE: that would roll the count back.
  --
  -- WHAT THIS STILL DOES NOT BOUND: rows a signed-in user writes against their own id, of the
  -- types left to them (password change, sign-out and the like). Those are attributable to an
  -- account, unlike the anonymous ones, and no dashboard count reads them; a per-caller
  -- throttle needs the server-derived key the Edge Function stage of #1245 provides.
  IF auth.uid() IS NULL AND auth.role() IS DISTINCT FROM 'service_role' THEN
    IF p_event_type NOT IN ('sign_in_failed', 'sign_up', 'password_reset_request') THEN
      RAISE EXCEPTION 'log_auth_event: % cannot be logged without a session', p_event_type
        USING ERRCODE = '42501';
    END IF;
    IF COALESCE(p_success, TRUE) AND p_event_type <> 'password_reset_request' THEN
      RAISE EXCEPTION 'log_auth_event: an anonymous caller cannot log a successful %', p_event_type
        USING ERRCODE = '42501';
    END IF;
    -- What these calls send is an email and a provider: 111 bytes at most in production.
    IF p_event_data IS NOT NULL AND pg_column_size(p_event_data) > 512 THEN
      RAISE EXCEPTION 'log_auth_event: event_data is % bytes; the limit without a session is 512',
        pg_column_size(p_event_data) USING ERRCODE = '22001';
    END IF;
    -- Checked once without the lock, so a flood never queues on it, then again under it, so
    -- concurrent callers cannot all read 29 and each write the 30th. Only the second check
    -- decides that a row may be written.
    --
    -- THE COUNT NEVER WAITS EITHER. An increment that locked the hour's row would make every
    -- call past the ceiling, site-wide, run one at a time behind the last one's commit, each
    -- holding a pooled connection while it waited — so a flood could starve the whole data
    -- API, not just this function (#1284 review). Instead a call counts only if it wins a
    -- try-lock, which never blocks; one that loses returns uncounted. The number is a LOWER
    -- BOUND, which is all the dashboard needs: above zero, the failure counts are short.
    IF (SELECT count(*) FROM auth_audit_logs
        WHERE user_id IS NULL AND created_at > now() - interval '1 hour') >= 30 THEN
      IF pg_try_advisory_xact_lock(hashtext('log_auth_event:overflow')) THEN
        INSERT INTO auth_audit_overflow (hour, dropped)
        VALUES (date_trunc('hour', now()), 1)
        ON CONFLICT (hour) DO UPDATE SET dropped = auth_audit_overflow.dropped + 1;
      END IF;
      RETURN;
    END IF;
    PERFORM pg_advisory_xact_lock(hashtext('log_auth_event:anonymous'));
    IF (SELECT count(*) FROM auth_audit_logs
        WHERE user_id IS NULL AND created_at > now() - interval '1 hour') >= 30 THEN
      IF pg_try_advisory_xact_lock(hashtext('log_auth_event:overflow')) THEN
        INSERT INTO auth_audit_overflow (hour, dropped)
        VALUES (date_trunc('hour', now()), 1)
        ON CONFLICT (hour) DO UPDATE SET dropped = auth_audit_overflow.dropped + 1;
      END IF;
      RETURN;
    END IF;
  END IF;

  -- Each row is bounded for every caller (the table keeps rows 90 days on a 500 MB free tier).
  -- Text is truncated by characters in the INSERT; 500 characters is at most ~2 KB of UTF-8.
  IF p_event_data IS NOT NULL AND pg_column_size(p_event_data) > 4096 THEN
    RAISE EXCEPTION 'log_auth_event: event_data is % bytes; the limit is 4096',
      pg_column_size(p_event_data) USING ERRCODE = '22001';
  END IF;

  INSERT INTO auth_audit_logs (
    user_id, event_type, event_data, success, error_message, user_agent
  ) VALUES (
    p_user_id, p_event_type, p_event_data,
    COALESCE(p_success, TRUE), left(p_error_message, 500), left(p_user_agent, 300)
  );
END;
$$;
-- Revoke the implicit PUBLIC grant, then grant explicitly to the client roles that need it.
-- anon is granted DELIBERATELY (pre-session events); what it may write is bounded in the body.
-- Note `FROM public` removes only PUBLIC's grant — Supabase's default ACL grants anon and
-- authenticated by name, which is why the GRANT below is the real statement of intent (#1245).
REVOKE EXECUTE ON FUNCTION public.log_auth_event(TEXT, UUID, JSONB, BOOLEAN, TEXT, TEXT)
  FROM public;
GRANT EXECUTE ON FUNCTION public.log_auth_event(TEXT, UUID, JSONB, BOOLEAN, TEXT, TEXT)
  TO authenticated, anon;

-- Admin read-only policies (Feature: Admin Dashboard)
-- Uses JWT custom claims from auth.users.raw_app_meta_data (Supabase RBAC best practice)
-- NEVER subquery user_profiles from its own policy — causes infinite recursion
-- Admin status is set via: UPDATE auth.users SET raw_app_meta_data = raw_app_meta_data || '{"is_admin": true}'::jsonb
--
-- Local-profile caveat: the supabase/postgres image ships auth.uid/role/email
-- (init-scripts/00000000000001-auth-schema.sql) but NOT auth.jwt -- GoTrue
-- creates that on its own first boot. CREATE POLICY checks function existence
-- at parse time, not call time, so every policy below would fail during local
-- initdb. Forward-fill a stub with the canonical implementation; GoTrue's
-- CREATE OR REPLACE overwrites it at service boot. Ownership must be
-- supabase_auth_admin or that REPLACE dies on 42501 (must be owner).
-- GUARDED (#929): run this ONLY where auth.jwt() is genuinely absent -- i.e. the
-- local supabase/postgres image before GoTrue's first boot, which is the whole
-- reason the forward-fill exists.
--
-- Unconditionally, this statement made the file unusable for its most important
-- job. On a NEWLY created Supabase Cloud project auth.jwt() already exists and is
-- owned by supabase_auth_admin, while `postgres` holds USAGE but NOT CREATE on
-- schema auth -- so the CREATE OR REPLACE aborted the entire single-transaction
-- migration with
--   42501: permission denied for schema auth
-- leaving ZERO tables. Every fork pointing at its own new project hit this; the
-- long-lived projects never did, because they already had the function.
--
-- Nothing else in this file needs CREATE on schema auth. The on_auth_user_created
-- trigger on auth.users is fine -- postgres has TRIGGER on that table.
DO $guard$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'auth' AND p.proname = 'jwt'
  ) THEN
    EXECUTE $fn$
      CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $body$
        SELECT coalesce(
          nullif(current_setting('request.jwt.claim', true), ''),
          nullif(current_setting('request.jwt.claims', true), '')
        )::jsonb
      $body$
    $fn$;
    EXECUTE 'ALTER FUNCTION auth.jwt() OWNER TO supabase_auth_admin';
  END IF;
END
$guard$;

-- ============================================================================
-- Admin authorization: SINGLE SOURCE OF TRUTH (#240)
--
-- Previously admin status lived in TWO places that could disagree:
--   1. user_profiles.is_admin (column) — read by the client UI gate
--      (admin-auth-service.checkIsAdmin), and
--   2. auth.users.raw_app_meta_data->>'is_admin' → the JWT app_metadata claim —
--      read by every RLS policy and admin RPC guard.
-- Nothing synced them, producing "hollow admins" (column set, claim not → UI
-- shows the section but every RPC returns '{}'/zero rows) and "lingering
-- admins" (claim revoked but the already-minted JWT keeps working until
-- re-login).
--
-- Fix: user_profiles.is_admin is now the ONE authority.
--   • custom_access_token_hook() DERIVES the app_metadata.is_admin claim FROM
--     the column at every token mint — so the claim can never drift from the
--     column, and RLS-policy-level filtering stays fast for normal operation.
--   • is_admin() re-reads the column LIVE (SECURITY DEFINER, bypasses
--     user_profiles' own RLS to avoid recursion — same pattern as
--     is_conversation_member below). The admin RPC guards call is_admin()
--     instead of trusting the JWT claim, so revoking the column cuts off
--     sensitive-data access on the very next request — no waiting for token
--     refresh (closes the "lingering admin" gap the hook alone can't).
--   • The client gate (admin-auth-service.checkIsAdmin) also calls is_admin(),
--     so the UI and the data can never disagree.
--
-- OUT-OF-BAND STEP (project config, not SQL — do via the Management API auth
-- config or Dashboard → Authentication → Hooks): register
-- public.custom_access_token_hook as the project's "Custom Access Token" hook.
-- Until that is done, the hook function exists but is not invoked; is_admin()
-- still makes the RPC guards correct on its own.
-- ============================================================================

-- is_admin(): the live authority. Reads the user_profiles.is_admin column
-- directly. SECURITY DEFINER so it can read the column regardless of the
-- caller's RLS on user_profiles (and without recursing into that table's own
-- admin policy). Defaults to auth.uid() so guards can call is_admin() bare.
CREATE OR REPLACE FUNCTION public.is_admin(check_user_id UUID DEFAULT auth.uid())
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  -- Answers only about the CALLER, unless the caller is an admin or the service role (#1245).
  -- It used to answer about anyone: user ids are listable (profile search, the avatars bucket),
  -- so `is_admin(<id>)` for each enumerated the admin set without a session. A grant cannot fix
  -- that — every RLS policy calls this function as the querying role, so authenticated (and anon,
  -- wherever an anon-reachable policy uses it) must keep EXECUTE. The signature is unchanged on
  -- purpose: CREATE OR REPLACE with the same arguments keeps the ACL and adds no new overload.
  SELECT CASE
    WHEN check_user_id IS NOT DISTINCT FROM auth.uid()
      OR auth.role() IS NOT DISTINCT FROM 'service_role'
      OR EXISTS (SELECT 1 FROM user_profiles WHERE id = auth.uid() AND is_admin)
    THEN COALESCE((SELECT is_admin FROM user_profiles WHERE id = check_user_id), false)
    ELSE false
  END;
$$;
GRANT EXECUTE ON FUNCTION public.is_admin(UUID) TO authenticated, anon;

-- ============================================================================
-- STORAGE: intake-uploads bucket (#560, FR-014 … FR-018)
-- ============================================================================
--
-- What the buyer shows us at checkout: screenshots of the site they have, and
-- sketches or references for the one they want. Tagged have/want in the UI and
-- stored under `{auth.uid()}/…` so ownership is a property of the PATH.
--
-- WHY THIS LIVES HERE AND NOT WITH THE `avatars` BUCKET ABOVE. The SELECT and
-- DELETE policies call public.is_admin(), and CREATE POLICY resolves the function
-- at creation time — so it has to be defined first. is_admin() is declared
-- immediately above. Moving this block up next to `avatars` for tidiness breaks
-- the migration with `function public.is_admin() does not exist`.
--
-- PRIVATE, unlike `avatars`. FR-016: an attachment is readable by the buyer who
-- uploaded it and by the operator, nobody else. `public = false` means no
-- unauthenticated URL exists at all; /admin/orders renders these through signed
-- URLs (T022).
--
-- THE LIMITS ARE ON THE BUCKET, WHICH IS THE POINT. FR-015 requires size and type
-- to be enforced "in a place the buyer's device cannot bypass", and SC-011 tests
-- exactly that by removing the browser-side check. `file_size_limit` and
-- `allowed_mime_types` are enforced by storage-api itself, so the client-side
-- validation in src/lib/commerce/intake-upload.ts is a courtesy that produces a
-- good error message — never the control.
--
-- HEIC IS ALLOWED THOUGH WE CANNOT THUMBNAIL IT (FR-018). A phone photo straight
-- from an iPhone is the single most likely thing a buyer sends; rejecting it
-- because we cannot draw a preview would be refusing the common case. Both
-- image/heic and image/heif are listed because the two are used interchangeably
-- and browsers disagree. The uploader sets an explicit contentType from the file
-- extension when the browser reports none, which it often does for HEIC — without
-- that, the upload arrives as application/octet-stream and this allowlist rejects
-- a file the product promises to accept.
INSERT INTO storage.buckets (
  id,
  name,
  public,
  file_size_limit,
  allowed_mime_types
)
VALUES (
  'intake-uploads',
  'intake-uploads',
  false,                                             -- FR-016: never public
  10485760,                                          -- 10MB per file (FR-015)
  ARRAY[
    'image/jpeg',
    'image/png',
    'image/webp',
    'image/heic',                                    -- FR-018: accepted, not previewable
    'image/heif',
    'application/pdf'
  ]
)
ON CONFLICT (id) DO UPDATE
  SET public             = EXCLUDED.public,
      file_size_limit    = EXCLUDED.file_size_limit,
      allowed_mime_types = EXCLUDED.allowed_mime_types;
-- DO UPDATE, not DO NOTHING. These three columns ARE the server-side enforcement
-- (FR-015). With DO NOTHING a re-run silently keeps whatever limits the bucket
-- already had, so tightening or widening them here would be a no-op against any
-- project where the bucket exists — the change would appear applied and not be.

DROP POLICY IF EXISTS "Buyers can upload own intake files" ON storage.objects;
DROP POLICY IF EXISTS "Buyers and operator can read intake files" ON storage.objects;
DROP POLICY IF EXISTS "Buyers can replace own intake files" ON storage.objects;
DROP POLICY IF EXISTS "Buyers and operator can delete intake files" ON storage.objects;

-- split_part(name, '/', 1), not storage.foldername() — same first-path-segment
-- result using only pg_catalog built-ins, so no pg_depend edge is created on a
-- storage function that storage-api later needs to DROP. See the long note above
-- the avatar policies; getting this wrong crash-loops storage-api on a fresh
-- local initdb.

-- INSERT: a buyer may only write under their own uid prefix.
CREATE POLICY "Buyers can upload own intake files"
ON storage.objects FOR INSERT
TO authenticated
WITH CHECK (
  bucket_id = 'intake-uploads' AND
  auth.uid()::text = split_part(name, '/', 1)
);

-- SELECT: the buyer who owns the prefix, or the operator (FR-016).
CREATE POLICY "Buyers and operator can read intake files"
ON storage.objects FOR SELECT
TO authenticated
USING (
  bucket_id = 'intake-uploads' AND (
    auth.uid()::text = split_part(name, '/', 1)
    OR public.is_admin()
  )
);

-- UPDATE: needed for upsert on retry (same path, second attempt).
CREATE POLICY "Buyers can replace own intake files"
ON storage.objects FOR UPDATE
TO authenticated
USING (
  bucket_id = 'intake-uploads' AND
  auth.uid()::text = split_part(name, '/', 1)
);

-- DELETE: the buyer removing a file before submitting, and the operator for the
-- 7-day sweep of abandoned checkouts (FR-017, T023).
CREATE POLICY "Buyers and operator can delete intake files"
ON storage.objects FOR DELETE
TO authenticated
USING (
  bucket_id = 'intake-uploads' AND (
    auth.uid()::text = split_part(name, '/', 1)
    OR public.is_admin()
  )
);

-- custom_access_token_hook(): Supabase Auth calls this at token-mint time
-- (login + refresh) with the pending JWT claims. We merge the derived
-- is_admin flag (from the user_profiles column) into app_metadata so the
-- claim is always a projection of the column, never a hand-set second store.
-- Signature/return shape per Supabase's custom-access-token-hook contract:
-- receive { user_id, claims, ... }, return the (possibly modified) event.
CREATE OR REPLACE FUNCTION public.custom_access_token_hook(event jsonb)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  claims        jsonb;
  app_metadata  jsonb;
  admin_flag    boolean;
BEGIN
  SELECT COALESCE(is_admin, false) INTO admin_flag
  FROM user_profiles
  WHERE id = (event->>'user_id')::uuid;

  admin_flag := COALESCE(admin_flag, false);

  claims := COALESCE(event->'claims', '{}'::jsonb);
  app_metadata := COALESCE(claims->'app_metadata', '{}'::jsonb);
  app_metadata := jsonb_set(app_metadata, '{is_admin}', to_jsonb(admin_flag), true);
  claims := jsonb_set(claims, '{app_metadata}', app_metadata, true);

  RETURN jsonb_set(event, '{claims}', claims, true);
END;
$$;

-- Grants per Supabase's auth-hook requirement: only the auth admin role may
-- execute the hook; it must NOT be callable by client roles.
GRANT EXECUTE ON FUNCTION public.custom_access_token_hook(jsonb) TO supabase_auth_admin;
REVOKE EXECUTE ON FUNCTION public.custom_access_token_hook(jsonb) FROM authenticated, anon, public;
-- The auth admin role needs to read the column the hook derives from.
GRANT SELECT ON public.user_profiles TO supabase_auth_admin;

DROP POLICY IF EXISTS "Admin can view all profiles" ON user_profiles;
CREATE POLICY "Admin can view all profiles" ON user_profiles
  FOR SELECT USING (
    is_admin()  -- #240: live column authority (was: JWT claim, which could drift/linger)
  );

DROP POLICY IF EXISTS "Admin can view all audit logs" ON auth_audit_logs;
CREATE POLICY "Admin can view all audit logs" ON auth_audit_logs
  FOR SELECT USING (
    is_admin()  -- #240: live column authority (was: JWT claim, which could drift/linger)
  );

-- The only policy on the overflow counter (#1284): admins read it, through the SECURITY
-- INVOKER admin_auth_stats(). Its one writer is the SECURITY DEFINER log_auth_event().
DROP POLICY IF EXISTS "Admin can view audit overflow" ON auth_audit_overflow;
CREATE POLICY "Admin can view audit overflow" ON auth_audit_overflow
  FOR SELECT USING (is_admin());

DROP POLICY IF EXISTS "Admin can view all orders" ON orders;
CREATE POLICY "Admin can view all orders" ON orders
  FOR SELECT USING (
    is_admin()  -- the fulfillment queue at /admin/orders (#561) reads through this
  );

DROP POLICY IF EXISTS "Admin can view all payment intents" ON payment_intents;
CREATE POLICY "Admin can view all payment intents" ON payment_intents
  FOR SELECT USING (
    is_admin()  -- #240: live column authority (was: JWT claim, which could drift/linger)
  );

DROP POLICY IF EXISTS "Admin can view all payment results" ON payment_results;
CREATE POLICY "Admin can view all payment results" ON payment_results
  FOR SELECT USING (
    is_admin()  -- #240: live column authority (was: JWT claim, which could drift/linger)
  );

DROP POLICY IF EXISTS "Admin can view all subscriptions" ON subscriptions;
CREATE POLICY "Admin can view all subscriptions" ON subscriptions
  FOR SELECT USING (
    is_admin()  -- #240: live column authority (was: JWT claim, which could drift/linger)
  );

-- No admin read of rate_limit_attempts any more (#1285). Its one reader was the
-- `rate_limited_users` count in admin_auth_stats(), removed with the grant below.
DROP POLICY IF EXISTS "Admin can view all rate limits" ON rate_limit_attempts;

-- #1073, table 1 of 10. `anon` held all seven privileges here, and on nine other
-- tables, because this file never said otherwise -- Supabase's `pg_default_acl`
-- grants anon and authenticated everything in `public`, so SILENCE IS A GRANT.
-- Nothing was exposed: RLS held, and a rolled-back probe as `anon` on production
-- read zero of the 7,440 audit rows and zero here. But that left RLS as the only
-- layer, and one policy written without a `TO` clause is #1039 again.
--
-- WHY NEITHER CLIENT ROLE NEEDS ANYTHING. Every writer is SECURITY DEFINER and runs
-- as the owner, so it needs no privilege from the caller: `check_rate_limit`,
-- `record_failed_attempt` and `consume_rate_limit` (all `SET search_path = public`).
--
-- `authenticated` used to keep SELECT for one reader: `admin_auth_stats()` is
-- SECURITY INVOKER and counted locked rows here as `rate_limited_users`, so a revoke
-- would have turned the admin dashboard into a 42501 (#1029). That metric is gone
-- (#1285) — after #1245 no sign-in lockout can exist, and the count had become
-- contact-form throttles labelled as locked-out users — so the grant went with it.
-- `tests/rls/admin-auth-stats.test.ts` calls the dashboard's RPCs as a real admin,
-- which is what fails if a read of this table is ever left behind.
--
-- Adding a REVOKE here also brings this table under `Prod Schema Drift` for the
-- first time -- derive-intended-schema.mjs asserts grants only where the file has
-- taken control. That is the point: one table at a time, each with its own
-- decision, so the gate never goes red on ten at once and get switched off.
REVOKE ALL ON rate_limit_attempts FROM anon, authenticated;
GRANT ALL ON rate_limit_attempts TO service_role;

-- The three admin-read policies for user_connections / conversations / messages
-- belong with this block semantically but live ~400 lines down, right after
-- the messages section finishes. Those tables are created in PART 8; placing
-- the policies here would be a forward reference that crashes on a fresh
-- local initdb (relation does not exist). On Cloud the tables already exist
-- from prior runs so nobody noticed. Grep for "Admin can view all connections".

-- ============================================================================
-- Admin RPC Aggregation Functions (Feature: Admin Dashboard)
-- SECURITY INVOKER: runs as calling user, respects RLS
-- ============================================================================

-- admin_payment_stats(): Payment metrics for admin dashboard
CREATE OR REPLACE FUNCTION admin_payment_stats()
RETURNS JSON
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
BEGIN
  IF NOT is_admin() THEN
    -- RAISE, do not return an empty result (#1029). Returning '{}' made a
    -- refusal indistinguishable from "no rows" — for the client, which
    -- cast it straight to the success type, and for every consumer above.
    -- Four E2E tests failed on that for months with nothing naming a cause.
    --
    -- 42501 is insufficient_privilege, which PostgREST returns as HTTP 403.
    RAISE EXCEPTION 'admin_payment_stats: caller is not an admin'
      USING ERRCODE = '42501';
  END IF;

  RETURN (
    SELECT json_build_object(
      'total_payments', (SELECT count(*) FROM payment_results),
      'successful_payments', (SELECT count(*) FROM payment_results WHERE status = 'succeeded'),
      'failed_payments', (SELECT count(*) FROM payment_results WHERE status = 'failed'),
      'pending_payments', (SELECT count(*) FROM payment_results WHERE status = 'pending'),
      'total_revenue_cents', (SELECT COALESCE(sum(charged_amount), 0) FROM payment_results WHERE status = 'succeeded'),
      'active_subscriptions', (SELECT count(*) FROM subscriptions WHERE status = 'active'),
      'failed_this_week', (SELECT count(*) FROM payment_results WHERE status = 'failed' AND created_at > now() - interval '7 days'),
      -- json_object_agg keys on provider so the wire shape matches
      -- AdminPaymentStats.revenue_by_provider: Record<string, number>.
      -- json_agg(row_to_json(...)) here used to emit an array — every unit
      -- mock used the Record shape so the mismatch only surfaced live.
      'revenue_by_provider', (
        SELECT COALESCE(json_object_agg(provider, total), '{}'::json)
        FROM (
          SELECT provider, sum(charged_amount) AS total
          FROM payment_results
          WHERE status = 'succeeded'
          GROUP BY provider
        ) t
      )
    )
  );
END;
$$;

-- EXPLICIT, like the six admin functions that already do this (#1029).
--
-- These four relied on Postgres's default PUBLIC EXECUTE while their siblings
-- revoked it and granted `authenticated` by name. That difference is invisible
-- on a database old enough to predate the default changing, and fatal on a
-- fresh one: admin_user_stats answered 403 on every newly created stack while
-- production served it happily, and the page called it alongside
-- admin_list_users in one Promise.all, so the whole users page went blank.
--
-- Depending on a default that differs between the database you develop on and
-- the one you ship is the drift; naming the grant removes it.
REVOKE ALL ON FUNCTION admin_payment_stats() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION admin_payment_stats() TO authenticated;

-- admin_auth_stats(): Auth/security metrics for admin dashboard
CREATE OR REPLACE FUNCTION admin_auth_stats()
RETURNS JSON
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
BEGIN
  IF NOT is_admin() THEN
    -- RAISE, do not return an empty result (#1029). Returning '{}' made a
    -- refusal indistinguishable from "no rows" — for the client, which
    -- cast it straight to the success type, and for every consumer above.
    -- Four E2E tests failed on that for months with nothing naming a cause.
    --
    -- 42501 is insufficient_privilege, which PostgREST returns as HTTP 403.
    RAISE EXCEPTION 'admin_auth_stats: caller is not an admin'
      USING ERRCODE = '42501';
  END IF;

  -- Sign-ins are the database's 'sign_in' rows only (record_sign_in, #1284). The browser's old
  -- 'sign_in_success' rows are left out on purpose, here and in admin_audit_trends and
  -- admin_overview: any signed-in account could write those.
  --
  -- failed_this_week and top_failed_logins are still client-reported: nothing server-side sees a
  -- failed password, so ANYONE can raise them, up to log_auth_event's ceiling of 30 anonymous
  -- rows an hour (~5,000 a week, against an alert at 50). They are not verified, and the
  -- dashboard says so. reports_dropped_this_week is at least how many that ceiling turned away
  -- (a lower bound: a call that would have to wait to count does not count); above zero, the
  -- failure counts are incomplete as well as unverified.
  RETURN (
    SELECT json_build_object(
      'reports_dropped_this_week', (SELECT COALESCE(sum(dropped), 0) FROM auth_audit_overflow WHERE hour > now() - interval '7 days'),
      'logins_today', (SELECT count(*) FROM auth_audit_logs WHERE event_type = 'sign_in' AND success = TRUE AND created_at > now() - interval '1 day'),
      'failed_this_week', (SELECT count(*) FROM auth_audit_logs WHERE event_type = 'sign_in_failed' AND created_at > now() - interval '7 days'),
      'signups_this_month', (SELECT count(*) FROM auth_audit_logs WHERE event_type = 'sign_up' AND success = TRUE AND created_at > now() - interval '30 days'),
      'top_failed_logins', (
        SELECT COALESCE(json_agg(row_to_json(t)), '[]'::json)
        FROM (
          -- 'attempts' matches AdminAuthStats.top_failed_logins[].attempts
          -- and AuditBurst.attempts — same semantic, one name.
          SELECT user_id, count(*) AS attempts
          FROM auth_audit_logs
          WHERE event_type = 'sign_in_failed'
            AND created_at > now() - interval '7 days'
          GROUP BY user_id
          ORDER BY attempts DESC
          LIMIT 10
        ) t
      )
    )
  );
END;
$$;

-- EXPLICIT, like the six admin functions that already do this (#1029).
--
-- These four relied on Postgres's default PUBLIC EXECUTE while their siblings
-- revoked it and granted `authenticated` by name. That difference is invisible
-- on a database old enough to predate the default changing, and fatal on a
-- fresh one: admin_user_stats answered 403 on every newly created stack while
-- production served it happily, and the page called it alongside
-- admin_list_users in one Promise.all, so the whole users page went blank.
--
-- Depending on a default that differs between the database you develop on and
-- the one you ship is the drift; naming the grant removes it.
REVOKE ALL ON FUNCTION admin_auth_stats() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION admin_auth_stats() TO authenticated;

-- admin_user_stats(): User metrics for admin dashboard
CREATE OR REPLACE FUNCTION admin_user_stats()
RETURNS JSON
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
BEGIN
  IF NOT is_admin() THEN
    -- RAISE, do not return an empty result (#1029). Returning '{}' made a
    -- refusal indistinguishable from "no rows" — for the client, which
    -- cast it straight to the success type, and for every consumer above.
    -- Four E2E tests failed on that for months with nothing naming a cause.
    --
    -- 42501 is insufficient_privilege, which PostgREST returns as HTTP 403.
    RAISE EXCEPTION 'admin_user_stats: caller is not an admin'
      USING ERRCODE = '42501';
  END IF;

  -- `NOT is_admin(id)`, never `is_admin = FALSE` (#1029). This function is
  -- SECURITY INVOKER, so it reads user_profiles with the CALLER's privileges —
  -- and the column-scoped grant block below deliberately excludes `is_admin`
  -- from every column list. Referencing the column here therefore raised
  -- `permission denied`, ERRCODE 42501, which PostgREST returns as HTTP 403:
  -- the SAME status as this function's own refusal three lines up. An admin got
  -- a 403 that read exactly like "you are not an admin" while is_admin() was
  -- returning true. Four E2E specs sat fixme'd behind it.
  --
  -- is_admin(uuid) is SECURITY DEFINER and granted to authenticated, and the
  -- grant block names it as the ONLY sanctioned way to read admin-ness. Going
  -- through it needs no new privilege and keeps RLS in force for the caller,
  -- which making this function SECURITY DEFINER would have quietly discarded to
  -- solve a COLUMN problem with a ROW-level tool.
  RETURN (
    SELECT json_build_object(
      'total_users', (SELECT count(*) FROM user_profiles WHERE NOT public.is_admin(id)),
      'active_this_week', (SELECT count(*) FROM user_profiles WHERE updated_at > now() - interval '7 days' AND NOT public.is_admin(id)),
      'pending_connections', (SELECT count(*) FROM user_connections WHERE status = 'pending'),
      'total_connections', (SELECT count(*) FROM user_connections WHERE status = 'accepted')
    )
  );
END;
$$;

-- EXPLICIT, like the six admin functions that already do this (#1029).
--
-- These four relied on Postgres's default PUBLIC EXECUTE while their siblings
-- revoked it and granted `authenticated` by name. That difference is invisible
-- on a database old enough to predate the default changing, and fatal on a
-- fresh one: admin_user_stats answered 403 on every newly created stack while
-- production served it happily, and the page called it alongside
-- admin_list_users in one Promise.all, so the whole users page went blank.
--
-- Depending on a default that differs between the database you develop on and
-- the one you ship is the drift; naming the grant removes it.
REVOKE ALL ON FUNCTION admin_user_stats() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION admin_user_stats() TO authenticated;

-- admin_messaging_stats(): Messaging metrics for admin dashboard
CREATE OR REPLACE FUNCTION admin_messaging_stats()
RETURNS JSON
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
BEGIN
  IF NOT is_admin() THEN
    -- RAISE, do not return an empty result (#1029). Returning '{}' made a
    -- refusal indistinguishable from "no rows" — for the client, which
    -- cast it straight to the success type, and for every consumer above.
    -- Four E2E tests failed on that for months with nothing naming a cause.
    --
    -- 42501 is insufficient_privilege, which PostgREST returns as HTTP 403.
    RAISE EXCEPTION 'admin_messaging_stats: caller is not an admin'
      USING ERRCODE = '42501';
  END IF;

  RETURN (
    SELECT json_build_object(
      'total_conversations', (SELECT count(*) FROM conversations),
      'group_conversations', (SELECT count(*) FROM conversations WHERE is_group = TRUE),
      'direct_conversations', (SELECT count(*) FROM conversations WHERE is_group = FALSE),
      'messages_this_week', (SELECT count(*) FROM messages WHERE created_at > now() - interval '7 days'),
      'active_connections', (SELECT count(*) FROM user_connections WHERE status = 'accepted'),
      'blocked_connections', (SELECT count(*) FROM user_connections WHERE status = 'blocked'),
      -- json_object_agg keys on status so Object.entries() at
      -- AdminMessagingOverview.tsx gets {accepted: N, pending: M, ...}
      -- not [{status, total}]. Empty case → {} not [].
      'connection_distribution', (
        SELECT COALESCE(json_object_agg(status, total), '{}'::json)
        FROM (
          SELECT status, count(*) AS total
          FROM user_connections
          GROUP BY status
        ) t
      )
    )
  );
END;
$$;

-- EXPLICIT, like the six admin functions that already do this (#1029).
--
-- These four relied on Postgres's default PUBLIC EXECUTE while their siblings
-- revoked it and granted `authenticated` by name. That difference is invisible
-- on a database old enough to predate the default changing, and fatal on a
-- fresh one: admin_user_stats answered 403 on every newly created stack while
-- production served it happily, and the page called it alongside
-- admin_list_users in one Promise.all, so the whole users page went blank.
--
-- Depending on a default that differs between the database you develop on and
-- the one you ship is the drift; naming the grant removes it.
REVOKE ALL ON FUNCTION admin_messaging_stats() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION admin_messaging_stats() TO authenticated;

-- admin_list_users(p_search, p_limit, p_offset): User listing for admin dashboard
--
-- SECURITY DEFINER: auth.users.last_sign_in_at is the activity truth source and
-- is NOT reachable through RLS from the client. The JWT guard is the only gate.
--
-- activity is computed in SQL so the admin stats and this listing agree on what
-- "active" means — same 7-day boundary as admin_user_stats.active_this_week.
-- NULL last_sign_in_at (signed up but never returned) folds into dormant.
--
-- Search covers both username and display_name. Leading-wildcard ILIKE won't hit
-- the btree index on username but at admin-dashboard scale this is a non-issue.
--
-- Returns {total, users[]} — total is the search-filtered count ignoring
-- limit/offset, so the UI can render "showing N of M" without a second call.
CREATE OR REPLACE FUNCTION admin_list_users(
  p_search TEXT DEFAULT NULL,
  p_limit  INT  DEFAULT 50,
  p_offset INT  DEFAULT 0
)
RETURNS JSON
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_pattern TEXT;
  v_total   BIGINT;
BEGIN
  IF NOT is_admin() THEN
    -- RAISE, do not return an empty result (#1029). Returning '{}' made a
    -- refusal indistinguishable from "no rows" — for the client, which
    -- cast it straight to the success type, and for every consumer above.
    -- Four E2E tests failed on that for months with nothing naming a cause.
    --
    -- 42501 is insufficient_privilege, which PostgREST returns as HTTP 403.
    RAISE EXCEPTION 'admin_list_users: caller is not an admin'
      USING ERRCODE = '42501';
  END IF;

  -- Build once, reuse twice. NULL pattern → no filter (short-circuited below).
  v_pattern := '%' || p_search || '%';

  SELECT COUNT(*) INTO v_total
  FROM user_profiles p
  WHERE p.is_admin = FALSE
    AND (p_search IS NULL
         OR p.username     ILIKE v_pattern
         OR p.display_name ILIKE v_pattern);

  RETURN json_build_object(
    'total', v_total,
    'users', COALESCE((
      SELECT json_agg(row_to_json(u))
      FROM (
        SELECT
          p.id,
          p.username,
          p.display_name,
          p.created_at,
          p.welcome_message_sent,
          au.last_sign_in_at,
          CASE
            WHEN au.last_sign_in_at IS NULL                           THEN 'dormant'
            WHEN au.last_sign_in_at > now() - interval '7 days'       THEN 'active'
            WHEN au.last_sign_in_at > now() - interval '30 days'      THEN 'idle'
            ELSE 'dormant'
          END AS activity
        FROM user_profiles p
        JOIN auth.users au ON au.id = p.id
        WHERE p.is_admin = FALSE
          AND (p_search IS NULL
               OR p.username     ILIKE v_pattern
               OR p.display_name ILIKE v_pattern)
        ORDER BY au.last_sign_in_at DESC NULLS LAST, p.created_at DESC
        LIMIT p_limit OFFSET p_offset
      ) u
    ), '[]'::json)
  );
END;
$$;

REVOKE ALL ON FUNCTION admin_list_users(TEXT, INT, INT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION admin_list_users(TEXT, INT, INT) TO authenticated;

-- admin_payment_trends(p_start, p_end): Date-ranged payment breakdown for admin dashboard
--
-- SECURITY DEFINER: bypasses RLS by design. The JWT guard on the first line is the
-- ONLY access check — non-admin callers get {} and never reach the aggregation.
-- This is the pattern for admin aggregates that must work even on tables where
-- the admin has no row-level SELECT policy (see: messaging). payment_results
-- happens to have an admin RLS policy too, but this function does not rely on it.
--
-- Refund rate = refunded / succeeded (0 when succeeded = 0, no NaN).
-- daily_series is DENSE: generate_series emits every day in range, LEFT JOIN fills
-- gaps with zeros. Charts can render directly without client-side gap-filling.
CREATE OR REPLACE FUNCTION admin_payment_trends(
  p_start TIMESTAMPTZ DEFAULT (now() - interval '7 days'),
  p_end   TIMESTAMPTZ DEFAULT now()
)
RETURNS JSON
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_succeeded     BIGINT;
  v_failed        BIGINT;
  v_refunded      BIGINT;
  v_revenue_cents BIGINT;
BEGIN
  IF NOT is_admin() THEN
    -- RAISE, do not return an empty result (#1029). Returning '{}' made a
    -- refusal indistinguishable from "no rows" — for the client, which
    -- cast it straight to the success type, and for every consumer above.
    -- Four E2E tests failed on that for months with nothing naming a cause.
    --
    -- 42501 is insufficient_privilege, which PostgREST returns as HTTP 403.
    RAISE EXCEPTION 'admin_payment_trends: caller is not an admin'
      USING ERRCODE = '42501';
  END IF;

  -- Single pass over the range for totals. COUNT/SUM over a condition are
  -- expressed with FILTER so the planner scans payment_results once.
  SELECT
    COUNT(*) FILTER (WHERE status = 'succeeded'),
    COUNT(*) FILTER (WHERE status = 'failed'),
    COUNT(*) FILTER (WHERE status = 'refunded'),
    COALESCE(SUM(charged_amount) FILTER (WHERE status = 'succeeded'), 0)
  INTO v_succeeded, v_failed, v_refunded, v_revenue_cents
  FROM payment_results
  WHERE created_at >= p_start AND created_at < p_end;

  RETURN json_build_object(
    'range', json_build_object('start', p_start, 'end', p_end),
    'totals', json_build_object(
      'succeeded',     v_succeeded,
      'failed',        v_failed,
      'refunded',      v_refunded,
      'revenue_cents', v_revenue_cents
    ),
    'refund_rate', CASE
      WHEN v_succeeded = 0 THEN 0
      ELSE round(v_refunded::numeric / v_succeeded::numeric, 4)
    END,
    'provider_breakdown', (
      SELECT COALESCE(json_agg(row_to_json(p) ORDER BY p.revenue_cents DESC), '[]'::json)
      FROM (
        SELECT
          provider,
          COUNT(*) FILTER (WHERE status = 'succeeded')                        AS succeeded,
          COUNT(*) FILTER (WHERE status = 'failed')                           AS failed,
          COUNT(*) FILTER (WHERE status = 'refunded')                         AS refunded,
          COALESCE(SUM(charged_amount) FILTER (WHERE status = 'succeeded'), 0) AS revenue_cents
        FROM payment_results
        WHERE created_at >= p_start AND created_at < p_end
        GROUP BY provider
      ) p
    ),
    'daily_series', (
      SELECT COALESCE(json_agg(row_to_json(d) ORDER BY d.day), '[]'::json)
      FROM (
        SELECT
          to_char(days.day, 'YYYY-MM-DD')               AS day,
          COALESCE(agg.succeeded, 0)                    AS succeeded,
          COALESCE(agg.failed, 0)                       AS failed,
          COALESCE(agg.revenue_cents, 0)                AS revenue_cents
        FROM generate_series(
          date_trunc('day', p_start),
          date_trunc('day', p_end),
          interval '1 day'
        ) AS days(day)
        LEFT JOIN (
          SELECT
            date_trunc('day', created_at)                                        AS day,
            COUNT(*) FILTER (WHERE status = 'succeeded')                         AS succeeded,
            COUNT(*) FILTER (WHERE status = 'failed')                            AS failed,
            COALESCE(SUM(charged_amount) FILTER (WHERE status = 'succeeded'), 0) AS revenue_cents
          FROM payment_results
          WHERE created_at >= p_start AND created_at < p_end
          GROUP BY date_trunc('day', created_at)
        ) agg ON agg.day = days.day
      ) d
    )
  );
END;
$$;

REVOKE ALL ON FUNCTION admin_payment_trends(TIMESTAMPTZ, TIMESTAMPTZ) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION admin_payment_trends(TIMESTAMPTZ, TIMESTAMPTZ) TO authenticated;

-- admin_audit_trends(p_start, p_end): sign-in totals and a daily series for the admin dashboard
--
-- SECURITY DEFINER: is_admin() is the only gate. auth_audit_logs happens to have an
-- admin RLS policy, but this function does not rely on it — same pattern as
-- admin_payment_trends so messaging aggregates can follow without an RLS policy.
--
-- BURST DETECTION WAS REMOVED HERE (#839). It sessionized sign_in_failed rows by
-- ip_address (gaps-and-islands via LAG + cumulative SUM) and could never return a row,
-- because nothing ever wrote an ip_address: production carried 7440 rows in
-- auth_audit_logs and ZERO with an IP. GoTrue emits no failed-login event, and a
-- static-export app has no server-side place to observe a client IP honestly — a
-- browser-reported one is set by the very attacker the detection would be for.
-- The `WHERE ip_address IS NOT NULL` filter meant the CTE chain always collapsed to [].
--
-- SIGNATURE CHANGED: p_burst_min_attempts and p_burst_gap are gone, so the DROP below
-- is load-bearing. CREATE OR REPLACE with fewer parameters creates an OVERLOAD rather
-- than replacing, and the old 4-arg function would keep answering.
DROP FUNCTION IF EXISTS admin_audit_trends(TIMESTAMPTZ, TIMESTAMPTZ, INT, INTERVAL);
CREATE OR REPLACE FUNCTION admin_audit_trends(
  p_start              TIMESTAMPTZ DEFAULT (now() - interval '7 days'),
  p_end                TIMESTAMPTZ DEFAULT now()
)
RETURNS JSON
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_failed    BIGINT;
  v_succeeded BIGINT;
BEGIN
  IF NOT is_admin() THEN
    -- RAISE, do not return an empty result (#1029). Returning '{}' made a
    -- refusal indistinguishable from "no rows" — for the client, which
    -- cast it straight to the success type, and for every consumer above.
    -- Four E2E tests failed on that for months with nothing naming a cause.
    --
    -- 42501 is insufficient_privilege, which PostgREST returns as HTTP 403.
    RAISE EXCEPTION 'admin_audit_trends: caller is not an admin'
      USING ERRCODE = '42501';
  END IF;

  -- Totals: single scan over the range, FILTER for multi-count. Successes are the database's
  -- 'sign_in' rows only (#1284); the key stays 'sign_in_success' because the dashboard reads it.
  SELECT
    COUNT(*) FILTER (WHERE event_type = 'sign_in_failed'),
    COUNT(*) FILTER (WHERE event_type = 'sign_in' AND success = TRUE)
  INTO v_failed, v_succeeded
  FROM auth_audit_logs
  WHERE created_at >= p_start AND created_at < p_end;

  RETURN json_build_object(
    'range', json_build_object('start', p_start, 'end', p_end),
    'totals', json_build_object(
      'sign_in_failed',  v_failed,
      'sign_in_success', v_succeeded
    ),
    'daily_series', (
      SELECT COALESCE(json_agg(row_to_json(d) ORDER BY d.day), '[]'::json)
      FROM (
        SELECT
          to_char(days.day, 'YYYY-MM-DD') AS day,
          COALESCE(agg.failed, 0)         AS failed,
          COALESCE(agg.succeeded, 0)      AS succeeded
        FROM generate_series(
          date_trunc('day', p_start),
          date_trunc('day', p_end),
          interval '1 day'
        ) AS days(day)
        LEFT JOIN (
          SELECT
            date_trunc('day', created_at)                                                           AS day,
            COUNT(*) FILTER (WHERE event_type = 'sign_in_failed')                                   AS failed,
            COUNT(*) FILTER (WHERE event_type = 'sign_in' AND success = TRUE)                       AS succeeded
          FROM auth_audit_logs
          WHERE created_at >= p_start AND created_at < p_end
          GROUP BY date_trunc('day', created_at)
        ) agg ON agg.day = days.day
      ) d
    )
  );
END;
$$;

REVOKE ALL ON FUNCTION admin_audit_trends(TIMESTAMPTZ, TIMESTAMPTZ) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION admin_audit_trends(TIMESTAMPTZ, TIMESTAMPTZ) TO authenticated;

-- admin_messaging_trends(p_start, p_end, p_top_limit): Messaging volume for admin dashboard
--
-- SECURITY DEFINER: messages RLS is participant-only. Admin is not a
-- participant in most conversations, so counting rows at all requires
-- bypassing RLS. The JWT guard is the only gate.
--
-- THE ENCRYPTION BOUNDARY:
-- messages.encrypted_content and messages.initialization_vector are NEVER
-- named in this function. Column lists are explicit — no SELECT * anywhere.
-- conversation_id is also excluded from output: emitting {user_id,
-- conversation_id, count} would let an admin reconstruct the social graph
-- by correlating rows. {user_id, count} alone is traffic volume, not
-- who-talks-to-whom. Count and trend, not decrypt and display.
--
-- deleted messages are filtered out — a burst of sends-then-deletes is a
-- user decision we shouldn't surface as "volume" in the admin view.
--
-- daily_series is dense (generate_series spine, two LEFT JOINs) so the UI
-- gets a contiguous x-axis even on zero-traffic days.
CREATE OR REPLACE FUNCTION admin_messaging_trends(
  p_start     TIMESTAMPTZ DEFAULT now() - interval '7 days',
  p_end       TIMESTAMPTZ DEFAULT now(),
  p_top_limit INT         DEFAULT 10
)
RETURNS JSON
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_messages       BIGINT;
  v_active_senders BIGINT;
  v_convs_created  BIGINT;
BEGIN
  IF NOT is_admin() THEN
    -- RAISE, do not return an empty result (#1029). Returning '{}' made a
    -- refusal indistinguishable from "no rows" — for the client, which
    -- cast it straight to the success type, and for every consumer above.
    -- Four E2E tests failed on that for months with nothing naming a cause.
    --
    -- 42501 is insufficient_privilege, which PostgREST returns as HTTP 403.
    RAISE EXCEPTION 'admin_messaging_trends: caller is not an admin'
      USING ERRCODE = '42501';
  END IF;

  -- Message totals: one scan, two facts. Only sender_id/created_at/deleted
  -- touched — the ciphertext columns are not in this query at any layer.
  SELECT COUNT(*), COUNT(DISTINCT sender_id)
  INTO v_messages, v_active_senders
  FROM messages
  WHERE deleted = FALSE
    AND created_at >= p_start AND created_at < p_end;

  SELECT COUNT(*) INTO v_convs_created
  FROM conversations
  WHERE created_at >= p_start AND created_at < p_end;

  RETURN json_build_object(
    'range', json_build_object('start', p_start, 'end', p_end),
    'totals', json_build_object(
      'messages',              v_messages,
      'conversations_created', v_convs_created,
      'active_senders',        v_active_senders
    ),
    'daily_series', (
      SELECT COALESCE(json_agg(row_to_json(d) ORDER BY d.day), '[]'::json)
      FROM (
        SELECT
          to_char(days.day, 'YYYY-MM-DD')   AS day,
          COALESCE(m.messages, 0)           AS messages,
          COALESCE(c.conversations_created, 0) AS conversations_created
        FROM generate_series(
          date_trunc('day', p_start),
          date_trunc('day', p_end),
          interval '1 day'
        ) AS days(day)
        LEFT JOIN (
          SELECT date_trunc('day', created_at) AS day, COUNT(*) AS messages
          FROM messages
          WHERE deleted = FALSE
            AND created_at >= p_start AND created_at < p_end
          GROUP BY date_trunc('day', created_at)
        ) m ON m.day = days.day
        LEFT JOIN (
          SELECT date_trunc('day', created_at) AS day, COUNT(*) AS conversations_created
          FROM conversations
          WHERE created_at >= p_start AND created_at < p_end
          GROUP BY date_trunc('day', created_at)
        ) c ON c.day = days.day
      ) d
    ),
    'top_senders', (
      -- user_id + aggregate count only. No conversation_id, no recipient
      -- dimension. The admin sees WHO is noisy, not who they're noisy AT.
      SELECT COALESCE(json_agg(row_to_json(s)), '[]'::json)
      FROM (
        SELECT
          msg.sender_id  AS user_id,
          p.username     AS username,
          p.display_name AS display_name,
          COUNT(*)::int  AS messages
        FROM messages msg
        JOIN user_profiles p ON p.id = msg.sender_id
        WHERE msg.deleted = FALSE
          AND msg.created_at >= p_start AND msg.created_at < p_end
          AND p.is_admin = FALSE
        GROUP BY msg.sender_id, p.username, p.display_name
        ORDER BY COUNT(*) DESC
        LIMIT p_top_limit
      ) s
    )
  );
END;
$$;

REVOKE ALL ON FUNCTION admin_messaging_trends(TIMESTAMPTZ, TIMESTAMPTZ, INT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION admin_messaging_trends(TIMESTAMPTZ, TIMESTAMPTZ, INT) TO authenticated;

-- admin_conversation_list(p_limit, p_offset): Per-conversation metadata
--
-- The trends RPC above deliberately omits conversation_id to prevent
-- social-graph reconstruction from {sender, conversation, count} tuples.
-- This function crosses that line on purpose — per-row drill-down is
-- needed to spot spam floods and dead channels — but holds a weaker
-- boundary: conversation_id + counts + timestamps, NO participant IDs,
-- NO group_name. The admin sees "conversation abc has 800 messages", not
-- "Alice and Bob have 800 messages".
--
-- participant_count: the check_group_participants constraint guarantees
-- both participant columns are NOT NULL for is_group=FALSE, so direct
-- chats are hard-coded to 2. Groups count active conversation_members.
--
-- message_count: non-deleted, non-system. 'member_joined' etc. are
-- protocol noise, not user traffic.
--
-- SECURITY DEFINER: conversations RLS is participant-only and admins are
-- not participants. Same JWT gate as the other admin functions. The
-- DEFINER privilege is spent only on the SELECTs below, which name
-- metadata columns explicitly — encrypted_content and
-- initialization_vector appear nowhere.
--
-- Returns {total, conversations[]} so the caller gets "showing N of M"
-- without a second round-trip. Same shape as admin_list_users.
CREATE OR REPLACE FUNCTION admin_conversation_list(
  p_limit  INT DEFAULT 50,
  p_offset INT DEFAULT 0
)
RETURNS JSON
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT is_admin() THEN
    -- RAISE, do not return an empty result (#1029). Returning '{}' made a
    -- refusal indistinguishable from "no rows" — for the client, which
    -- cast it straight to the success type, and for every consumer above.
    -- Four E2E tests failed on that for months with nothing naming a cause.
    --
    -- 42501 is insufficient_privilege, which PostgREST returns as HTTP 403.
    RAISE EXCEPTION 'admin_conversation_list: caller is not an admin'
      USING ERRCODE = '42501';
  END IF;

  RETURN json_build_object(
    'total', (SELECT COUNT(*) FROM conversations),
    'conversations', (
      SELECT COALESCE(json_agg(row_to_json(c)), '[]'::json)
      FROM (
        SELECT
          conv.id                                         AS conversation_id,
          conv.is_group                                   AS is_group,
          CASE
            WHEN conv.is_group THEN COALESCE(cm.active_members, 0)::int
            ELSE 2
          END                                             AS participant_count,
          COALESCE(m.message_count, 0)::int               AS message_count,
          COALESCE(conv.last_message_at, conv.created_at) AS last_activity,
          conv.created_at                                 AS created_at
        FROM conversations conv
        LEFT JOIN (
          SELECT conversation_id, COUNT(*) AS message_count
          FROM messages
          WHERE deleted = FALSE AND is_system_message = FALSE
          GROUP BY conversation_id
        ) m ON m.conversation_id = conv.id
        LEFT JOIN (
          SELECT conversation_id, COUNT(*) AS active_members
          FROM conversation_members
          WHERE left_at IS NULL
          GROUP BY conversation_id
        ) cm ON cm.conversation_id = conv.id
        ORDER BY COALESCE(conv.last_message_at, conv.created_at) DESC
        LIMIT p_limit OFFSET p_offset
      ) c
    )
  );
END;
$$;

REVOKE ALL ON FUNCTION admin_conversation_list(INT, INT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION admin_conversation_list(INT, INT) TO authenticated;

-- admin_overview(p_start, p_end): Composite dashboard payload — one round-trip, all four domains
--
-- Calls the four existing *_stats() functions server-side rather than
-- re-aggregating. Those functions are SECURITY INVOKER, but auth.jwt()
-- reads from request context not function security mode, so their JWT
-- guards still gate correctly when called from inside this DEFINER body.
-- The win: when admin_payment_stats changes, the overview inherits it.
--
-- sparks: four integer arrays, one point per day in [v_start, v_end],
-- oldest → newest, zero-filled. Plain arrays (not [{day, value}] objects)
-- because the sparkline SVG index-maps x — it doesn't need the dates.
-- Default 7 ticks; a 30-day range produces 30-element arrays and the
-- Sparkline just draws a denser polyline. One generate_series spine,
-- four LEFT JOINs.
--
-- DEFINER because the messages spark crosses RLS. user_profiles spark
-- (signups) and payment_results spark would work under INVOKER with the
-- admin's RLS policies, but making the whole function DEFINER keeps the
-- composition uniform. The JWT check is the only gate.
--
-- DROP the zero-arg overload first. PG identifies functions by name+argtypes,
-- so CREATE OR REPLACE admin_overview(p_start, p_end) doesn't touch
-- admin_overview(). With both in pg_proc, PostgREST returns 300 Multiple
-- Choices when called with {} since both overloads satisfy all-defaults.
DROP FUNCTION IF EXISTS admin_overview();

CREATE OR REPLACE FUNCTION admin_overview(
  p_start TIMESTAMPTZ DEFAULT NULL,
  p_end   TIMESTAMPTZ DEFAULT NULL
)
RETURNS JSON
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_start TIMESTAMPTZ;
  v_end   TIMESTAMPTZ;
BEGIN
  IF NOT is_admin() THEN
    -- RAISE, do not return an empty result (#1029). Returning '{}' made a
    -- refusal indistinguishable from "no rows" — for the client, which
    -- cast it straight to the success type, and for every consumer above.
    -- Four E2E tests failed on that for months with nothing naming a cause.
    --
    -- 42501 is insufficient_privilege, which PostgREST returns as HTTP 403.
    RAISE EXCEPTION 'admin_overview: caller is not an admin'
      USING ERRCODE = '42501';
  END IF;

  -- Day-truncate whatever bounds we got so the spine walks whole days.
  -- NULL defaults COALESCE to the original [today-6, today] 7-tick window
  -- — NOT the *_trends pattern of now()-7d..now() which truncates to 8
  -- ticks depending on time-of-day. v_end resolves before v_start reads it.
  v_end   := date_trunc('day', COALESCE(p_end, now()));
  v_start := date_trunc('day', COALESCE(p_start, v_end - interval '6 days'));

  RETURN json_build_object(
    -- Echo the window the SQL actually used (post-COALESCE, post-trunc)
    -- so the UI knows what range it's showing when the caller omitted
    -- bounds. Same key as the *_trends RPCs.
    'range', json_build_object('start', v_start, 'end', v_end),

    'payments',  admin_payment_stats(),
    'auth',      admin_auth_stats(),
    'users',     admin_user_stats(),
    'messaging', admin_messaging_stats(),

    'sparks', (
      -- Half-open range on each subquery: [day, day+1). Next-day traffic
      -- doesn't bleed into today's bucket. ORDER BY days.day is load-bearing
      -- — json_agg without it would emit whatever hash order the joins land
      -- in and the sparkline would render scrambled.
      SELECT json_build_object(
        'payments', json_agg(COALESCE(p.n, 0)  ORDER BY days.day),
        'logins',   json_agg(COALESCE(a.n, 0)  ORDER BY days.day),
        'signups',  json_agg(COALESCE(u.n, 0)  ORDER BY days.day),
        'messages', json_agg(COALESCE(m.n, 0)  ORDER BY days.day)
      )
      FROM generate_series(v_start, v_end, interval '1 day') AS days(day)
      LEFT JOIN (
        SELECT date_trunc('day', created_at) AS day, COUNT(*) AS n
        FROM payment_results
        WHERE status = 'succeeded'
          AND created_at >= v_start AND created_at < v_end + interval '1 day'
        GROUP BY 1
      ) p ON p.day = days.day
      LEFT JOIN (
        SELECT date_trunc('day', created_at) AS day, COUNT(*) AS n
        FROM auth_audit_logs
        WHERE event_type = 'sign_in' AND success = TRUE  -- the database's rows only (#1284)
          AND created_at >= v_start AND created_at < v_end + interval '1 day'
        GROUP BY 1
      ) a ON a.day = days.day
      LEFT JOIN (
        SELECT date_trunc('day', created_at) AS day, COUNT(*) AS n
        FROM user_profiles
        WHERE is_admin = FALSE
          AND created_at >= v_start AND created_at < v_end + interval '1 day'
        GROUP BY 1
      ) u ON u.day = days.day
      LEFT JOIN (
        SELECT date_trunc('day', created_at) AS day, COUNT(*) AS n
        FROM messages
        WHERE deleted = FALSE
          AND created_at >= v_start AND created_at < v_end + interval '1 day'
        GROUP BY 1
      ) m ON m.day = days.day
    )
  );
END;
$$;

REVOKE ALL ON FUNCTION admin_overview(TIMESTAMPTZ, TIMESTAMPTZ) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION admin_overview(TIMESTAMPTZ, TIMESTAMPTZ) TO authenticated;

-- ============================================================================
-- PART 7: GRANT PERMISSIONS
-- ============================================================================

-- Authenticated users

-- NO `UPDATE` ON payment_intents, and the REVOKE is deliberate (#565).
--
-- The "Payment intents are immutable" policy above is `FOR UPDATE USING (false)`,
-- so an UPDATE grant here can never be exercised by anyone. It read as a live
-- capability and was not one — which is the category of thing that misleads the
-- next reader about what the security posture actually is.
--
-- The REVOKE matters as much as dropping it from the GRANT: this file is
-- re-runnable against an EXISTING database, and simply narrowing the GRANT would
-- leave the privilege in place on every database that already ran the old line.
-- Correcting the file without correcting the databases it already provisioned is
-- the "a migration file is not a migration" trap CLAUDE.md records.
-- SELECT only (#559 T027). Reading your own intents is how /payment-result works;
-- writing them is create-order's job. INSERT moved to the REVOKE below, because on an
-- already-provisioned database narrowing this GRANT changes nothing -- the wider
-- privilege is already held, and only a REVOKE takes it back. That is the trap #565
-- fell into and #897 documented.
GRANT SELECT ON payment_intents TO authenticated;
-- #897: the GRANT above describes the INTENT, never the effective state. Supabase's
-- platform defaults hand `anon` and `authenticated` ALL privileges on every table in
-- `public`, granted by the platform rather than by this file, so a narrower GRANT here
-- adds nothing and removes nothing. Measured on production 2026-08-21, BOTH roles held
-- DELETE, INSERT, REFERENCES, SELECT, TRIGGER, TRUNCATE and UPDATE.
--
-- Every privilege revoked below was already unusable, which is exactly why it had to go:
--   UPDATE / DELETE       RLS policies are USING (false) for PUBLIC — never succeeded
--   TRUNCATE              not RLS-gated, but PostgREST does not expose it
--   TRIGGER / REFERENCES  DDL privileges no application role uses
--   anon INSERT           WITH CHECK (auth.uid() = template_user_id); anon has no uid
--
-- #565 made this argument for `authenticated`'s UPDATE and acted on it. It stopped one
-- role short, and — because a migration file is not a migration — the revoke it wrote
-- had still not reached production three weeks later. Both were executed against prod
-- via the Management API on 2026-08-21; these lines are what a FRESH database gets.
-- `tests/rls/payment-intents-grants.test.ts` asserts the effective grants rather than
-- trusting these lines, since trusting the file is what hid this for so long.
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, TRIGGER, REFERENCES ON payment_intents FROM authenticated;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, TRIGGER, REFERENCES ON payment_intents FROM anon;

-- #1073, table 8 of 10. Same trap as `orders`, one table over: the line below already
-- named SELECT and withheld nothing, because a GRANT cannot narrow what the default
-- ACL has already given. Both client roles held all seven privileges, TRUNCATE among
-- them, and RLS does not gate TRUNCATE.
--
-- So BOTH of this table's `USING (false)` policies were true and unreachable:
-- `Payment results are immutable` refuses every UPDATE, and `Payment results cannot be
-- deleted by users` refuses every DELETE, while either role empties the table with one
-- statement that consults no policy. The table is empty today, which makes this latent
-- rather than live -- but it is where every payment outcome lands.
--
-- `authenticated` keeps SELECT: all four client sites are reads (usePaymentRealtime,
-- getPaymentStatus, getPaymentHistory, admin-payment-service), and the INSERT policy
-- already says `TO service_role`, which is how the webhook writes. `anon` gets nothing.
REVOKE ALL ON payment_results FROM anon, authenticated;
GRANT SELECT ON payment_results TO authenticated;

-- stripe_checkout_sessions (#1345) is born under the same default ACL. No client reads or writes
-- it, so nothing is granted back.
REVOKE ALL ON stripe_checkout_sessions FROM anon, authenticated;

-- #1073, table 9 of 10. Same GRANT-cannot-narrow trap: the line below named three
-- privileges and withheld none of the other four, TRUNCATE among them, so either
-- client role could empty the table. RLS does not gate TRUNCATE.
--
-- The three named privileges are KEPT, because the policies deliberately grant them
-- and `payment-rls.test.ts` asserts them ("user can UPDATE own subscription"). That
-- is a narrower decision than the call sites alone would justify -- every real
-- mutation goes through an edge function holding SERVICE_ROLE_KEY (cancel-, resume-,
-- retry-, create-stripe-, create-paypal-subscription), and the only client write path,
-- `queueSubscriptionUpdate`, has no callers.
--
-- #1089 THEN NARROWED THE UPDATE TO THREE COLUMNS. The paragraph that stood here said
-- "do not widen this block to fix it, because a column grant cannot separate the two
-- (both write `status`)". That is true of `status` and WRONG as a conclusion about the
-- rest: `Users update own subscriptions` is USING (auth.uid() = template_user_id) with
-- no column scoping, so a table-wide UPDATE also let a row owner rewrite plan_amount,
-- current_period_start/end, next_billing_date, grace_period_expires,
-- failed_payment_count, retry_schedule, provider, provider_subscription_id and
-- customer_email. A column grant closes every one of those. It cannot close the last
-- one -- flipping `status` back to 'active' -- but "cannot fix all of it" was never a
-- reason to fix none of it.
--
-- The kept three are the cancellation surface, which is what the tested capability
-- actually needs: `payment-rls.test.ts` asserts "user can UPDATE own subscription" by
-- setting status='canceled'. Nothing in src/ writes this table at all -- every real
-- mutation goes through an edge function holding SERVICE_ROLE_KEY (cancel-, resume-,
-- retry-, create-stripe-, create-paypal-subscription), and `queueSubscriptionUpdate`
-- has no callers -- so this is still wider than the call sites require.
--
-- A column grant is checked BEFORE any policy or trigger runs, the same instrument and
-- the same reasoning as `messages` (#1059) and `user_connections`. What it does NOT
-- reach stays on #1089: the status flip, and the INSERT path, where `Users create own
-- subscriptions` plus a table-wide INSERT lets a signed-in user mint a row with
-- status='active' and any plan_amount. Both need a predicate, not a privilege.
-- #1089, second half: INSERT IS GONE TOO, and it was the larger hole.
--
-- `Users create own subscriptions` is WITH CHECK (auth.uid() = template_user_id) and
-- `authenticated` held table-wide INSERT, so any signed-in user could mint their OWN
-- subscription row with status='active' and any plan_amount -- free service, no
-- payment, no edge function involved. The column grant below cannot reach it: the row
-- is NEW, so there is nothing to compare a changed column against.
--
-- Nothing in src/ inserts here. Every real subscription is created by an edge function
-- holding SERVICE_ROLE_KEY (create-stripe-subscription, create-paypal-subscription)
-- or by a webhook, and the only client write path, `queueSubscriptionUpdate`, has no
-- callers. The RLS suite's own seed WAS this exploit, performed by an authenticated
-- client; it now seeds with the service client, which is both the fix and the proof
-- that the capability was never needed.
--
-- The policy stays. A policy with no privilege behind it is inert, and leaving it
-- documents the intent if a real client-side create is ever built -- at which point
-- this grant comes back deliberately rather than by silence.
REVOKE ALL ON subscriptions FROM anon, authenticated;
GRANT SELECT ON subscriptions TO authenticated;
GRANT UPDATE (status, canceled_at, cancellation_reason) ON subscriptions TO authenticated;
GRANT SELECT ON payment_provider_config TO authenticated;
-- ============================================================================
-- user_profiles: COLUMN-SCOPED privileges 
-- ============================================================================
-- Measured on production 2026-08-28, BEFORE this change: `anon` AND
-- `authenticated` each held DELETE, INSERT, REFERENCES, SELECT, TRIGGER,
-- TRUNCATE and UPDATE on all nine columns. The line that used to be here —
-- `GRANT SELECT, INSERT, UPDATE ON user_profiles TO authenticated` — never
-- narrowed anything: Supabase's platform defaults grant both roles ALL
-- privileges on every table in `public`, so a narrower GRANT sits on top of a
-- wider one and changes nothing. Same trap as #897 on payment_intents.
--
-- WHAT WAS EXPLOITABLE. RLS restricts ROWS, never COLUMNS. With the
-- `Users update own profile` policy allowing `auth.uid() = id`, a table-wide
-- UPDATE grant and no guard trigger, any signed-in user could run
--
--   UPDATE user_profiles SET is_admin = true WHERE id = auth.uid();
--
-- and `is_admin()` (:1231) reads that column LIVE as the single authority for
-- every admin RPC and policy. That is privilege escalation, not merely the
-- disclosure this was filed about. Verified unexploited at the time of the fix:
-- 1 profile, 0 admins.
--
-- THE REVOKE IS THE LOAD-BEARING LINE. Without it the grants below are additive
-- and this whole block is decoration.
REVOKE ALL ON public.user_profiles FROM anon, authenticated;

-- `is_admin` appears in NO grant. It is set out-of-band and read only through
-- the SECURITY DEFINER `is_admin()` RPC, which no grant here can reach —
-- `admin-auth-service.checkIsAdmin` already calls that RPC rather than the
-- column, so nothing in the client loses a capability it was using.
--
-- THAT AUDIT SWEPT THE CLIENT AND MISSED THIS FILE (#1029). `admin_user_stats()`
-- (:1586) is SECURITY INVOKER and read the column directly, so the revoke above
-- 403'd it for admins too — a status identical to its own refusal, which is why
-- it took a live diagnostic to tell the two apart. It now goes through
-- `is_admin(id)`. The six SECURITY DEFINER admin functions that read the column
-- are unaffected: they run as the owner, whom no grant here constrains.
-- `scripts/__tests__/invoker-fns-respect-column-grants.test.js` fails if another
-- SECURITY INVOKER function ever reads a column this block withholds.
--
-- Column lists are also DENY BY DEFAULT for columns that do not exist yet. A
-- `last_seen_cell` added to this table later is not readable by anyone until
-- someone names it here — which is the property the report wanted, in a smaller change
-- than the view it proposed.
GRANT SELECT (
  id, username, display_name, avatar_url, bio, welcome_message_sent,
  created_at, updated_at
) ON public.user_profiles TO authenticated;

-- Only the fields a user edits about themselves. `id`, `created_at` and
-- `updated_at` are excluded because nothing should rewrite them from a browser;
-- `welcome_message_sent` is included because welcome-service.ts:266 sets it.
GRANT UPDATE (
  username, display_name, avatar_url, bio, welcome_message_sent
) ON public.user_profiles TO authenticated;

-- For AccountSettings' upsert. The signup trigger does not need this — it is
-- SECURITY DEFINER and runs as the table owner.
GRANT INSERT (
  id, username, display_name, avatar_url, bio
) ON public.user_profiles TO authenticated;
-- #1073, table 2 of 10. Same silence-is-a-grant default as the rest: `anon` held
-- all seven privileges on 7,440 audit rows, kept out only by RLS.
--
-- WHY anon NEEDS NOTHING. The sole writer is `log_auth_event` (:1182), SECURITY
-- DEFINER with `SET search_path = public`, so it needs nothing from the caller --
-- and the insert POLICY is service-role only. Both read policies require either
-- owning the row (`Users can view own audit logs`) or `is_admin()`, neither of
-- which an anonymous session can satisfy.
--
-- WHY THE `INSERT` GRANT GOES. It was vestigial and actively misleading: #241 found
-- that a client-side `.from('auth_audit_logs').insert()` was silently RLS-rejected,
-- which is why `src/lib/auth/audit-logger.ts:78` writes through the RPC instead. A
-- privilege that RLS then refuses is not defence, it is a second answer to the same
-- question -- and the one that reads as permission.
--
-- WHY SELECT IS NOT COLUMN-NARROWED, unlike user_profiles. Three client sites read
-- this table directly, and `getUserAuditLogs` (audit-logger.ts:119) uses
-- `select('*')`. A column list would therefore have to name every column to keep
-- that working, which is identical to a table grant except that a column added
-- later becomes silently invisible. On `user_profiles` the narrowing earns its
-- keep because it withholds `is_admin` (#1029); here it would withhold nothing and
-- break a working read. Table-wide SELECT is the honest choice.
REVOKE ALL ON auth_audit_logs FROM anon, authenticated;
GRANT SELECT ON auth_audit_logs TO authenticated;
-- The overflow counter (#1284) is born under the same default ACL, so it gets the same REVOKE;
-- SELECT stays for the admin policy above, and nothing a client runs may write it.
REVOKE ALL ON auth_audit_overflow FROM anon, authenticated;
GRANT SELECT ON auth_audit_overflow TO authenticated;
GRANT SELECT ON products TO authenticated;

-- #1073, table 7 of 10. The line below already said SELECT, and it did nothing.
--
-- That is the whole shape of this bug in one statement. A GRANT never NARROWS: the
-- default ACL had already handed `anon` and `authenticated` all seven privileges on
-- this table, so naming SELECT here added a privilege they held twice over and
-- withheld none of the other six. The file stated the intended rule and the database
-- ignored it, which is why nobody reading this migration would have found the hole.
--
-- What they actually held included TRUNCATE, and RLS does not gate TRUNCATE. So the
-- policy named `Orders cannot be deleted by users` -- a real policy, with a genuine
-- `USING (false)` -- was true and irrelevant: it refuses every DELETE while the same
-- role empties the table in one statement that consults no policy at all. Three live
-- orders, the records a disputed charge is reconstructed from.
--
-- `anon` gets nothing. A real account is required to buy (#611, checkout/page.tsx:30)
-- -- the anonymous-session flow was removed precisely so no guest order can exist --
-- and `getPaymentStatus` calls `getAuthenticatedUserId()`, which throws, before the
-- only other client read is reached. Writes stay with service_role, whose INSERT and
-- UPDATE policies already say `TO service_role`.
REVOKE ALL ON orders FROM anon, authenticated;
GRANT SELECT ON orders TO authenticated;

-- Anonymous visitors browsing /pricing before any sign-in. RLS alone is not
-- enough: a policy says WHICH rows, a grant says whether the role may touch the
-- table at all. There is no other GRANT ... TO anon in this file, so this is
-- deliberate and narrow — SELECT on the catalog, nothing else.
GRANT SELECT ON products TO anon;

-- Service role (full access)
GRANT ALL ON payment_intents TO service_role;
GRANT ALL ON payment_results TO service_role;
GRANT ALL ON subscriptions TO service_role;
-- #1073, table 6 of 10 -- and the first where neither client role needs ANYTHING.
--
-- Both policies are explicitly `TO service_role`, and there is **no SELECT policy at
-- all**, so no user could ever read a row here. Yet `anon` and `authenticated` held
-- all seven privileges by default silence, which meant both could TRUNCATE it --
-- 76 rows of payment-provider webhook history -- because RLS does not gate TRUNCATE.
-- A table nobody may read was one statement from being erased by anybody.
--
-- The writers are the `stripe-webhook` and `paypal-webhook` edge functions, which
-- authenticate with SERVICE_ROLE_KEY, and no SQL function reads this table. So unlike
-- rate_limit_attempts -- where a SECURITY INVOKER admin RPC forced us to keep SELECT
-- for `authenticated` -- there is nothing to preserve. Revoke everything.
REVOKE ALL ON webhook_events FROM anon, authenticated;
GRANT ALL ON webhook_events TO service_role;
GRANT ALL ON payment_provider_config TO service_role;
GRANT ALL ON user_profiles TO service_role;
GRANT ALL ON auth_audit_logs TO service_role;
GRANT ALL ON products TO service_role;
GRANT ALL ON orders TO service_role;

-- ============================================================================
-- PART 8: SEED TEST USER (Primary)
-- ============================================================================
-- Creates: test@example.com. Its password is never written in this file (#1246): it comes from
-- the database setting app.test_user_password when one is set for the session
-- (SET app.test_user_password = '...'); otherwise it is a random value nobody knows, so the
-- account exists but cannot be signed in to until its password is set on purpose.
-- Email is already confirmed (bypasses verification requirement)
-- Note: User was deleted at start of script for idempotency
--
-- Local-profile caveat: this whole block is wrapped in a DO/EXCEPTION guard.
-- On Supabase Cloud it runs exactly as before -- nothing throws, the handler
-- never fires. On a fresh local initdb it soft-skips, because at this point
-- in the boot GoTrue has not yet connected and run its ~40 numbered runtime
-- migrations. Two things are missing that this INSERT needs:
--
--   (1) auth.users.email_confirmed_at and .email_change_token_new -- the base
--       image ships the original 2016-era column names (confirmed_at,
--       email_change_token). GoTrue's migrations rename/add these later.
--   (2) auth.identities -- the whole table. Zero hits for "identities" in the
--       base image's initdb.d/. GoTrue creates it on first connect.
--
-- Unlike the storage.buckets and auth.jwt() forward-fills elsewhere in this
-- file, forward-filling here would BREAK GoTrue: its numbered migrations are
-- tracked in auth.schema_migrations and have no IF NOT EXISTS guards, so a
-- pre-existing email_confirmed_at column or identities table makes GoTrue's
-- own ADD COLUMN / CREATE TABLE crash on 42701/42P07. The DO/EXCEPTION wrap
-- is the only shape that is a no-op in both directions.
--
-- Local seeding is handled post-boot by scripts/seed-test-users.ts via the
-- admin API, after GoTrue has migrated itself. Nothing is lost.

DO $seed_test_user$
DECLARE
  seed_password text := coalesce(
    nullif(current_setting('app.test_user_password', true), ''),
    gen_random_uuid()::text
  );
BEGIN
  -- Create the user in auth.users with confirmed email
  INSERT INTO auth.users (
    id,
    instance_id,
    email,
    encrypted_password,
    email_confirmed_at,
    created_at,
    updated_at,
    raw_app_meta_data,
    raw_user_meta_data,
    is_super_admin,
    role,
    aud,
    confirmation_token,
    recovery_token,
    email_change_token_new,
    email_change
  )
  VALUES (
    gen_random_uuid(),
    '00000000-0000-0000-0000-000000000000',
    'test@example.com',
    crypt(seed_password, gen_salt('bf')),  -- Hashed password using bcrypt
    now(),  -- Email already confirmed
    now(),
    now(),
    '{"provider":"email","providers":["email"]}',
    '{}',
    false,
    'authenticated',
    'authenticated',
    '',
    '',
    '',
    ''
  );

  -- Create identity record (required for Supabase Auth)
  INSERT INTO auth.identities (
    provider_id,
    id,
    user_id,
    identity_data,
    provider,
    last_sign_in_at,
    created_at,
    updated_at
  )
  SELECT
    id,
    gen_random_uuid(),
    id,
    jsonb_build_object('sub', id::text, 'email', email),
    'email',
    now(),
    now(),
    now()
  FROM auth.users
  WHERE email = 'test@example.com';

EXCEPTION
  WHEN undefined_column OR undefined_table THEN
    RAISE NOTICE
      'Skipping test-user seed (GoTrue has not migrated auth schema yet: %). '
      'On the local profile this is expected -- run scripts/seed-test-users.ts '
      'after the stack is healthy.', SQLERRM;
END
$seed_test_user$;

-- ============================================================================
-- PART 9: USER MESSAGING SYSTEM (PRP-023)
-- ============================================================================
-- End-to-end encrypted messaging with friend requests
-- Features: Zero-knowledge E2E encryption, real-time delivery, typing indicators
-- Tables: 6 (user_connections, conversations, messages, user_encryption_keys, conversation_keys, typing_indicators)

-- Table 1: user_connections (Friend requests)
CREATE TABLE IF NOT EXISTS user_connections (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  requester_id UUID NOT NULL REFERENCES user_profiles(id) ON DELETE CASCADE,
  addressee_id UUID NOT NULL REFERENCES user_profiles(id) ON DELETE CASCADE,
  status TEXT NOT NULL CHECK (status IN ('pending', 'accepted', 'blocked', 'declined')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT no_self_connection CHECK (requester_id != addressee_id),
  CONSTRAINT unique_connection UNIQUE (requester_id, addressee_id)
);

CREATE INDEX IF NOT EXISTS idx_user_connections_requester ON user_connections(requester_id, status);
CREATE INDEX IF NOT EXISTS idx_user_connections_addressee ON user_connections(addressee_id, status);
CREATE INDEX IF NOT EXISTS idx_user_connections_status ON user_connections(status);

ALTER TABLE user_connections ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can view own connections" ON user_connections;
CREATE POLICY "Users can view own connections" ON user_connections
  FOR SELECT USING (auth.uid() = requester_id OR auth.uid() = addressee_id);

-- #1059 residual: a connection you grant YOURSELF is not consent.
--
-- This used to constrain `requester_id` and nothing else, so `status` was free and
-- the column CHECK below permits 'accepted' directly. Any authenticated user could
-- therefore insert their own ACCEPTED connection to a stranger. That matters far
-- beyond this table: the group-seat rule, "Users can create conversations with
-- connections", and the C30 block rule all read an accepted row here and treat it
-- as proof that two people agreed. One of them agreeing to themselves defeats all
-- three. Demonstrated against a local stack built from this file, then closed here.
--
-- A user may only ever ASK. Moving to 'accepted' is the addressee's privilege, and
-- that is already the only thing "Addressee can update connection status" permits.
--
-- WHY A POLICY AND NOT A TABLE CHECK. `service_role` bypasses RLS but NOT a table
-- constraint, and ten test files seat `status: 'accepted'` directly through the
-- service client to build fixtures. A CHECK would break every one of them while
-- buying nothing an RLS policy does not already give against a real caller.
DROP POLICY IF EXISTS "Users can create friend requests" ON user_connections;
CREATE POLICY "Users can create friend requests" ON user_connections
  FOR INSERT TO authenticated
  WITH CHECK (auth.uid() = requester_id AND status = 'pending');

DROP POLICY IF EXISTS "Addressee can update connection status" ON user_connections;
CREATE POLICY "Addressee can update connection status" ON user_connections
  FOR UPDATE USING (auth.uid() = addressee_id) WITH CHECK (auth.uid() = addressee_id);

DROP POLICY IF EXISTS "Users can delete own sent requests" ON user_connections;
CREATE POLICY "Users can delete own sent requests" ON user_connections
  FOR DELETE USING (auth.uid() = requester_id AND status = 'pending');

COMMENT ON TABLE user_connections IS 'Friend request management with status tracking';

-- Table 2: conversations (1-to-1 chats)
CREATE TABLE IF NOT EXISTS conversations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  participant_1_id UUID NOT NULL REFERENCES user_profiles(id) ON DELETE CASCADE,
  participant_2_id UUID NOT NULL REFERENCES user_profiles(id) ON DELETE CASCADE,
  last_message_at TIMESTAMPTZ,
  archived_by_participant_1 BOOLEAN NOT NULL DEFAULT FALSE,
  archived_by_participant_2 BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT no_self_conversation CHECK (participant_1_id != participant_2_id),
  CONSTRAINT canonical_ordering CHECK (participant_1_id < participant_2_id),
  CONSTRAINT unique_conversation UNIQUE (participant_1_id, participant_2_id)
);

CREATE INDEX IF NOT EXISTS idx_conversations_participant_1 ON conversations(participant_1_id);
CREATE INDEX IF NOT EXISTS idx_conversations_participant_2 ON conversations(participant_2_id);
CREATE INDEX IF NOT EXISTS idx_conversations_last_message ON conversations(last_message_at DESC);
CREATE INDEX IF NOT EXISTS idx_conversations_archived ON conversations(participant_1_id, archived_by_participant_1, participant_2_id, archived_by_participant_2);

ALTER TABLE conversations ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can view own conversations" ON conversations;
CREATE POLICY "Users can view own conversations" ON conversations
  FOR SELECT USING (auth.uid() = participant_1_id OR auth.uid() = participant_2_id);

DROP POLICY IF EXISTS "Users can create conversations with connections" ON conversations;
CREATE POLICY "Users can create conversations with connections" ON conversations
  FOR INSERT WITH CHECK (
    (auth.uid() = participant_1_id OR auth.uid() = participant_2_id) AND
    EXISTS (
      SELECT 1 FROM user_connections
      WHERE status = 'accepted' AND (
        (requester_id = participant_1_id AND addressee_id = participant_2_id) OR
        (requester_id = participant_2_id AND addressee_id = participant_1_id)
      )
    )
  );

-- Admin can create conversations with any user (Feature 002 - welcome messages)
DROP POLICY IF EXISTS "Admin can create any conversation" ON conversations;
CREATE POLICY "Admin can create any conversation" ON conversations
  FOR INSERT WITH CHECK (
    auth.uid() = '00000000-0000-0000-0000-000000000001'::uuid
  );

-- Users can create conversations with admin for welcome messages (Feature 004)
-- This allows the client-side welcome service to create the conversation
DROP POLICY IF EXISTS "Users can create conversation with admin" ON conversations;
CREATE POLICY "Users can create conversation with admin" ON conversations
  FOR INSERT WITH CHECK (
    (auth.uid() = participant_1_id OR auth.uid() = participant_2_id) AND
    (participant_1_id = '00000000-0000-0000-0000-000000000001'::uuid OR
     participant_2_id = '00000000-0000-0000-0000-000000000001'::uuid)
  );

DROP POLICY IF EXISTS "System can update last_message_at" ON conversations;
CREATE POLICY "System can update last_message_at" ON conversations
  FOR UPDATE TO service_role USING (true);

-- Allow users to archive/unarchive their own conversations
DROP POLICY IF EXISTS "Users can update own conversation archive status" ON conversations;
CREATE POLICY "Users can update own conversation archive status" ON conversations
  FOR UPDATE USING (auth.uid() = participant_1_id OR auth.uid() = participant_2_id)
  WITH CHECK (auth.uid() = participant_1_id OR auth.uid() = participant_2_id);

COMMENT ON TABLE conversations IS '1-to-1 conversations with canonical ordering';

-- Table 3: messages (Encrypted content)
CREATE TABLE IF NOT EXISTS messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id UUID NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  sender_id UUID NOT NULL REFERENCES user_profiles(id) ON DELETE CASCADE,
  encrypted_content TEXT NOT NULL,
  initialization_vector TEXT NOT NULL,
  sequence_number BIGINT NOT NULL,
  deleted BOOLEAN NOT NULL DEFAULT false,
  edited BOOLEAN NOT NULL DEFAULT false,
  edited_at TIMESTAMPTZ,
  delivered_at TIMESTAMPTZ,
  read_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- Note: sender_is_participant validation enforced by RLS policy, not CHECK constraint
  -- (PostgreSQL doesn't allow subqueries in CHECK constraints)
  CONSTRAINT unique_sequence UNIQUE (conversation_id, sequence_number)
);

CREATE INDEX IF NOT EXISTS idx_messages_conversation ON messages(conversation_id, sequence_number DESC);
CREATE INDEX IF NOT EXISTS idx_messages_sender ON messages(sender_id);
CREATE INDEX IF NOT EXISTS idx_messages_created_at ON messages(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_messages_unread ON messages(read_at) WHERE read_at IS NULL;

-- #245: exactly-once delivery for the offline queue. A message queued offline is
-- flushed on reconnect; because the queued row carried no server-visible dedupe
-- key, every reconnect (online / visibilitychange / focus / poll / mount, and
-- any flush that inserted server-side but died before writing synced:1 locally)
-- re-inserted a fresh row → the recipient saw the message 2-3×. The client
-- already mints a stable UUID at enqueue; carry it as client_generated_id and
-- make the flush an upsert(onConflict=client_generated_id, ignoreDuplicates) so
-- a replay is a no-op. A PLAIN (non-partial) unique index: Postgres treats NULLs
-- as distinct, so the many live sends that leave client_generated_id NULL all
-- coexist, while non-NULL keys dedupe. (A PARTIAL index would NOT work — an
-- `ON CONFLICT (client_generated_id)` inference can't match a partial index's
-- predicate, so supabase-js's upsert(onConflict) would error 42P10.)
ALTER TABLE messages ADD COLUMN IF NOT EXISTS client_generated_id UUID;
CREATE UNIQUE INDEX IF NOT EXISTS uniq_messages_client_generated_id
  ON messages(client_generated_id);
COMMENT ON COLUMN messages.client_generated_id IS
  'Client-minted idempotency key for offline-queue replays (#245); NULL for live sends. Deduped by uniq_messages_client_generated_id.';

ALTER TABLE messages ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can view messages in own conversations" ON messages;
CREATE POLICY "Users can view messages in own conversations" ON messages
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM conversations
      WHERE conversations.id = messages.conversation_id AND (
        conversations.participant_1_id = auth.uid() OR
        conversations.participant_2_id = auth.uid()
      )
    )
  );

DROP POLICY IF EXISTS "Users can send messages to own conversations" ON messages;
CREATE POLICY "Users can send messages to own conversations" ON messages
  FOR INSERT WITH CHECK (
    sender_id = auth.uid() AND
    EXISTS (
      SELECT 1 FROM conversations
      WHERE conversations.id = conversation_id AND (
        conversations.participant_1_id = auth.uid() OR
        conversations.participant_2_id = auth.uid()
      )
    )
  );

-- Users can insert welcome messages from admin (Feature 004)
-- Allows client-side welcome service to insert message with sender_id = admin
-- Only allowed in conversations where user is a participant with admin
DROP POLICY IF EXISTS "Users can insert welcome message from admin" ON messages;
CREATE POLICY "Users can insert welcome message from admin" ON messages
  FOR INSERT WITH CHECK (
    sender_id = '00000000-0000-0000-0000-000000000001'::uuid AND
    EXISTS (
      SELECT 1 FROM conversations
      WHERE conversations.id = conversation_id AND (
        (conversations.participant_1_id = auth.uid() AND
         conversations.participant_2_id = '00000000-0000-0000-0000-000000000001'::uuid) OR
        (conversations.participant_2_id = auth.uid() AND
         conversations.participant_1_id = '00000000-0000-0000-0000-000000000001'::uuid)
      )
    )
  );

DROP POLICY IF EXISTS "Users can edit own messages" ON messages;
CREATE POLICY "Users can edit own messages" ON messages
  FOR UPDATE USING (sender_id = auth.uid())
  WITH CHECK (sender_id = auth.uid() AND created_at > now() - INTERVAL '15 minutes');

-- Allow recipients to mark messages as read (update read_at field)
-- This is separate from edit policy because recipients need to update messages they didn't send
DROP POLICY IF EXISTS "Recipients can mark messages as read" ON messages;
CREATE POLICY "Recipients can mark messages as read" ON messages
  FOR UPDATE USING (
    EXISTS (
      SELECT 1 FROM conversations
      WHERE conversations.id = messages.conversation_id AND (
        conversations.participant_1_id = auth.uid() OR
        conversations.participant_2_id = auth.uid()
      )
    )
    AND sender_id != auth.uid()
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM conversations
      WHERE conversations.id = messages.conversation_id AND (
        conversations.participant_1_id = auth.uid() OR
        conversations.participant_2_id = auth.uid()
      )
    )
    AND sender_id != auth.uid()
  );

DROP POLICY IF EXISTS "Users cannot delete messages" ON messages;
CREATE POLICY "Users cannot delete messages" ON messages
  FOR DELETE USING (false);

-- Admin dashboard read-only policies for the three messaging tables. These
-- belong semantically with the other admin policies up in PART 7 (~line 608)
-- but can't live there: user_connections / conversations / messages are
-- forward references until this point. On Cloud nobody noticed because the
-- tables persist across re-runs; on a fresh local initdb this was crash #3.
DROP POLICY IF EXISTS "Admin can view all connections" ON user_connections;
CREATE POLICY "Admin can view all connections" ON user_connections
  FOR SELECT USING (
    is_admin()  -- #240: live column authority (was: JWT claim, which could drift/linger)
  );

DROP POLICY IF EXISTS "Admin can view conversation metadata" ON conversations;
CREATE POLICY "Admin can view conversation metadata" ON conversations
  FOR SELECT USING (
    is_admin()  -- #240: live column authority (was: JWT claim, which could drift/linger)
  );

DROP POLICY IF EXISTS "Admin can view message metadata" ON messages;
CREATE POLICY "Admin can view message metadata" ON messages
  FOR SELECT USING (
    is_admin()  -- #240: live column authority (was: JWT claim, which could drift/linger)
  );

COMMENT ON TABLE messages IS 'E2E encrypted messages with 15-minute edit window';

-- Table 4: user_encryption_keys (Public ECDH keys + password-derived salt)
-- encryption_salt: Base64-encoded 16-byte Argon2 salt for password-derived keys
-- NULL salt indicates legacy random-generated keys requiring migration (Feature 032)
CREATE TABLE IF NOT EXISTS user_encryption_keys (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES user_profiles(id) ON DELETE CASCADE,
  public_key JSONB NOT NULL,
  encryption_salt TEXT, -- Base64 Argon2 salt (NULL = legacy keys)
  device_id TEXT,
  expires_at TIMESTAMPTZ,
  revoked BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT unique_user_device UNIQUE (user_id, device_id)
);

CREATE INDEX IF NOT EXISTS idx_user_encryption_keys_user ON user_encryption_keys(user_id);
CREATE INDEX IF NOT EXISTS idx_user_encryption_keys_active ON user_encryption_keys(user_id, revoked, expires_at)
  WHERE revoked = false;
CREATE INDEX IF NOT EXISTS idx_user_encryption_keys_salt ON user_encryption_keys(user_id)
  WHERE encryption_salt IS NOT NULL;

ALTER TABLE user_encryption_keys ENABLE ROW LEVEL SECURITY;

-- TO authenticated, and renamed to stop saying "Anyone" (#1039). This policy was
-- written when the table held nothing but public ECDH keys, which are meant to be
-- readable -- that is what a public key is for. `encryption_salt` was added to the
-- same table later, and the policy was never revisited, so `USING (true)` with no
-- role kept handing out every user's Argon2 KDF salt beside their public key to
-- UNAUTHENTICATED callers. Confirmed live over the REST API with the publishable
-- key before this landed: HTTP 200, four rows, three non-null salts.
--
-- Why the pair together is worse than either alone: key-service.ts derives the
-- keypair from password + salt, so salt + public key is an offline oracle -- guess
-- a password, re-derive, compare to the published public key. Normally an attacker
-- cannot test a password guess offline at all.
--
-- This closes the anonymous half. Any AUTHENTICATED user can still read every
-- other user's salt, which is the same oracle with a sign-up in front of it; that
-- needs column-scoped grants plus an own-row accessor and a client change, and is
-- filed separately rather than bundled into a security fix that must stay small
-- and obviously correct.
DROP POLICY IF EXISTS "Anyone can view public keys" ON user_encryption_keys;
DROP POLICY IF EXISTS "Authenticated users can view public keys" ON user_encryption_keys;
CREATE POLICY "Authenticated users can view public keys" ON user_encryption_keys
  FOR SELECT TO authenticated USING (true);

DROP POLICY IF EXISTS "Users can create own keys" ON user_encryption_keys;
CREATE POLICY "Users can create own keys" ON user_encryption_keys
  FOR INSERT WITH CHECK (user_id = auth.uid());

DROP POLICY IF EXISTS "Users can revoke own keys" ON user_encryption_keys;
CREATE POLICY "Users can revoke own keys" ON user_encryption_keys
  FOR UPDATE USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());

DROP POLICY IF EXISTS "Users cannot delete keys" ON user_encryption_keys;
CREATE POLICY "Users cannot delete keys" ON user_encryption_keys
  FOR DELETE USING (false);

COMMENT ON TABLE user_encryption_keys IS 'Public ECDH keys - private keys NEVER in database';

-- Table 5: conversation_keys (Encrypted shared secrets)
CREATE TABLE IF NOT EXISTS conversation_keys (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id UUID NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  encrypted_shared_secret TEXT NOT NULL,
  key_version INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT unique_conversation_user_version UNIQUE (conversation_id, user_id, key_version)
);

CREATE INDEX IF NOT EXISTS idx_conversation_keys_conversation ON conversation_keys(conversation_id);
CREATE INDEX IF NOT EXISTS idx_conversation_keys_user ON conversation_keys(user_id);

ALTER TABLE conversation_keys ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can view own conversation keys" ON conversation_keys;
CREATE POLICY "Users can view own conversation keys" ON conversation_keys
  FOR SELECT USING (user_id = auth.uid());

DROP POLICY IF EXISTS "Users can create conversation keys" ON conversation_keys;
CREATE POLICY "Users can create conversation keys" ON conversation_keys
  FOR INSERT WITH CHECK (
    user_id = auth.uid() AND
    EXISTS (
      SELECT 1 FROM conversations
      WHERE conversations.id = conversation_id AND (
        conversations.participant_1_id = auth.uid() OR
        conversations.participant_2_id = auth.uid()
      )
    )
  );

DROP POLICY IF EXISTS "Users cannot update keys" ON conversation_keys;
CREATE POLICY "Users cannot update keys" ON conversation_keys
  FOR UPDATE USING (false);

DROP POLICY IF EXISTS "Users cannot delete keys" ON conversation_keys;
CREATE POLICY "Users cannot delete keys" ON conversation_keys
  FOR DELETE USING (false);

COMMENT ON TABLE conversation_keys IS 'Immutable encrypted shared secrets';

-- Table 6: typing_indicators (Real-time typing status)
CREATE TABLE IF NOT EXISTS typing_indicators (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id UUID NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES user_profiles(id) ON DELETE CASCADE,
  is_typing BOOLEAN NOT NULL DEFAULT true,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT unique_conversation_user UNIQUE (conversation_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_typing_indicators_conversation ON typing_indicators(conversation_id, updated_at DESC);

ALTER TABLE typing_indicators ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can view typing in own conversations" ON typing_indicators;
CREATE POLICY "Users can view typing in own conversations" ON typing_indicators
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM conversations
      WHERE conversations.id = typing_indicators.conversation_id AND (
        conversations.participant_1_id = auth.uid() OR
        conversations.participant_2_id = auth.uid()
      )
    )
  );

DROP POLICY IF EXISTS "Users can insert own typing status" ON typing_indicators;
CREATE POLICY "Users can insert own typing status" ON typing_indicators
  FOR INSERT WITH CHECK (user_id = auth.uid());

DROP POLICY IF EXISTS "Users can update own typing status" ON typing_indicators;
CREATE POLICY "Users can update own typing status" ON typing_indicators
  FOR UPDATE USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());

DROP POLICY IF EXISTS "System can clean up old indicators" ON typing_indicators;
CREATE POLICY "System can clean up old indicators" ON typing_indicators
  FOR DELETE TO service_role USING (updated_at < now() - INTERVAL '5 seconds');

COMMENT ON TABLE typing_indicators IS 'Real-time typing with auto-expire after 5 seconds';

-- Messaging Triggers
CREATE OR REPLACE FUNCTION update_conversation_timestamp()
RETURNS TRIGGER SECURITY DEFINER SET search_path = public LANGUAGE plpgsql AS $$
BEGIN
  UPDATE conversations SET last_message_at = NEW.created_at WHERE id = NEW.conversation_id;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_message_inserted ON messages;
CREATE TRIGGER on_message_inserted
  AFTER INSERT ON messages
  FOR EACH ROW EXECUTE FUNCTION update_conversation_timestamp();

CREATE OR REPLACE FUNCTION assign_sequence_number()
RETURNS TRIGGER SECURITY DEFINER SET search_path = public LANGUAGE plpgsql AS $$
DECLARE next_seq BIGINT;
BEGIN
  -- #244: serialize sequence assignment PER CONVERSATION. The plain MAX+1 below
  -- is a read-modify-write: two concurrent inserts into the same conversation
  -- both read the same MAX, compute the same next_seq, and the loser violates
  -- unique_sequence (23505) — the message is dropped, and a client retry just
  -- re-enters this same race. A transaction-scoped advisory lock keyed on the
  -- conversation makes the MAX+1 atomic: the second insert BLOCKS (not errors)
  -- until the first commits, then reads the now-correct MAX. Auto-released at
  -- COMMIT/ROLLBACK — no unlock bookkeeping, no leak on error.
  --
  -- Key: two int4s carved from the conversation UUID's hex, using the
  -- pg_advisory_xact_lock(int4,int4) overload (a distinct lock space from the
  -- single-bigint form). Effective entropy ~60 bits (a UUID-v4 has a fixed
  -- version nibble inside the first 16 hex chars) — a cross-conversation key
  -- collision only makes two UNRELATED conversations briefly serialize (benign,
  -- vanishingly rare: ~C^2/2^61), never a wrong sequence. Only same-conversation
  -- inserts actually contend, which is exactly what we want.
  PERFORM pg_advisory_xact_lock(
    ('x' || substr(replace(NEW.conversation_id::text, '-', ''), 1, 8))::bit(32)::int,
    ('x' || substr(replace(NEW.conversation_id::text, '-', ''), 9, 8))::bit(32)::int
  );

  SELECT COALESCE(MAX(sequence_number), 0) + 1 INTO next_seq
  FROM messages WHERE conversation_id = NEW.conversation_id;
  NEW.sequence_number := next_seq;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS before_message_insert ON messages;
CREATE TRIGGER before_message_insert
  BEFORE INSERT ON messages
  FOR EACH ROW EXECUTE FUNCTION assign_sequence_number();

COMMENT ON FUNCTION update_conversation_timestamp() IS 'Auto-update conversation.last_message_at';
COMMENT ON FUNCTION assign_sequence_number() IS 'Auto-increment message sequence numbers';

-- ============================================================================
-- #281: Column-level UPDATE guard on public.messages (BEFORE UPDATE row trigger)
-- ----------------------------------------------------------------------------
-- RLS gates ROWS, not COLUMNS. The two permissive UPDATE policies on messages
-- ("Users can edit own messages" + "Recipients can mark messages as read")
-- OR-combine, and authenticated/anon hold table-level UPDATE with no column
-- grants. So a non-sender participant who satisfies the mark-read policy could
-- rewrite ANY column (ciphertext, IV, key_version, edited, deleted) — forging
-- another user's message. Reproduced live with a raw anon client (#281). This
-- trigger enforces the column-level contract RLS structurally cannot express;
-- the two RLS policies stay unchanged (they still gate rows + the 15-min edit
-- window in "Users can edit own messages" WITH CHECK — do NOT delete them).
--
-- EXEMPTION (verified live): auth.uid()/auth.role() read the request.jwt.claims
-- GUC, which SURVIVES unchanged into a SECURITY DEFINER body — DEFINER swaps the
-- executing ROLE, not the request GUC. So an authenticated end-user ALWAYS has a
-- non-null uid here; "auth.uid() IS NULL" alone is NOT a system-context signal.
-- We exempt ONLY when uid IS NULL *and* the role is a trusted service/system role
-- (or absent) — a combination reachable solely by service_role and no-JWT admin
-- contexts, never by an authenticated or anon attacker (who always carries a sub,
-- so a forged "role":"service_role" claim can never reach the early return).
--
-- Idempotent (CREATE OR REPLACE FUNCTION + DROP TRIGGER IF EXISTS + CREATE
-- TRIGGER); mirrors the assign_sequence_number() house pattern.
-- ============================================================================
CREATE OR REPLACE FUNCTION enforce_message_update_columns()
RETURNS TRIGGER
SECURITY DEFINER
SET search_path = public
LANGUAGE plpgsql
AS $$
DECLARE
  v_uid  uuid := auth.uid();   -- JWT sub; NULL only when no sub claim is present
  v_role text := auth.role();  -- JWT role; NULL when no role claim is present
BEGIN
  -- Privileged/system contexts bypass RLS entirely; let them bypass this guard
  -- too. Requires BOTH a NULL uid AND a trusted role (or no role) so a real
  -- end-user who forges "role":"service_role" (still carrying their sub) can
  -- NEVER reach this early return.
  IF v_uid IS NULL
     AND (v_role IS NULL
          OR v_role IN ('service_role', 'supabase_admin', 'supabase_auth_admin', 'postgres'))
  THEN
    RETURN NEW;
  END IF;

  -- Structurally-immutable columns: NO end-user (sender OR recipient) may ever
  -- change these. IS DISTINCT FROM is NULL-safe. No legit app UPDATE writes them.
  IF NEW.id                  IS DISTINCT FROM OLD.id
     OR NEW.conversation_id     IS DISTINCT FROM OLD.conversation_id
     OR NEW.sender_id           IS DISTINCT FROM OLD.sender_id
     OR NEW.created_at          IS DISTINCT FROM OLD.created_at
     OR NEW.sequence_number     IS DISTINCT FROM OLD.sequence_number
     OR NEW.client_generated_id IS DISTINCT FROM OLD.client_generated_id
     OR NEW.is_system_message   IS DISTINCT FROM OLD.is_system_message
     OR NEW.system_message_type IS DISTINCT FROM OLD.system_message_type
  THEN
    RAISE EXCEPTION
      'messages: immutable column changed (id/conversation_id/sender_id/created_at/sequence_number/client_generated_id/system flags)'
      USING ERRCODE = '42501'; -- insufficient_privilege
  END IF;

  -- SENDER path: may change content columns. The 15-minute window (C10) stays
  -- enforced by the unchanged "Users can edit own messages" WITH CHECK.
  IF v_uid = OLD.sender_id THEN
    RETURN NEW;
  END IF;

  -- NON-SENDER (recipient) path: may change ONLY read_at and/or delivered_at.
  IF NEW.encrypted_content       IS DISTINCT FROM OLD.encrypted_content
     OR NEW.initialization_vector IS DISTINCT FROM OLD.initialization_vector
     OR NEW.key_version           IS DISTINCT FROM OLD.key_version
     OR NEW.edited                IS DISTINCT FROM OLD.edited
     OR NEW.edited_at             IS DISTINCT FROM OLD.edited_at
     OR NEW.deleted               IS DISTINCT FROM OLD.deleted
  THEN
    RAISE EXCEPTION
      'messages: non-sender may update only read_at/delivered_at (#281)'
      USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$$;

COMMENT ON FUNCTION enforce_message_update_columns() IS
  '#281: column-level UPDATE guard. RLS gates rows not columns and the two permissive UPDATE policies OR-combine, so a non-sender participant could rewrite ciphertext. Non-senders may change only read_at/delivered_at; nobody may change immutable id/conversation_id/sender_id/created_at/sequence_number/client_generated_id/system flags; exempt only when auth.uid() IS NULL AND role is service/admin (never an authenticated or anon attacker, since they always carry a JWT sub).';

DROP TRIGGER IF EXISTS before_message_update_column_guard ON messages;
CREATE TRIGGER before_message_update_column_guard
  BEFORE UPDATE ON messages
  FOR EACH ROW EXECUTE FUNCTION enforce_message_update_columns();

-- Grant permissions for messaging tables
--
-- THE REVOKE IS THE LOAD-BEARING LINE (#1039 pattern). `pg_default_acl` already
-- handed `anon` all seven privileges on every table in `public`, and PostgREST
-- serves the schema — so a GRANT naming only `authenticated` never narrowed
-- anything. Measured on production: `anon` held DELETE, INSERT, REFERENCES,
-- SELECT, TRIGGER, TRUNCATE and UPDATE on this table. Nothing anonymous has any
-- business writing a social graph.
-- #1059 residual, third route. Closing the INSERT path above was not enough: the
-- UPDATE policy "Addressee can update connection status" checks only that the
-- addressee is still you. It pins neither `requester_id` nor `status`, and with
-- UPDATE held on every column the addressee of ANY row could rewrite
-- `requester_id` to a victim and set `status` to 'accepted' — regenerating the
-- exact consent record the INSERT rule was just taught to demand. Getting a row
-- to own costs one throwaway account sending you an ordinary friend request.
-- Demonstrated against a local stack built from this file, then closed here.
--
-- Same instrument as conversation_members: a COLUMN GRANT. `status` is the only
-- column any legitimate flow writes (connection-service.ts builds `updateData`
-- with `status` alone), so withholding the rest costs the product nothing and
-- makes the identities in a connection row immutable once written.
REVOKE ALL ON user_connections FROM anon, authenticated;
GRANT SELECT, INSERT, DELETE ON user_connections TO authenticated;
GRANT UPDATE (status) ON user_connections TO authenticated;
GRANT ALL ON user_connections TO service_role;
-- `authenticated` is granted further down, narrowed to columns, once
-- `group_name` and `current_key_version` exist (#1059 route 4). Granting ALL here
-- too made this file declare two different intents for the same role: the runtime
-- order still produced the narrow grant, but `derive-intended-schema.mjs` reads the
-- file statically and expected ALL, so the drift gate reported production as
-- NARROWER than intent. It was right — the file was the thing that was wrong.
GRANT ALL ON conversations TO service_role;
-- #1039 pattern: `anon` held all seven privileges here by platform default and
-- the file never said otherwise. Nothing anonymous writes messages; RLS refuses
-- it anyway, and a grant it does not need is a grant nobody audits.
REVOKE ALL ON messages FROM anon;
-- ── #1040: the salt is a per-user secret; the public key is not ─────────────
--
-- #1039 closed the ANONYMOUS half of this and said the rest was filed separately.
-- This is the rest.
--
-- The SELECT policy above is `TO authenticated USING (true)` deliberately: ECDH
-- needs the peer's public key, which is what a public key is for. But RLS gates
-- ROWS, not COLUMNS, so every signed-in user could still read every other user's
-- `encryption_salt` -- the same offline password oracle #1039 describes, with a
-- sign-up in front of it. key-service.ts derives the keypair from
-- Argon2id(password, salt), so the salt beside the row's own published public_key
-- lets an attacker test password guesses OFFLINE, which is otherwise impossible.
--
-- NO ROW POLICY CAN FIX THIS. The only thing that can separate `public_key` (must
-- be readable by peers) from `encryption_salt` (must not) ON THE SAME ROW is a
-- column grant -- the `user_profiles`/`is_admin` pattern from #1029.
--
-- THE REVOKE IS THE LOAD-BEARING LINE (#897, #1039). pg_default_acl already handed
-- both roles all seven privileges; a narrower GRANT on top of a wider one changes
-- nothing, and everything below would be decoration.
REVOKE ALL ON public.user_encryption_keys FROM anon, authenticated;

-- Readable by any signed-in user, because a public-key directory has to be.
-- `encryption_salt`, `device_id` and `expires_at` appear in NO select grant, and a
-- column list is DENY BY DEFAULT for columns added later too.
--
-- Every column below is here because a query names it, and a column named in a
-- WHERE or ORDER BY needs SELECT on it exactly as a select-list reference does --
-- measured, not assumed: as `authenticated`, `WHERE is_admin = false`,
-- `WHERE is_admin IS NOT NULL` and `ORDER BY is_admin` on the column-scoped
-- user_profiles all fail with 42501 while `SELECT count(id)` succeeds.
--   id          hasKeys / hasKeysForUser select it
--   user_id     every .eq('user_id', ...), and the policies' own expressions
--   public_key  getUserPublicKey / getUserPublicKeyAt / welcome-service / group-service
--   revoked     every .eq('revoked', false)
--   created_at  .order('created_at') and getUserPublicKeyAt's .lte()
GRANT SELECT (
  id, user_id, public_key, revoked, created_at
) ON public.user_encryption_keys TO authenticated;

-- INSERT SURVIVES ON THE SALT AND SELECT DOES NOT. Column privileges are
-- per-privilege-type, so `GRANT INSERT (encryption_salt)` without
-- `GRANT SELECT (encryption_salt)` is expressible, and is exactly what this needs:
-- initializeKeys() and rotateKeys() write the caller's own salt, and nothing --
-- not even its owner -- reads it back off the table. `id` and `created_at` are
-- omitted so nothing backdates a key row.
GRANT INSERT (
  user_id, public_key, encryption_salt, device_id, expires_at, revoked
) ON public.user_encryption_keys TO authenticated;

-- Only the revocation flag. rotateKeys() and revokeKeys() set it; nothing else in
-- the app updates this table. Deliberately NOT `encryption_salt`: a rotation
-- writes a NEW row, so no path overwrites a salt in place, and withholding UPDATE
-- there means a stolen session cannot silently re-point an account's KDF.
GRANT UPDATE (revoked) ON public.user_encryption_keys TO authenticated;

-- service_role bypasses RLS and needs the whole row: the E2E fixtures and seeders
-- read the salt through it and are unaffected by everything above.
GRANT ALL ON public.user_encryption_keys TO service_role;

COMMENT ON COLUMN public.user_encryption_keys.encryption_salt IS
  '#1040: per-user Argon2id salt. NOT selectable by `authenticated` -- beside the row''s own public_key it is an offline password oracle. Own-row reads go through get_own_encryption_key(); service_role reads the column directly.';

-- ── #1040: the caller's OWN key row, salt included ──────────────────────────
--
-- IS THIS THE BANNED "SECURITY DEFINER TO BYPASS RLS" HACK? No, and the
-- distinction is the design. This function reaches no ROW the caller could not
-- already read -- the SELECT policy on this table is USING (true) for
-- authenticated, so every row is already visible to them. What it supplies is the
-- one thing a column ACL structurally cannot express: column privileges are
-- TABLE-WIDE and have no "own row" dimension. The banned hack is a definer
-- function standing in for a row policy nobody wanted to write correctly; here
-- there is no row policy that could do this job, which is exactly why is_admin()
-- exists for the withheld user_profiles.is_admin column (#1029).
--
-- ZERO ARGUMENTS, deliberately. The only user it can describe is auth.uid(), so
-- there is no parameter to pass someone else's id to. #1029 is the cautionary
-- tale: is_admin(check_user_id) had a caller passing the id explicitly, which
-- silently skipped the DEFAULT auth.uid() the refusal depended on.
--
-- The counts ride along so needsMigration() need not filter on the withheld
-- column: `.not('encryption_salt','is',null)` requires SELECT on it just as a
-- select-list reference does (measured: WHERE, IS NOT NULL and ORDER BY on a
-- withheld column all raise 42501).
CREATE OR REPLACE FUNCTION public.get_own_encryption_key()
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  uid          UUID := auth.uid();
  newest       public.user_encryption_keys%ROWTYPE;
  active_count BIGINT;
  salted_count BIGINT;
BEGIN
  -- RAISE, never return an empty object. A missing salt in this app degrades to
  -- "no keys yet", the UI reads that as a new user and offers to initialize, and
  -- initializing OVERWRITES the keypair and permanently orphans every message
  -- already encrypted to the old one. Silence is the dangerous answer here.
  IF uid IS NULL THEN
    RAISE EXCEPTION 'get_own_encryption_key(): no authenticated caller'
      USING ERRCODE = '28000';
  END IF;

  SELECT count(*), count(k.encryption_salt)
    INTO active_count, salted_count
    FROM public.user_encryption_keys k
   WHERE k.user_id = uid AND k.revoked = false;

  SELECT k.* INTO newest
    FROM public.user_encryption_keys k
   WHERE k.user_id = uid AND k.revoked = false
   ORDER BY k.created_at DESC
   LIMIT 1;

  RETURN jsonb_build_object(
    'key_id',           newest.id,
    'public_key',       newest.public_key,
    'encryption_salt',  newest.encryption_salt,
    'created_at',       newest.created_at,
    'active_key_count', active_count,
    'salted_key_count', salted_count
  );
END;
$$;

-- CREATE FUNCTION grants EXECUTE to PUBLIC by default — AND, on Supabase, the platform's
-- default ACL grants anon and authenticated by NAME, so `FROM PUBLIC` alone removes nothing
-- they hold (#1245, measured on a fresh stack and on production: anon kept EXECUTE on every
-- function that relied on it). Name the roles. The function RAISEs for an anonymous caller
-- anyway; this makes the grant say what is meant.
REVOKE ALL ON FUNCTION public.get_own_encryption_key() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_own_encryption_key() TO authenticated;
-- #1073, table 3 of 10 -- and the first one that was NOT latent.
--
-- This table is documented 'Immutable encrypted shared secrets' and carries
-- `FOR UPDATE USING (false)` and `FOR DELETE USING (false)`. It was then granted
-- ALL, which includes TRUNCATE -- and **RLS DOES NOT APPLY TO TRUNCATE**. Proven on
-- production in a rolled-back transaction: an ordinary signed-in user ran
-- `TRUNCATE conversation_keys` and it SUCCEEDED. The two `USING (false)` policies
-- that look like the protection here do not participate in that statement at all.
--
-- So the immutability was policy-deep and one statement from being undone. It is
-- structural now: the privilege simply is not held, and a grant is checked before
-- any policy runs.
--
-- WHAT authenticated ACTUALLY NEEDS is exactly the two permissive policies, no more:
-- `Users can view own conversation keys` (SELECT) and `Users can create conversation
-- keys` (INSERT). There is no client query against this table at all today -- only a
-- generated row type -- so this is the narrowest grant that keeps the declared policy
-- surface reachable rather than the narrowest that keeps current code working.
--
-- anon gets nothing: every policy here is scoped to a participant, which an anonymous
-- session can never be.
REVOKE ALL ON conversation_keys FROM anon, authenticated;
GRANT SELECT, INSERT ON conversation_keys TO authenticated;
GRANT ALL ON conversation_keys TO service_role;

-- #1073, table 10 of 10. Unlike the other nine this line is not silence -- it is an
-- explicit `GRANT ALL`, which is wider than this table's own policies. Three policies
-- are scoped to a user (`view typing in own conversations`, `insert own typing status`,
-- `update own typing status`) and the fourth, `System can clean up old indicators`, is
-- DELETE and says `TO service_role`. So GRANT ALL handed `authenticated` a DELETE the
-- policy set deliberately withholds, plus TRUNCATE -- which RLS does not gate at all,
-- making the table emptiable by any signed-in user, and by `anon` through the default
-- ACL on top.
--
-- The kept set follows the rule the conversation_keys block above states: the narrowest
-- grant that keeps the DECLARED POLICY SURFACE reachable, not the narrowest that keeps
-- current code working. Nothing in src/ touches this table -- MessageThread.tsx:438
-- drives the indicator from a prop, and the only writers are the seed and reset scripts,
-- which hold the service-role key -- so a full revoke would also have worked today and
-- would have quietly deleted the feature's declared surface.
REVOKE ALL ON typing_indicators FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON typing_indicators TO authenticated;
GRANT ALL ON typing_indicators TO service_role;

-- ── Least-privilege role for the .NET messaging backend (#321) ──────────────
-- The ASP.NET Core backend (dotnet-messaging/) must connect as a NON-superuser,
-- NON-owner role so RLS + the #281 column-guard trigger apply as a live backstop
-- behind its C# checks (the postgres superuser/owner bypasses both, which is why
-- the C# checks were previously the sole guard). Per request it runs
-- `SET LOCAL ROLE authenticated` + sets request.jwt.claims (the PostgREST model),
-- so auth.uid() resolves in-DB and the participant-scoped RLS policies + the
-- trigger enforce. It is granted ONLY `authenticated` (NOT service_role), so it
-- cannot SET ROLE into a BYPASSRLS role. NOINHERIT so it gains authenticated's
-- privileges only via the explicit per-request SET ROLE. The password is set
-- per-environment (docker/supabase/roles.sql locally; injected in prod) — never
-- committed here.
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'dotnet_app') THEN
    CREATE ROLE dotnet_app LOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;
  END IF;
END $$;
GRANT authenticated TO dotnet_app;

-- ============================================================================
-- PART 10.5: GROUP CHAT SUPPORT (Feature 010)
-- ============================================================================
-- Symmetric key encryption for group messages
-- Features: Up to 200 members, key versioning, history restriction, key rotation
-- Tables modified: conversations, messages
-- Tables new: conversation_members, group_keys

-- T006: Add group columns to conversations table
ALTER TABLE conversations
  ADD COLUMN IF NOT EXISTS is_group BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS group_name TEXT CHECK (length(group_name) <= 100),
  ADD COLUMN IF NOT EXISTS created_by UUID REFERENCES user_profiles(id),
  ADD COLUMN IF NOT EXISTS current_key_version INTEGER NOT NULL DEFAULT 1;

-- Make participant columns nullable for groups (they must be NULL for is_group=true)
ALTER TABLE conversations
  ALTER COLUMN participant_1_id DROP NOT NULL,
  ALTER COLUMN participant_2_id DROP NOT NULL;

-- CHK023: Enforce is_group validation via CHECK constraint
-- Drop existing constraint if it exists (for idempotency)
ALTER TABLE conversations DROP CONSTRAINT IF EXISTS check_group_participants;
ALTER TABLE conversations ADD CONSTRAINT check_group_participants CHECK (
  (is_group = false AND participant_1_id IS NOT NULL AND participant_2_id IS NOT NULL)
  OR
  -- #247: created_by may be NULL for a group whose creator has been deleted
  -- (right-to-erasure). The group survives for its remaining members; the
  -- creator FK is SET NULL below rather than blocking the delete. RLS access
  -- to such a group falls back to membership (is_conversation_member), so a
  -- null creator never locks members out.
  (is_group = true AND participant_1_id IS NULL AND participant_2_id IS NULL)
);

-- #247: account deletion was BLOCKED for any user who created a group or
-- distributed group keys, because conversations.created_by and
-- group_keys.created_by were ON DELETE NO ACTION (the default) — a
-- right-to-erasure request could not be fulfilled. Re-point both FKs to
-- ON DELETE SET NULL: deleting the creator preserves the group and every
-- OTHER member's key rows (created_by is only an audit pointer), while the
-- rest of the user's data still cascades away via the CASCADE FKs
-- (participant_*, user_id, sender_id). SET NULL (not CASCADE) is deliberate —
-- CASCADE on created_by would delete other members' group_keys and destroy the
-- group for everyone. Idempotent: drop the NO-ACTION constraint, re-add as SET NULL.
ALTER TABLE conversations DROP CONSTRAINT IF EXISTS conversations_created_by_fkey;
ALTER TABLE conversations
  ADD CONSTRAINT conversations_created_by_fkey
  FOREIGN KEY (created_by) REFERENCES user_profiles(id) ON DELETE SET NULL;

-- T007: Add key_version column to messages table
ALTER TABLE messages
  ADD COLUMN IF NOT EXISTS key_version INTEGER NOT NULL DEFAULT 1;

-- T008: Add system message columns to messages table
ALTER TABLE messages
  ADD COLUMN IF NOT EXISTS is_system_message BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS system_message_type TEXT;

-- CHK027: Validate system_message_type enum values
ALTER TABLE messages DROP CONSTRAINT IF EXISTS check_system_message_type;
ALTER TABLE messages ADD CONSTRAINT check_system_message_type CHECK (
  system_message_type IS NULL
  OR system_message_type IN (
    'member_joined',
    'member_left',
    'member_removed',
    'group_created',
    'group_renamed',
    'ownership_transferred'
  )
);

-- T009: Create conversation_members junction table
CREATE TABLE IF NOT EXISTS conversation_members (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id UUID NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES user_profiles(id) ON DELETE CASCADE,
  role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('owner', 'member')),
  joined_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  left_at TIMESTAMPTZ,
  key_version_joined INTEGER NOT NULL DEFAULT 1,
  key_status TEXT NOT NULL DEFAULT 'active' CHECK (key_status IN ('active', 'pending')),
  archived BOOLEAN NOT NULL DEFAULT FALSE,
  muted BOOLEAN NOT NULL DEFAULT FALSE
);

-- CHK025: Unique active membership per user per conversation
-- This constraint allows same user_id + conversation_id only if one has left_at set
CREATE UNIQUE INDEX IF NOT EXISTS idx_unique_active_membership
  ON conversation_members(conversation_id, user_id) WHERE left_at IS NULL;

-- #247: prevent OWNER-LESS orphaned groups. When #247 made account deletion
-- possible for group creators, a new hole opened: deleting a group's sole owner
-- cascade-deletes their conversation_members row (user_id FK is ON DELETE
-- CASCADE), leaving the group with surviving members but NO owner. Every
-- owner-gated op (rename / remove-member / delete-group / transfer-ownership,
-- all gated on role='owner' in group-service.ts) then fails for every survivor,
-- and ownership can never be re-established — the group is permanently stuck.
-- The app's leaveGroup() blocks a sole owner from leaving without transferring,
-- but a raw `DELETE FROM user_profiles` (the erasure path, gdpr-service.ts:437)
-- bypasses that guard. Enforce the invariant at the DB layer so EVERY deletion
-- path is covered: when an active owner's membership row is removed, if the
-- group still has other active members and no other active owner, promote the
-- earliest-joined survivor to owner.
CREATE OR REPLACE FUNCTION reassign_group_owner_on_member_removal()
RETURNS TRIGGER
SECURITY DEFINER
SET search_path = public
LANGUAGE plpgsql
AS $$
BEGIN
  -- #1247 B2 (F10): the whole group is being deleted. The conversations row is already
  -- gone when its cascade reaches this row, and promoting a survivor that the same
  -- cascade then deletes aborts the delete ("tuple to be updated was already modified by
  -- an operation triggered by the current command"). There is nobody left to hand to.
  IF NOT EXISTS (SELECT 1 FROM conversations WHERE id = OLD.conversation_id) THEN
    RETURN OLD;
  END IF;

  -- Only act when an ACTIVE OWNER's row is deleted. This trigger fires on DELETE only; a
  -- soft-leave (setting left_at) is conversation_member_update_guard's job, which refuses
  -- an owner leaving while other members remain.
  IF OLD.role <> 'owner' OR OLD.left_at IS NOT NULL THEN
    RETURN OLD;
  END IF;

  -- If another active owner still exists, nothing to do.
  IF EXISTS (
    SELECT 1 FROM conversation_members
    WHERE conversation_id = OLD.conversation_id
      AND user_id <> OLD.user_id
      AND role = 'owner'
      AND left_at IS NULL
  ) THEN
    RETURN OLD;
  END IF;

  -- Promote the earliest-joined remaining active member (if any).
  UPDATE conversation_members
  SET role = 'owner'
  WHERE id = (
    SELECT id FROM conversation_members
    WHERE conversation_id = OLD.conversation_id
      AND user_id <> OLD.user_id
      AND left_at IS NULL
    ORDER BY joined_at ASC, id ASC
    LIMIT 1
  );

  RETURN OLD;
END;
$$;

DROP TRIGGER IF EXISTS before_owner_membership_removed ON conversation_members;
CREATE TRIGGER before_owner_membership_removed
  BEFORE DELETE ON conversation_members
  FOR EACH ROW EXECUTE FUNCTION reassign_group_owner_on_member_removal();

-- T010: Create group_keys table
CREATE TABLE IF NOT EXISTS group_keys (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id UUID NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES user_profiles(id) ON DELETE CASCADE,
  key_version INTEGER NOT NULL DEFAULT 1,
  encrypted_key TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- #247: nullable on fresh DBs; the created_by FK is SET NULL (see below) so a
  -- creator can be erased without deleting other members' key rows.
  created_by UUID REFERENCES user_profiles(id),
  CONSTRAINT unique_group_key_version UNIQUE (conversation_id, user_id, key_version)
);

-- #247: on EXISTING DBs the created_by column is NOT NULL + the FK is NO ACTION,
-- which blocks erasing a user who distributed group keys. Make it nullable and
-- re-point the FK to ON DELETE SET NULL so deleting the distributor nulls only
-- the audit pointer and preserves every member's key row (the group keeps
-- working). Idempotent.
ALTER TABLE group_keys ALTER COLUMN created_by DROP NOT NULL;
ALTER TABLE group_keys DROP CONSTRAINT IF EXISTS group_keys_created_by_fkey;
ALTER TABLE group_keys
  ADD CONSTRAINT group_keys_created_by_fkey
  FOREIGN KEY (created_by) REFERENCES user_profiles(id) ON DELETE SET NULL;

-- #243: the group key is ECDH-wrapped using the creator's key pair at wrap time.
-- Unwrapping requires the creator's public key FROM THAT MOMENT — but the reader
-- used getUserPublicKey (current, non-revoked) key, so once the creator rotated
-- their personal keys the ECDH secret no longer matched and group history bricked
-- for EVERY member ("Encrypted with previous keys"). Capture the creator's public
-- JWK on the row at wrap time and unwrap against it. Nullable: legacy rows (and
-- any where created_by was later SET NULL by #247 erasure) fall back to a
-- time-window resolver over the retained key history. A one-shot backfill
-- (run via the Management API, since the "Keys are immutable" UPDATE policy
-- blocks client updates) repairs already-bricked rows.
ALTER TABLE group_keys ADD COLUMN IF NOT EXISTS creator_public_key JSONB;
COMMENT ON COLUMN group_keys.creator_public_key IS
  'Public ECDH JWK of created_by at wrap time; unwrap against THIS, not the creator''s current (possibly rotated) key (#243). Nullable for legacy rows.';

-- T011: Add indexes for conversation_members and group_keys tables
-- CHK026: Indexes for fast member list lookup
CREATE INDEX IF NOT EXISTS idx_conversation_members_conversation
  ON conversation_members(conversation_id) WHERE left_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_conversation_members_user
  ON conversation_members(user_id) WHERE left_at IS NULL;

-- Indexes for group_keys
CREATE INDEX IF NOT EXISTS idx_group_keys_conversation
  ON group_keys(conversation_id, key_version DESC);
CREATE INDEX IF NOT EXISTS idx_group_keys_user
  ON group_keys(user_id, conversation_id);

-- T012: Enable RLS on conversation_members and group_keys tables
ALTER TABLE conversation_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE group_keys ENABLE ROW LEVEL SECURITY;

-- T013: RLS policies for conversation_members

-- FIX: Create SECURITY DEFINER function to check membership without triggering RLS
-- This prevents infinite recursion when RLS policies query conversation_members
CREATE OR REPLACE FUNCTION is_conversation_member(conv_id UUID, check_user_id UUID DEFAULT auth.uid())
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  -- Answers only about the caller (or for the service role), for the same reason as is_admin
  -- (#1245): with any check_user_id it was a membership oracle. Signature unchanged, so the ACL
  -- and every policy that calls it with the default auth.uid() are untouched.
  -- Two-valued on purpose: with no JWT claims (Management API, cron) `x = 'service_role'` is
  -- NULL, and `(false OR NULL) AND EXISTS` returned NULL — which a plpgsql IF would silently
  -- treat as "not false". IS NOT DISTINCT FROM keeps the answer true or false (#1245 review).
  SELECT (check_user_id IS NOT DISTINCT FROM auth.uid()
          OR auth.role() IS NOT DISTINCT FROM 'service_role')
    AND EXISTS (
    SELECT 1 FROM conversation_members
    WHERE conversation_id = conv_id
      AND user_id = check_user_id
      AND left_at IS NULL
  );
$$;

-- FIX: Check if user is owner of conversation (for permission checks)
CREATE OR REPLACE FUNCTION is_conversation_owner(conv_id UUID, check_user_id UUID DEFAULT auth.uid())
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  -- Answers only about the caller (or for the service role), for the same reason as is_admin
  -- (#1245): with any check_user_id it was a membership oracle. Signature unchanged, so the ACL
  -- and every policy that calls it with the default auth.uid() are untouched.
  -- Two-valued on purpose: with no JWT claims (Management API, cron) `x = 'service_role'` is
  -- NULL, and `(false OR NULL) AND EXISTS` returned NULL — which a plpgsql IF would silently
  -- treat as "not false". IS NOT DISTINCT FROM keeps the answer true or false (#1245 review).
  SELECT (check_user_id IS NOT DISTINCT FROM auth.uid()
          OR auth.role() IS NOT DISTINCT FROM 'service_role')
    AND EXISTS (
    SELECT 1 FROM conversation_members
    WHERE conversation_id = conv_id
      AND user_id = check_user_id
      AND role = 'owner'
      AND left_at IS NULL
  );
$$;

-- #1247 B2: is_conversation_creator is retired. It answered "did I create this
-- conversation", which was true forever — the reason a removed creator could re-seat
-- themselves (F4). B1 replaced every policy that called it with the unseated-founder
-- helpers below, and no client ever called it, so all it still did was sit in the
-- API as an anon-executable SECURITY DEFINER function.
DROP FUNCTION IF EXISTS is_conversation_creator(UUID, UUID);

-- #1247: the founder of a group, BEFORE anyone — the founder included — holds a
-- seat in it. That is the only moment "I created it" should grant anything:
-- is_conversation_creator is true forever, so a creator the owner later removed
-- could re-seat themselves and read the roster indefinitely. Once any row exists
-- (a departed one included), the founder is a member like any other, or nothing.
-- Answers only about the caller's own groups (created_by = auth.uid()), so it
-- is not an oracle about anyone else's (#1245).
CREATE OR REPLACE FUNCTION is_unseated_group_founder(conv_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
      SELECT 1 FROM conversations c
      WHERE c.id = conv_id AND c.is_group AND c.created_by = auth.uid()
    )
    AND NOT EXISTS (
      SELECT 1 FROM conversation_members m WHERE m.conversation_id = conv_id
    );
$$;
REVOKE ALL ON FUNCTION is_unseated_group_founder(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION is_unseated_group_founder(UUID) TO authenticated;

-- #1247: the same test for the conversations SELECT policy, which must also pass
-- for createGroup's INSERT ... RETURNING — where no helper can see the row being
-- inserted, so the row's own created_by is passed in. Bound to the caller so a
-- direct RPC learns nothing about another user's group: the creator argument
-- must be the caller, and a conversation with this id created by anyone else
-- makes it false.
CREATE OR REPLACE FUNCTION is_unseated_founder_of(conv_id UUID, creator UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE(creator = auth.uid(), false)
    AND NOT EXISTS (
      SELECT 1 FROM conversations c
      WHERE c.id = conv_id AND c.created_by IS DISTINCT FROM auth.uid()
    )
    AND NOT EXISTS (
      SELECT 1 FROM conversation_members m WHERE m.conversation_id = conv_id
    );
$$;
REVOKE ALL ON FUNCTION is_unseated_founder_of(UUID, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION is_unseated_founder_of(UUID, UUID) TO authenticated;

-- Group-conversation policies RELOCATED here from the 1:1 conversations policy
-- block (#286). They reference is_group / created_by (added to conversations
-- below the base table) and is_conversation_member() (defined just above), so
-- on a fresh single-transaction init they must run AFTER those definitions, not
-- alongside the other conversations policies. The "1:1 policies earlier" they
-- mention are the participant-based SELECT/INSERT policies before the base table.

-- Users can view GROUP conversations they belong to (Feature 010 / #182).
-- Access = the creator OR any member. The `created_by` clause is load-bearing
-- for createGroup(): its INSERT ... RETURNING reads the new row back BEFORE the
-- creator is added to conversation_members, so a membership-only check would
-- 403 the returning select and break creation.
-- #1247: the creator branch is now "an unseated founder" rather than "the
-- creator, forever" — a creator the owner removed used to keep reading the group.
-- A tab running the pre-#1247 client still creates groups: its insert().select()
-- passes on the row's own created_by while the group has no seats.
DROP POLICY IF EXISTS "Members can view group conversations" ON conversations;
CREATE POLICY "Members can view group conversations" ON conversations
  FOR SELECT USING (
    is_group = true
    AND (is_conversation_member(id) OR is_unseated_founder_of(id, created_by))
  );

-- Users can create GROUP conversations they own (Feature 010 / #182).
-- Groups have participant_1_id/participant_2_id NULL (CHK023), so the 1:1
-- "auth.uid() = participant_N" policies earlier can never authorize a group
-- INSERT. The creator must be the owner (created_by); per-member access is
-- enforced by the conversation_members policies.
DROP POLICY IF EXISTS "Users can create group conversations" ON conversations;
CREATE POLICY "Users can create group conversations" ON conversations
  FOR INSERT WITH CHECK (
    is_group = true AND created_by = auth.uid()
  );

-- #1247 B2 (F2): the owner's writes to their group row. Group rows carry NULL
-- participant columns, so the 1:1 archive policy above can never match one, and until
-- this policy nothing a client sent could: the owner's key-version bump after a
-- rotation, and every rename, updated 0 rows with no error. Forward secrecy after a
-- removal never actually took effect. Keyed on is_conversation_owner, never created_by,
-- so a demoted, removed or erased creator gets nothing. The columns are the table's
-- UPDATE grant; conversation_update_guard decides what may change within them.
DROP POLICY IF EXISTS "Owners can update their group" ON conversations;
CREATE POLICY "Owners can update their group" ON conversations
  FOR UPDATE TO authenticated
  USING (
    is_group = true AND is_conversation_owner(id)
  )
  WITH CHECK (
    is_group = true AND is_conversation_owner(id)
  );

-- #1247 B2: deleting a group. There was no DELETE policy at all, so deleteGroup and
-- both of createGroup's rollbacks deleted nothing, silently — which is how production
-- collected dozens of empty group shells. The owner may delete; so may the founder of a
-- group nobody has been seated in yet, which is exactly createGroup's rollback. The
-- founder branch needs the SELECT policy's unseated-founder branch too: a DELETE that
-- filters on a column only sees rows the SELECT policy admits.
DROP POLICY IF EXISTS "Owners can delete their group" ON conversations;
CREATE POLICY "Owners can delete their group" ON conversations
  FOR DELETE TO authenticated
  USING (
    is_group = true
    AND (is_conversation_owner(id) OR is_unseated_group_founder(id))
  );

-- SELECT: Members can see other members of their conversations
DROP POLICY IF EXISTS "Members can view conversation members" ON conversation_members;
CREATE POLICY "Members can view conversation members" ON conversation_members
  FOR SELECT USING (
    is_conversation_member(conversation_id)
    -- The creator must also read member rows they're inserting during
    -- createGroup(): the INSERT ... RETURNING on conversation_members runs
    -- while membership is still being established, so a membership-only check
    -- races (is_conversation_member can't see the just-inserted rows yet) and
    -- the returning read intermittently 403s → "Failed to add group members".
    -- #1247: only while the group has no seats. As "the creator" it was forever,
    -- so a removed creator kept reading the roster.
    OR is_unseated_group_founder(conversation_id)
  );

-- INSERT: existing members can add others (connection validation in the
-- service layer), and the conversation's CREATOR can seat the initial roster.
--
-- SECURITY (#34): the self-join branch was `user_id = auth.uid()`, which let
-- ANY authenticated user insert a membership row for themselves into ANY
-- group — a privilege escalation, since conversation_members / group_keys /
-- messages all gate reads through is_conversation_member(). Scoping that
-- branch to the conversation's creator closed it: an outsider self-insert
-- fails both branches. That part still holds and is pinned by
-- tests/rls/group-isolation.test.ts.
--
-- SECURITY (#1059): the two branches above were INDEPENDENT, and a creator
-- could walk from one into the other. Confirmed by executing it against
-- production (in a rolled-back transaction) before this fix:
--
--   1. POST /conversations           -> create a group; legitimate, I am created_by
--   2. POST /conversation_members    -> seat MYSELF as owner; is_conversation_creator
--   3. POST /conversation_members    -> seat ANYONE; step 2 made
--                                       is_conversation_member() true, so branch 1
--                                       authorises it and no connection is consulted
--
-- The connection requirement — the product's entire consent mechanism for
-- messaging — lived only in the client (`group-service.ts`), so those three
-- ordinary PostgREST calls walked around it. The shipped client was safe only
-- INCIDENTALLY: it seats the whole roster in one multi-row INSERT, and a
-- STABLE SECURITY DEFINER helper cannot see rows the same statement is
-- inserting. An attacker is under no obligation to batch.
--
-- The fix gates BOTH branches on the connection, exempting only the creator's
-- own owner row. Gating just the creator branch would leave the bypass open
-- while reading as closed.
--
-- THIS ALSO CONSTRAINS addMembers, deliberately: an existing member may seat
-- only people THEY are connected to, which is what the service layer already
-- required and the database did not. Stated here rather than deferred.
--
-- No SECURITY DEFINER helper is needed for the connection lookup, and none may
-- be added: "Users can view own connections" is
-- `auth.uid() = requester_id OR auth.uid() = addressee_id`, and the actor is
-- always one of the two, so the row is visible to this check. Same argument as
-- the C30 block rule below. Both orderings are tested because
-- `unique_connection` is (requester_id, addressee_id) and is not symmetric.
DROP POLICY IF EXISTS "Members can add to their conversations" ON conversation_members;
-- #1247: two changes to the #1059 policy. The founder's own row must be the
-- OWNER row, and only while the group has no seats (a removed creator used to
-- re-seat themselves forever); everyone else is seated as a plain member, so an
-- accomplice can no longer be seated straight into `owner`. Re-adding someone
-- who left or was removed needs an owner — enforced by
-- conversation_member_insert_guard, which sees the old row this policy is not shown.
CREATE POLICY "Members can add to their conversations" ON conversation_members
  FOR INSERT WITH CHECK (
    -- The founder seating their own owner row: nobody to be connected to, and
    -- the first row of every group.
    (
      conversation_members.user_id = auth.uid()
      AND conversation_members.role = 'owner'
      AND is_unseated_group_founder(conversation_id)
    )
    -- Anyone else: a plain member, seated by an active OWNER (or the founder's first
    -- statement) who has an accepted connection with them, in either direction.
    -- #1247 B2: owners only. Only an active owner may write key rows
    -- (enforce_group_key_insert), so a member-seated person sat in the group with no
    -- key, and any member could keep seating people to disturb rotations.
    OR (
      conversation_members.role = 'member'
      AND (
        is_conversation_owner(conversation_id)
        OR is_unseated_group_founder(conversation_id)
      )
      AND EXISTS (
        SELECT 1
        FROM user_connections uc
        WHERE uc.status = 'accepted'
          AND (
            (uc.requester_id = auth.uid() AND uc.addressee_id = conversation_members.user_id)
            OR (uc.requester_id = conversation_members.user_id AND uc.addressee_id = auth.uid())
          )
      )
    )
  );

-- UPDATE: Members can update own preferences, owners can update others
DROP POLICY IF EXISTS "Members can update membership" ON conversation_members;
-- #1247: a departed row is never a target, and the new row must still belong to
-- the actor or be the actor's to manage as owner. The real rules — who may
-- change role, who may depart whom, never an owner-less group — live in
-- conversation_member_update_guard: a policy judges every row against the
-- statement's starting snapshot, so one PATCH could demote two owners at once.
CREATE POLICY "Members can update membership" ON conversation_members
  FOR UPDATE USING (
    left_at IS NULL
    AND (user_id = auth.uid() OR is_conversation_owner(conversation_id))
  )
  WITH CHECK (
    user_id = auth.uid() OR is_conversation_owner(conversation_id)
  );

-- DELETE: No direct deletes - use soft delete via left_at
DROP POLICY IF EXISTS "No direct member deletes" ON conversation_members;
CREATE POLICY "No direct member deletes" ON conversation_members
  FOR DELETE USING (false);

-- T014: RLS policies for group_keys

-- SELECT: Users can only see their own encrypted keys (and must be active member)
DROP POLICY IF EXISTS "Users can view their own keys" ON group_keys;
CREATE POLICY "Users can view their own keys" ON group_keys
  FOR SELECT USING (
    user_id = auth.uid()
    AND is_conversation_member(conversation_id)
  );

-- INSERT: Active members can distribute keys
DROP POLICY IF EXISTS "Members can distribute keys" ON group_keys;
CREATE POLICY "Members can distribute keys" ON group_keys
  FOR INSERT WITH CHECK (
    is_conversation_member(conversation_id)
    -- #1247: the distributor is the caller. The reader trusts created_by and the
    -- JWK on the row; both were the inserter's to choose. The remaining rules
    -- (owner only, active target, version, a registered JWK) are in
    -- group_key_insert_guard.
    AND created_by = auth.uid()
  );

-- UPDATE: No updates allowed - keys are immutable
DROP POLICY IF EXISTS "Keys are immutable" ON group_keys;
CREATE POLICY "Keys are immutable" ON group_keys
  FOR UPDATE USING (false);

-- DELETE: No direct deletes - orphaned keys are harmless
DROP POLICY IF EXISTS "No direct key deletes" ON group_keys;
CREATE POLICY "No direct key deletes" ON group_keys
  FOR DELETE USING (false);

-- #1247: the membership rules RLS cannot express. BEFORE UPDATE, and the checks
-- re-read the table (this function is VOLATILE), so a multi-row PATCH is judged
-- row by row against the changes it has already made — a policy cannot do that.
CREATE OR REPLACE FUNCTION enforce_conversation_member_update()
RETURNS TRIGGER
SECURITY DEFINER
SET search_path = public
LANGUAGE plpgsql
AS $$
DECLARE
  v_uid   uuid := auth.uid();
  v_role  text := auth.role();
  v_owner boolean;
BEGIN
  -- Privileged/system contexts bypass RLS entirely; let them bypass this guard
  -- too. Requires BOTH a NULL uid AND a trusted role (or no role) so a real
  -- end-user who forges "role":"service_role" (still carrying their sub) can
  -- NEVER reach this early return. (Copied from enforce_message_update_columns.)
  IF v_uid IS NULL
     AND (v_role IS NULL
          OR v_role IN ('service_role', 'supabase_admin', 'supabase_auth_admin', 'postgres'))
  THEN
    RETURN NEW;
  END IF;

  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.conversation_id IS DISTINCT FROM OLD.conversation_id
     OR NEW.user_id IS DISTINCT FROM OLD.user_id
     OR NEW.joined_at IS DISTINCT FROM OLD.joined_at
     OR NEW.key_version_joined IS DISTINCT FROM OLD.key_version_joined
  THEN
    RAISE EXCEPTION 'a membership''s identity cannot change' USING ERRCODE = '42501';
  END IF;

  -- A departure is final. Rejoining is a new row, which needs an owner.
  IF OLD.left_at IS NOT NULL THEN
    RAISE EXCEPTION 'a departed membership cannot change' USING ERRCODE = '42501';
  END IF;

  v_owner := EXISTS (
    SELECT 1 FROM conversation_members m
    WHERE m.conversation_id = OLD.conversation_id
      AND m.user_id = v_uid AND m.role = 'owner' AND m.left_at IS NULL
  );

  -- Archive and mute are each member's own view of the group.
  IF (NEW.archived IS DISTINCT FROM OLD.archived OR NEW.muted IS DISTINCT FROM OLD.muted)
     AND (v_uid = OLD.user_id) IS NOT TRUE
  THEN
    RAISE EXCEPTION 'only the member can archive or mute their membership' USING ERRCODE = '42501';
  END IF;

  IF NEW.role IS DISTINCT FROM OLD.role AND v_owner IS NOT TRUE THEN
    RAISE EXCEPTION 'only an owner can change roles' USING ERRCODE = '42501';
  END IF;

  IF NEW.left_at IS DISTINCT FROM OLD.left_at THEN
    IF (v_uid = OLD.user_id OR v_owner) IS NOT TRUE THEN
      RAISE EXCEPTION 'only the member or an owner can end a membership' USING ERRCODE = '42501';
    END IF;
    -- When it happened, not when the caller says it did: a backdated departure
    -- would hide it from the owner's "rotate if anyone left since my key" check.
    NEW.left_at := now();
  END IF;

  -- Never leave a group without an owner while anyone remains in it. A
  -- demotion always needs another owner; a departure needs one only if others
  -- stay behind (the last person may simply leave).
  IF OLD.role = 'owner' AND (NEW.role IS DISTINCT FROM 'owner' OR NEW.left_at IS NOT NULL)
     AND NOT EXISTS (
       SELECT 1 FROM conversation_members m
       WHERE m.conversation_id = OLD.conversation_id AND m.id <> OLD.id
         AND m.role = 'owner' AND m.left_at IS NULL
     )
     AND (
       NEW.role IS DISTINCT FROM 'owner'
       OR EXISTS (
         SELECT 1 FROM conversation_members m
         WHERE m.conversation_id = OLD.conversation_id AND m.id <> OLD.id
           AND m.left_at IS NULL
       )
     )
  THEN
    RAISE EXCEPTION 'transfer ownership before leaving or stepping down' USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS conversation_member_update_guard ON conversation_members;
CREATE TRIGGER conversation_member_update_guard
  BEFORE UPDATE ON conversation_members
  FOR EACH ROW EXECUTE FUNCTION enforce_conversation_member_update();

-- #1247: seating rules the INSERT policy cannot see. Members exist only in
-- groups (a 1:1 thread's creator could seat a third party, who could then post
-- to it past the C30 block rule), and someone who left or was removed comes back
-- only through an owner — otherwise any member connected to them could undo a
-- removal the owner made.
CREATE OR REPLACE FUNCTION enforce_conversation_member_insert()
RETURNS TRIGGER
SECURITY DEFINER
SET search_path = public
LANGUAGE plpgsql
AS $$
DECLARE
  v_uid  uuid := auth.uid();
  v_role text := auth.role();
BEGIN
  -- Privileged/system contexts bypass RLS entirely; let them bypass this guard
  -- too. Requires BOTH a NULL uid AND a trusted role (or no role) so a real
  -- end-user who forges "role":"service_role" (still carrying their sub) can
  -- NEVER reach this early return. (Copied from enforce_message_update_columns.)
  IF v_uid IS NULL
     AND (v_role IS NULL
          OR v_role IN ('service_role', 'supabase_admin', 'supabase_auth_admin', 'postgres'))
  THEN
    RETURN NEW;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM conversations c WHERE c.id = NEW.conversation_id AND c.is_group
  ) THEN
    RAISE EXCEPTION 'members can be added only to a group' USING ERRCODE = '42501';
  END IF;

  IF EXISTS (
       SELECT 1 FROM conversation_members m
       WHERE m.conversation_id = NEW.conversation_id AND m.user_id = NEW.user_id
     )
     AND NOT EXISTS (
       SELECT 1 FROM conversation_members m
       WHERE m.conversation_id = NEW.conversation_id AND m.user_id = v_uid
         AND m.role = 'owner' AND m.left_at IS NULL
     )
  THEN
    RAISE EXCEPTION 'only an owner can re-add someone who left or was removed' USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS conversation_member_insert_guard ON conversation_members;
CREATE TRIGGER conversation_member_insert_guard
  BEFORE INSERT ON conversation_members
  FOR EACH ROW EXECUTE FUNCTION enforce_conversation_member_insert();

-- #1247: who may write a group key row. Any member could plant rows — for
-- another member, at a future version, under someone else's name and JWK — and
-- the UNIQUE (conversation_id, user_id, key_version) then refused the owner's
-- real rotation, so a member about to be removed kept the key. Until key
-- distribution by ordinary members is designed (#1247 B2), only an active owner
-- writes key rows: every live flow distributes as the owner.
CREATE OR REPLACE FUNCTION enforce_group_key_insert()
RETURNS TRIGGER
SECURITY DEFINER
SET search_path = public
LANGUAGE plpgsql
AS $$
DECLARE
  v_uid  uuid := auth.uid();
  v_role text := auth.role();
  v_cur  integer;
BEGIN
  -- Privileged/system contexts bypass RLS entirely; let them bypass this guard
  -- too. Requires BOTH a NULL uid AND a trusted role (or no role) so a real
  -- end-user who forges "role":"service_role" (still carrying their sub) can
  -- NEVER reach this early return. (Copied from enforce_message_update_columns.)
  IF v_uid IS NULL
     AND (v_role IS NULL
          OR v_role IN ('service_role', 'supabase_admin', 'supabase_auth_admin', 'postgres'))
  THEN
    RETURN NEW;
  END IF;

  SELECT c.current_key_version INTO v_cur
  FROM conversations c WHERE c.id = NEW.conversation_id AND c.is_group;
  IF v_cur IS NULL THEN
    RAISE EXCEPTION 'group keys exist only for groups' USING ERRCODE = '42501';
  END IF;

  IF (NEW.created_by = v_uid) IS NOT TRUE THEN
    RAISE EXCEPTION 'a key row names its distributor, who must be the caller' USING ERRCODE = '42501';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM conversation_members m
    WHERE m.conversation_id = NEW.conversation_id AND m.user_id = v_uid
      AND m.role = 'owner' AND m.left_at IS NULL
  ) THEN
    RAISE EXCEPTION 'only an owner distributes group keys' USING ERRCODE = '42501';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM conversation_members m
    WHERE m.conversation_id = NEW.conversation_id AND m.user_id = NEW.user_id
      AND m.left_at IS NULL
  ) THEN
    RAISE EXCEPTION 'a group key is only for an active member' USING ERRCODE = '42501';
  END IF;

  IF (NEW.key_version = v_cur OR NEW.key_version = v_cur + 1) IS NOT TRUE THEN
    RAISE EXCEPTION 'a group key is for the current version or the next one' USING ERRCODE = '42501';
  END IF;

  -- Compared on crv/x/y, as the app compares keys — never as whole jsonb, whose
  -- extra members (ext, key_ops) differ between a stored and an exported JWK.
  -- A revoked key still counts: it was the caller's when it was used (#243).
  IF NEW.creator_public_key IS NULL OR NOT EXISTS (
    SELECT 1 FROM user_encryption_keys k
    WHERE k.user_id = v_uid
      AND k.public_key ->> 'crv' = NEW.creator_public_key ->> 'crv'
      AND k.public_key ->> 'x' = NEW.creator_public_key ->> 'x'
      AND k.public_key ->> 'y' = NEW.creator_public_key ->> 'y'
  ) THEN
    RAISE EXCEPTION 'the key row''s JWK must be one of the caller''s registered keys' USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS group_key_insert_guard ON group_keys;
CREATE TRIGGER group_key_insert_guard
  BEFORE INSERT ON group_keys
  FOR EACH ROW EXECUTE FUNCTION enforce_group_key_insert();

-- #1247 B2: what may change on a conversations row, beyond who may change it.
--
-- "Owners can update their group" lets an owner write the table's UPDATE columns on
-- their group. Of those, current_key_version is the one forward secrecy rests on: a bump
-- that skips a version, goes backwards, comes from anyone but an active owner, or lands
-- before every keyed member holds the new key would strand members or re-arm a key a
-- removed member still has. Each rule below refuses with its own message.
--
-- The archive columns belong to 1:1 conversations; the owner policy must not open them on
-- group rows. last_message_at is deliberately not in the trigger's column list:
-- update_conversation_timestamp writes it on every message, as the sender.
CREATE OR REPLACE FUNCTION enforce_conversation_update()
RETURNS TRIGGER
SECURITY DEFINER
SET search_path = public
LANGUAGE plpgsql
AS $$
DECLARE
  v_uid  uuid := auth.uid();
  v_role text := auth.role();
BEGIN
  -- Privileged/system contexts bypass RLS entirely; let them bypass this guard
  -- too. Requires BOTH a NULL uid AND a trusted role (or no role) so a real
  -- end-user who forges "role":"service_role" (still carrying their sub) can
  -- NEVER reach this early return. (Copied from enforce_message_update_columns.)
  IF v_uid IS NULL
     AND (v_role IS NULL
          OR v_role IN ('service_role', 'supabase_admin', 'supabase_auth_admin', 'postgres'))
  THEN
    RETURN NEW;
  END IF;

  IF OLD.is_group
     AND (NEW.archived_by_participant_1 IS DISTINCT FROM OLD.archived_by_participant_1
          OR NEW.archived_by_participant_2 IS DISTINCT FROM OLD.archived_by_participant_2)
  THEN
    RAISE EXCEPTION 'archived_by_participant columns do not apply to group conversations'
      USING ERRCODE = '42501';
  END IF;

  IF NEW.current_key_version IS NOT DISTINCT FROM OLD.current_key_version THEN
    RETURN NEW;
  END IF;

  IF NOT OLD.is_group THEN
    RAISE EXCEPTION 'current_key_version belongs to group conversations'
      USING ERRCODE = '42501';
  END IF;

  IF NEW.current_key_version IS DISTINCT FROM OLD.current_key_version + 1 THEN
    RAISE EXCEPTION 'the group key moves one version at a time' USING ERRCODE = '42501';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM conversation_members m
    WHERE m.conversation_id = OLD.id
      AND m.user_id = v_uid AND m.role = 'owner' AND m.left_at IS NULL
  ) THEN
    RAISE EXCEPTION 'only an active owner rotates the group key' USING ERRCODE = '42501';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM group_keys k
    WHERE k.conversation_id = OLD.id
      AND k.user_id = v_uid AND k.key_version = NEW.current_key_version
  ) THEN
    RAISE EXCEPTION 'write your own key at the new version first' USING ERRCODE = '42501';
  END IF;

  -- Members still waiting for their first key (key_status 'pending') have nothing to lose
  -- and may have no public key yet, so they do not block a rotation.
  IF EXISTS (
    SELECT 1 FROM conversation_members m
    WHERE m.conversation_id = OLD.id
      AND m.left_at IS NULL AND m.key_status = 'active'
      AND NOT EXISTS (
        SELECT 1 FROM group_keys k
        WHERE k.conversation_id = OLD.id
          AND k.user_id = m.user_id AND k.key_version = NEW.current_key_version
      )
  ) THEN
    RAISE EXCEPTION 'every active member needs a key at the new version'
      USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS conversation_update_guard ON conversations;
CREATE TRIGGER conversation_update_guard
  BEFORE UPDATE OF current_key_version, archived_by_participant_1, archived_by_participant_2
  ON conversations
  FOR EACH ROW EXECUTE FUNCTION enforce_conversation_update();

-- #1247 B2: rotate the group key in ONE transaction.
--
-- Rotation was two requests: insert the new key rows, then bump current_key_version. When
-- the bump failed, the rows stayed at N+1 — group_keys has no DELETE path — and UNIQUE
-- (conversation, user, version) then refused every later attempt at N+1, for good. Here
-- the rows and the bump commit together or not at all.
--
-- SECURITY INVOKER: it grants nothing. The caller's RLS, the group_keys insert guard and
-- conversation_update_guard all still apply, so it can only do what the caller could do
-- in two requests. p_rows is [{user_id, encrypted_key, creator_public_key}]; the version
-- and the author are set here, not taken from the caller.
CREATE OR REPLACE FUNCTION rotate_group_key(
  p_conversation_id UUID,
  p_from_version INTEGER,
  p_rows JSONB
)
RETURNS INTEGER
SECURITY INVOKER
SET search_path = public
LANGUAGE plpgsql
AS $$
DECLARE
  v_current integer;
BEGIN
  -- FOR UPDATE applies the UPDATE policy, so only the group's owner finds the row, and a
  -- second rotation racing this one waits here and then sees the version it moved to.
  SELECT current_key_version INTO v_current
  FROM conversations
  WHERE id = p_conversation_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'only an active owner rotates the group key' USING ERRCODE = '42501';
  END IF;
  IF v_current IS DISTINCT FROM p_from_version THEN
    -- PT409: PostgREST answers 409 Conflict.
    RAISE EXCEPTION 'the group key moved on from version %; reload and rotate again',
      p_from_version USING ERRCODE = 'PT409';
  END IF;

  INSERT INTO group_keys
    (conversation_id, user_id, key_version, encrypted_key, created_by, creator_public_key)
  SELECT p_conversation_id, r.user_id, p_from_version + 1, r.encrypted_key, auth.uid(),
         r.creator_public_key
  FROM jsonb_to_recordset(p_rows)
    AS r(user_id uuid, encrypted_key text, creator_public_key jsonb);

  UPDATE conversations
  SET current_key_version = p_from_version + 1
  WHERE id = p_conversation_id;

  RETURN p_from_version + 1;
END;
$$;
REVOKE ALL ON FUNCTION rotate_group_key(UUID, INTEGER, JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION rotate_group_key(UUID, INTEGER, JSONB) TO authenticated;

-- T014a: Update messages table RLS for group membership

-- Drop and recreate SELECT policy to support both 1-to-1 and groups
DROP POLICY IF EXISTS "Users can view messages in own conversations" ON messages;
CREATE POLICY "Users can view messages in own conversations" ON messages
  FOR SELECT USING (
    -- 1-to-1 conversations: check participant columns
    EXISTS (
      SELECT 1 FROM conversations c
      WHERE c.id = messages.conversation_id
        AND c.is_group = false
        AND (c.participant_1_id = auth.uid() OR c.participant_2_id = auth.uid())
    )
    OR
    -- Group conversations: check membership via SECURITY DEFINER function
    is_conversation_member(conversation_id)
  );

-- Drop and recreate INSERT policy to support both 1-to-1 and groups
DROP POLICY IF EXISTS "Users can send messages to own conversations" ON messages;
CREATE POLICY "Users can send messages to own conversations" ON messages
  FOR INSERT WITH CHECK (
    sender_id = auth.uid()
    AND (
      -- 1-to-1: existing logic
      EXISTS (
        SELECT 1 FROM conversations c
        WHERE c.id = conversation_id
          AND c.is_group = false
          AND (c.participant_1_id = auth.uid() OR c.participant_2_id = auth.uid())
          -- C30 (#352): a block stops future contact, in BOTH directions.
          --
          -- Sending was gated on PARTICIPANT, never on connection status, so once a
          -- 1-to-1 conversation existed a blocked user kept messaging the person who
          -- blocked them. All nine `messages` policies were connection-blind — the
          -- word 'blocked' appeared only in the status CHECK constraint and an admin
          -- count.
          --
          -- BOTH ORDERINGS ARE TESTED ON PURPOSE. `unique_connection` is
          -- (requester_id, addressee_id) and is NOT symmetric, so exactly one row
          -- exists and it may name the pair either way round. Checking one ordering
          -- would enforce the block only when the blocker happened to be the
          -- requester — half a fix, and the half that fails is invisible.
          --
          -- It is written against the CONVERSATION's participants rather than
          -- auth.uid() so it holds whichever of the two is sending, which is what
          -- makes it symmetric in effect as well as in lookup.
          --
          -- No SECURITY DEFINER needed: user_connections SELECT is
          -- `auth.uid() = requester_id OR auth.uid() = addressee_id`, and the sender
          -- is always one of the two, so the row is visible to the query that must
          -- see it. If that policy ever narrows, this silently stops enforcing —
          -- tests/rls/blocked-cannot-send.test.ts is what would catch it.
          AND NOT EXISTS (
            SELECT 1 FROM user_connections uc
            WHERE uc.status = 'blocked'
              AND (
                (uc.requester_id = c.participant_1_id AND uc.addressee_id = c.participant_2_id)
                OR
                (uc.requester_id = c.participant_2_id AND uc.addressee_id = c.participant_1_id)
              )
          )
      )
      OR
      -- Group: check active membership via SECURITY DEFINER function.
      -- Deliberately NOT block-aware (#352 decision 5): filtering a blocked member's
      -- messages inside a group leaks the block to everyone else, whose view of the
      -- thread then has holes in it. Group moderation is its own authority.
      is_conversation_member(conversation_id)
    )
  );

-- Grant permissions for new tables
--
-- #1059 residual: RLS gates ROWS, and the seat rule above is a row rule. It says
-- nothing about which COLUMNS of an existing row may be rewritten, and
-- "Members can update membership" declares no WITH CHECK — so Postgres reuses its
-- USING expression, which `is_conversation_owner` satisfies from the pre-statement
-- snapshot. With UPDATE held on every column, a group owner could therefore move
-- their own member row into another group they own and rewrite `user_id` to a
-- stranger: the same outcome as the INSERT hole, reached without an INSERT.
-- Demonstrated against a local stack built from this file, then closed here.
--
-- The fix is a COLUMN GRANT, not another predicate. Column privilege is checked
-- independently of RLS and refuses before any policy is consulted, and — unlike a
-- WITH CHECK on the UPDATE policy — it cannot strand anyone: DELETE is
-- `USING (false)`, so leaving a group is an UPDATE of `left_at`, and `left_at`
-- stays granted. The five granted columns are exactly the ones `src/` actually
-- writes (archived, key_status, left_at, role, plus the muted preference). The
-- withheld ones — id, conversation_id, user_id, joined_at, key_version_joined —
-- are the ones that say WHICH row this is and WHO it is about.
--
-- `anon` is removed for the #1039 reason: silence in this file left it holding
-- everything by default.
-- #1059 residual, fourth route — the 1:1 path, and the only one that does not
-- involve groups at all.
--
-- "Users can update own conversation archive status" pins that YOU are a
-- participant. It says nothing about the OTHER participant, and `conversations`
-- carried GRANT ALL with no REVOKE. So a participant could swap
-- `participant_2_id` for someone who never consented: the post-image still
-- contains the attacker, so the WITH CHECK passes, and the victim lands in a
-- direct-message thread they never agreed to. Demonstrated against a local stack
-- built from this file, then closed here.
--
-- Same instrument as the two above: a COLUMN GRANT. The identity columns
-- (participant_1_id, participant_2_id, is_group, created_by) become immutable
-- once written; archiving, renaming a group and rotating the key version all
-- still work, which is everything `src/` writes.
--
-- PLACEMENT IS LOAD-BEARING. This names `group_name` and `current_key_version`,
-- which the group-chat ALTER further up adds to `conversations`. Written beside
-- the other messaging grants it fails a fresh initdb with 'column "group_name" of
-- relation "conversations" does not exist' — and a fresh build is the only place
-- that shows, which is why verification rebuilds rather than patching a running
-- database.
--
-- NOTE: this makes `upgradeToGroup` fail at the database rather than silently. It
-- has zero callers and zero tests, and its first statement was already refused by
-- this same policy (it nulls both participant columns, so the WITH CHECK
-- evaluates NULL). Closing the hole does not break a working path.
REVOKE ALL ON conversations FROM anon, authenticated;
GRANT SELECT, INSERT, DELETE ON conversations TO authenticated;
GRANT UPDATE (archived_by_participant_1, archived_by_participant_2, group_name,
              current_key_version, last_message_at)
  ON conversations TO authenticated;
GRANT ALL ON conversations TO service_role;

REVOKE ALL ON conversation_members FROM anon, authenticated;
GRANT SELECT ON conversation_members TO authenticated;
-- #1247: INSERT by column. joined_at orders the owner hand-over on erasure, and
-- left_at/archived/muted are not a seat's to set at birth.
GRANT INSERT (conversation_id, user_id, role, key_version_joined, key_status)
  ON conversation_members TO authenticated;
GRANT UPDATE (left_at, role, key_status, archived, muted)
  ON conversation_members TO authenticated;
GRANT ALL ON conversation_members TO service_role;

-- MOVED HERE DELIBERATELY, and the reason is the same one written above the
-- `conversations` block: `key_version` does not exist on `messages` until the
-- ALTER at "T007: Add key_version column to messages table". Granting a column
-- before it exists aborts the whole migration on a FRESH initdb -- which is why
-- this passed against production, where the column was already there, and took
-- the E2E lane's local Supabase down with a 503 on every shard.
-- #1073, and the most exposed table in the schema. #1059 revoked `anon` here
-- correctly and then handed `authenticated` everything, which includes TRUNCATE --
-- and **RLS DOES NOT APPLY TO TRUNCATE**. Any account that can sign up could empty
-- every encrypted message in the product, and none of the seven policies below, nor
-- the #281 trigger, participates in that statement.
--
-- DELETE GOES because "Users cannot delete messages" already says so and the client
-- performs zero deletes -- removal is the `deleted` flag, a soft delete. A privilege
-- the policy then refuses is a second answer to the same question.
--
-- UPDATE IS COLUMN-SCOPED, AND THAT IS #281 MADE STRUCTURAL. That ticket exists
-- because OR-combined UPDATE policies gate ROWS and not COLUMNS, so
-- `enforce_message_update_columns` was added to raise when an immutable column moved.
-- A column grant refuses BEFORE any policy or trigger runs, which is the stronger
-- instrument -- and the two lists turn out to be exact complements:
--
--   trigger declares immutable   id, conversation_id, sender_id, created_at,
--                                sequence_number, client_generated_id,
--                                is_system_message, system_message_type
--   granted here                 encrypted_content, initialization_vector,
--                                key_version, edited, edited_at, deleted,
--                                delivered_at, read_at
--
-- Sixteen columns, no overlap and no gap. The granted eight are exactly what
-- `supabase-provider.ts` writes: the five-column edit at :463, plus `deleted` (:485),
-- `read_at` (:504) and `delivered_at` (:523).
--
-- THE TRIGGER STAYS. It is not redundant: it also constrains `service_role`, which
-- keeps ALL below and which a column grant therefore cannot reach, and it names the
-- offending column instead of returning a bare 42501.
--
-- INSERT stays table-wide on purpose. Its WITH CHECK policies are the strong ones --
-- including #352's blocked-connection clause -- and narrowing the column list would
-- risk the admin welcome-message path for no privilege actually withheld.
REVOKE ALL ON messages FROM anon, authenticated;
GRANT SELECT, INSERT ON messages TO authenticated;
GRANT UPDATE (
  encrypted_content, initialization_vector, key_version, edited, edited_at,
  deleted, delivered_at, read_at
) ON messages TO authenticated;
GRANT ALL ON messages TO service_role;
-- #1073, table 5 of 10 -- the twin of conversation_keys, and exposed the same way.
-- `GRANT ALL` here included TRUNCATE, and **RLS DOES NOT APPLY TO TRUNCATE**: proven
-- on production, an ordinary signed-in user could empty this table outright, and
-- `anon` held the privilege too. `Keys are immutable` (UPDATE false) and `No direct
-- key deletes` (DELETE false) read as the protection and do not participate in that
-- statement at all.
--
-- authenticated gets exactly the two permissive policies: `Users can view their own
-- keys` (SELECT) and `Members can distribute keys` (INSERT). That also matches the
-- client precisely -- two inserts and one select, no update or delete anywhere -- so
-- for once "what the policies declare" and "what the code needs" agree, and the grant
-- can satisfy both without choosing.
--
-- Immutability is structural now rather than policy-deep: the privilege is not held,
-- and a grant is checked before any policy runs.
REVOKE ALL ON group_keys FROM anon, authenticated;
GRANT SELECT ON group_keys TO authenticated;
-- #1247: INSERT by column; created_at (which the reader's fallback trusts) and
-- id are the database's to set.
GRANT INSERT (conversation_id, user_id, key_version, encrypted_key, created_by, creator_public_key)
  ON group_keys TO authenticated;
GRANT ALL ON group_keys TO service_role;

-- Enable realtime for group tables
ALTER TABLE conversation_members REPLICA IDENTITY FULL;
ALTER TABLE group_keys REPLICA IDENTITY FULL;

COMMENT ON TABLE conversation_members IS 'Junction table linking users to group conversations with membership metadata';
COMMENT ON TABLE group_keys IS 'Encrypted symmetric group keys per member per version';

-- ============================================================================
-- GROUP MESSAGES MUST USE THE CURRENT KEY VERSION
-- ============================================================================
-- #1301 (#1247 B3): refuse a group message encrypted under any key version but the current one,
-- on insert and on an edit that rewrites the ciphertext.
--
-- #1247 B2 made rotation land: removing a member moves conversations.current_key_version
-- forward. Nothing checked what a sender stamped on a message, so a tab running a bundle from
-- before B2 (which caches no key version and falls back to v1) or an offline-queued message
-- written before a rotation was stored under the old version, readable by every removed member
-- who still holds that key. This makes the server hold every sender to the rotation.
--
-- The refusal carries a stable phrase, 'stale group key version', which the offline queue
-- matches on to re-encrypt and retry instead of dropping the message. A stale bundle has no such
-- handling, so its send fails loudly rather than being stored quietly.
--
-- Not covered, on purpose:
--   * 1-to-1 conversations: they have no rotation; key_version stays 1.
--   * System messages (member_removed, member_added...): they are an unencrypted JSON marker,
--     written by group-service after the very rotation that moved the version, so they carry no
--     key version at all. A sender who flags ciphertext as a system message only gets it shown
--     as a marker, so nothing is exposed.
--   * Service role: same exemption block as the B1/B2 guards.
--
-- EDITS ARE THE SAME DOOR. A sender may rewrite encrypted_content, initialization_vector and
-- key_version for 15 minutes ("Users can edit own messages"), so guarding INSERT alone left a
-- stale tab free to store old-key ciphertext by editing. The trigger therefore also fires on
-- UPDATE OF those three columns, and the function lets an UPDATE through when none of them
-- changed, so mark-read, delivered and soft-delete on an old-version message keep working. The
-- app already re-keys an edit at the current version, so a legitimate edit passes.
--
-- No row lock on the conversation: a send that read v1 just before an owner's bump commits at
-- v1, which is the message of someone who still held the group's key when they wrote it.
-- FOR SHARE here would also deadlock with the AFTER INSERT trigger's UPDATE of last_message_at
-- when two members send at once.
CREATE OR REPLACE FUNCTION enforce_group_message_key_version()
RETURNS TRIGGER
SECURITY DEFINER
SET search_path = public
LANGUAGE plpgsql
AS $$
DECLARE
  v_uid  uuid := auth.uid();
  v_role text := auth.role();
  v_cur  integer;
BEGIN
  IF v_uid IS NULL
     AND (v_role IS NULL
          OR v_role IN ('service_role', 'supabase_admin', 'supabase_auth_admin', 'postgres'))
  THEN
    RETURN NEW;
  END IF;

  IF NEW.is_system_message IS TRUE THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE'
     AND NEW.encrypted_content IS NOT DISTINCT FROM OLD.encrypted_content
     AND NEW.initialization_vector IS NOT DISTINCT FROM OLD.initialization_vector
     AND NEW.key_version IS NOT DISTINCT FROM OLD.key_version
  THEN
    RETURN NEW;
  END IF;

  SELECT c.current_key_version INTO v_cur
  FROM conversations c WHERE c.id = NEW.conversation_id AND c.is_group;
  IF v_cur IS NULL THEN
    RETURN NEW;
  END IF;

  IF NEW.key_version IS DISTINCT FROM v_cur THEN
    RAISE EXCEPTION 'stale group key version: message is under v% but the group is at v%',
      NEW.key_version, v_cur
      USING ERRCODE = '42501',
            HINT = 'Re-encrypt the message with the current group key and send it again.';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS group_message_key_version_guard ON messages;
CREATE TRIGGER group_message_key_version_guard
  BEFORE INSERT OR UPDATE OF encrypted_content, initialization_vector, key_version ON messages
  FOR EACH ROW EXECUTE FUNCTION enforce_group_message_key_version();

-- ============================================================================
-- MIGRATION COMPLETE
-- ============================================================================
-- Created:
--   ✅ Payment tables: payment_intents, payment_results, subscriptions, webhook_events, payment_provider_config
--   ✅ Commerce tables: products, orders (Feature 050 Phase 1, #557)
--   ✅ Auth tables: user_profiles, auth_audit_logs
--   ✅ Security tables: rate_limit_attempts
--   ✅ Messaging tables: user_connections, conversations, messages, user_encryption_keys, conversation_keys, typing_indicators
--   ✅ Group chat tables: conversation_members, group_keys (Feature 010)
--   ✅ Storage buckets: avatars (5MB limit, public read)
--   ✅ Functions: update_updated_at_column, create_user_profile, cleanup_old_audit_logs, check_rate_limit, record_failed_attempt, update_conversation_timestamp, assign_sequence_number
--   ✅ Admin RPC functions: admin_payment_stats, admin_auth_stats, admin_user_stats, admin_messaging_stats, admin_payment_trends, admin_audit_trends, admin_list_users, admin_messaging_trends, admin_overview
--   ✅ Triggers: on_auth_user_created, update_user_profiles_updated_at, on_message_inserted, before_message_insert, update_products_updated_at, update_orders_updated_at
--   ✅ RLS policies: All tables + storage.objects protected with auth.uid() (35 + 9 admin policies)
--   ✅ Admin RLS policies: 9 read-only policies for admin dashboard (is_admin check)
--   ✅ Avatar policies: 4 policies (user isolation + public read)
--   ✅ Messaging policies: 17 policies (E2E encryption, user isolation, 15-min edit window)
--   ✅ Group chat policies: 8 policies (membership access, key distribution)
--   ✅ Permissions: Authenticated users + service role (all tables)
--   ✅ Test user: test@example.com (primary, email confirmed)
--   ✅ Admin user: scripthammer (Feature 002 - welcome messages, is_admin = TRUE)
-- ============================================================================

-- Admin profile for system welcome messages (Feature 002)
-- Fixed UUID: 00000000-0000-0000-0000-000000000001
-- NOTE: Admin RLS policies use JWT claims from auth.users.raw_app_meta_data, NOT this column.
-- To grant admin access to a real user, run:
--   UPDATE auth.users SET raw_app_meta_data = raw_app_meta_data || '{"is_admin": true}'::jsonb WHERE id = '<user-uuid>';
-- The is_admin column on user_profiles is for application-level queries only.
--
-- Local-profile caveat, same story as PART 8: user_profiles.id has an FK to
-- auth.users(id). On Cloud the admin auth.users row already exists, so this
-- INSERT is fine. On a fresh local initdb the admin row is created post-boot
-- by scripts/seed-test-users.ts -- which then fires the on_auth_user_created
-- trigger to make a bare user_profiles row, at which point re-running this
-- file (or just this one statement) hits the ON CONFLICT DO UPDATE branch and
-- fills in username / is_admin. Either way, crashing initdb over it means
-- postinit never runs and the whole stack stays on 28P01. Soft-skip instead.
DO $seed_admin_profile$
BEGIN
  INSERT INTO user_profiles (id, username, display_name, welcome_message_sent, is_admin)
  VALUES ('00000000-0000-0000-0000-000000000001', 'scripthammer', 'ScriptHammer', TRUE, TRUE)
  ON CONFLICT (id) DO UPDATE SET is_admin = TRUE;
EXCEPTION
  WHEN foreign_key_violation THEN
    RAISE NOTICE
      'Skipping admin profile seed (no auth.users row ...001 yet: %). '
      'On the local profile this is expected -- scripts/seed-test-users.ts '
      'creates the admin user, then the on_auth_user_created trigger makes a '
      'bare profile row, then re-running this statement fills in is_admin.',
      SQLERRM;
END
$seed_admin_profile$;

-- ============================================================================
-- Feature 004 / Issue #29: Populate OAuth user profiles (one-time backfill)
-- Only updates NULL display_name for OAuth users.
-- Idempotent: Safe to run multiple times (FR-006).
--
-- Cascade mirrors src/lib/auth/oauth-utils.ts extractOAuthDisplayName():
--   full_name > name > user_name > preferred_username > email prefix > 'Anonymous User'
--
-- Provider notes:
--   - Google sets full_name AND name
--   - GitHub sets name (display name) AND user_name (the @handle) — without
--     user_name in the cascade, GitHub users with no GitHub display name
--     would fall through to email prefix even though the @handle is a
--     better identifier
--   - Other OIDC providers may set preferred_username
--
-- Note on runtime behavior: create_user_profile() (the on_auth_user_created
-- trigger) does NOT set display_name — it inserts only (id, created_at,
-- updated_at). So at signup display_name is NULL, and the runtime
-- populateOAuthProfile() in src/lib/auth/oauth-utils.ts is the sole
-- authoritative populator going forward. This UPDATE handles only the
-- one-time bootstrap for users who existed before that runtime path landed.
-- ============================================================================
UPDATE public.user_profiles p
SET
  display_name = COALESCE(
    NULLIF(TRIM(u.raw_user_meta_data->>'full_name'), ''),
    NULLIF(TRIM(u.raw_user_meta_data->>'name'), ''),
    NULLIF(TRIM(u.raw_user_meta_data->>'user_name'), ''),
    NULLIF(TRIM(u.raw_user_meta_data->>'preferred_username'), ''),
    NULLIF(split_part(u.email, '@', 1), ''),
    'Anonymous User'
  ),
  avatar_url = COALESCE(p.avatar_url, u.raw_user_meta_data->>'avatar_url')
FROM auth.users u
WHERE p.id = u.id
  AND p.display_name IS NULL
  AND u.raw_app_meta_data->>'provider' IS DISTINCT FROM 'email';

-- ============================================================================
-- PART 10: REALTIME CONFIGURATION
-- Enable realtime subscriptions for messaging tables
-- ============================================================================
--
-- Ported from SpokeToWork fork. Required for:
--   - useUnreadCount hook (subscribes to messages INSERT/UPDATE/DELETE)
--   - real-time conversation list updates
--   - typing indicator presence
--   - group membership changes
--   - friend request status changes
--
-- REPLICA IDENTITY FULL makes UPDATE/DELETE events carry the full row
-- payload (not just the primary key), so Realtime clients can inspect
-- what changed without a follow-up query.
--
-- ALTER PUBLICATION ADD TABLE is idempotent-guarded via pg_publication_tables
-- checks — running this migration twice won't double-add.

-- Create supabase_realtime publication if it doesn't exist.
-- Supabase Cloud normally provisions this, but the guard makes the
-- migration portable to self-hosted Postgres.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime'
  ) THEN
    CREATE PUBLICATION supabase_realtime;
  END IF;
END $$;

-- REPLICA IDENTITY FULL is required for Realtime UPDATE/DELETE events
-- to include the full row payload.
ALTER TABLE conversations REPLICA IDENTITY FULL;
ALTER TABLE conversation_members REPLICA IDENTITY FULL;
ALTER TABLE messages REPLICA IDENTITY FULL;
ALTER TABLE typing_indicators REPLICA IDENTITY FULL;
ALTER TABLE user_connections REPLICA IDENTITY FULL;

-- Add tables to the supabase_realtime publication.
-- Each ADD is guarded by a pg_publication_tables check so this block
-- is safe to re-run.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND tablename = 'conversations'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.conversations;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND tablename = 'conversation_members'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.conversation_members;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND tablename = 'messages'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.messages;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND tablename = 'typing_indicators'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.typing_indicators;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND tablename = 'user_connections'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.user_connections;
  END IF;

  -- Payment surfaces: live-update the /payment hub (PaymentHistory +
  -- SubscriptionManager) via postgres_changes. Without publication membership
  -- the realtime channel subscribes but never receives INSERT/UPDATE events.
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND tablename = 'payment_results'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.payment_results;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND tablename = 'subscriptions'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.subscriptions;
  END IF;
END $$;

-- ============================================================================
-- PART 11: LEGACY CLEANUP (#49 / #170)
-- ============================================================================
-- Pre-#49 leftovers from an old conflicting `00000000000000_rls_foundation.sql`
-- migration (since deleted): the legacy `profiles` / `audit_logs` tables and
-- the old `handle_new_user()` signup trigger function that fed them (plus its
-- `handle_updated_at()` helper + `profiles_updated_at` trigger). The canonical
-- schema uses `user_profiles` / `auth_audit_logs` written by
-- `create_user_profile()` (see PART 8 + the on_auth_user_created trigger).
--
-- A fresh install from this file never creates these objects, so this block is
-- ONLY to converge existing databases (prod) with a clean install. Verified
-- safe on prod 2026-07-04 by the schema-drift audit (#170): both tables held
-- ZERO real-user rows (audit_logs = 8263 legacy `user.signup` events, all
-- null/E2E; profiles = 16 E2E throwaways), no view/FK/canonical-function
-- referenced them, and handle_new_user was orphaned (no trigger fired it).
-- Dropping handle_new_user/handle_updated_at also clears their
-- function_search_path_mutable security-advisor flags.
-- NOTE (#286): no explicit `DROP TRIGGER ... ON public.profiles` here — its
-- IF EXISTS guards the TRIGGER, not the TABLE, so it ERRORs on a fresh install
-- where public.profiles never exists (aborting the single-transaction init).
-- DROP TABLE ... CASCADE below removes the legacy table and any trigger on it
-- on an existing (prod) DB.
DROP TABLE IF EXISTS public.audit_logs CASCADE;
DROP TABLE IF EXISTS public.profiles CASCADE;
-- ============================================================================
-- LEADS -- pre-sale booking intent (#562 T038, T040)
-- ============================================================================
-- A visitor who asks to book a call before buying anything. Feature 050 calls this a
-- "conversation record" (US-6); this is the table behind it.
--
-- NO CLIENT WRITE PATH AT ALL, which is T038's actual requirement and not a default.
-- The only writer is the `create-lead` Edge Function under the service role. There is
-- deliberately no `SECURITY DEFINER` RPC: the Edge Function is the reason none is needed,
-- and this repo's standing position is that SECURITY DEFINER to bypass RLS is a hack.
--
-- AND THE REVOKE IS LOAD-BEARING, not tidiness. Silence here would leave `anon` and
-- `authenticated` holding all seven privileges through `pg_default_acl` (#1039), which
-- means TRUNCATE -- and RLS does not gate TRUNCATE. That is exactly what #1073 found on
-- ten tables, `webhook_events` among them. A table nobody may read was one statement from
-- being erased by anybody. It also has a second effect worth knowing: `derive-intended-schema.mjs`
-- asserts grants only for tables this file has REVOKEd from, so a table without one is
-- invisible to the prod drift gate.
--
-- NO utm_* COLUMNS, BY REQUIREMENT (FR-024a). The outbound link may carry campaign
-- parameters; this table may not store them. The identifier that locates a row is not
-- retained as attribution.
CREATE TABLE IF NOT EXISTS leads (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  -- `link_opened` is the only status anything can set today. `scheduled` waits on a
  -- booking webhook that cannot currently attribute a booking to a lead at all -- Cal.com
  -- does not deliver the join identifier in its payload (see #562). It is defined here so
  -- the vocabulary is fixed, not because anything writes it yet.
  status       TEXT NOT NULL DEFAULT 'link_opened'
                 CHECK (status IN ('link_opened', 'scheduled', 'converted', 'abandoned')),
  -- Which surface the visitor asked from. Constrained rather than free text so a typo in a
  -- new caller fails loudly instead of quietly creating a category nobody aggregates.
  source       TEXT NOT NULL CHECK (source IN ('pricing', 'schedule', 'checkout')),
  -- The SKU they were looking at, when there was one. A general "book a call" has none.
  product_id   TEXT REFERENCES products(id),
  -- Both stay NULL until something can backfill them from a confirmed booking. Nothing
  -- can today, and a form in front of the click is precisely what US-6 avoids.
  name         TEXT,
  email        TEXT,
  scheduled_at TIMESTAMPTZ,
  booking_ref  TEXT,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_leads_created_at ON leads(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_leads_status ON leads(status);

ALTER TABLE leads ENABLE ROW LEVEL SECURITY;

-- The operator reads them; nobody writes them from a browser.
DROP POLICY IF EXISTS "Admin can view leads" ON leads;
CREATE POLICY "Admin can view leads" ON leads
  FOR SELECT
  USING (is_admin());

DROP POLICY IF EXISTS "Leads are not client-writable" ON leads;
CREATE POLICY "Leads are not client-writable" ON leads
  FOR ALL
  USING (false)
  WITH CHECK (false);

REVOKE ALL ON leads FROM anon, authenticated;
-- SELECT only, and only so the admin policy above has something to gate. Without a
-- column-level or table-level grant the policy can never grant anything: RLS narrows a
-- privilege that has to exist first (#1029, #1059).
GRANT SELECT ON leads TO authenticated;
GRANT ALL ON leads TO service_role;

-- `create-lead` rate-limits over this table (via `consume_rate_limit` since #1245 A3), so its
-- attempt_type must be a permitted literal. AN INLINE EDIT TO THE CREATE TABLE ABOVE
-- WOULD BE A SILENT NO-OP ON AN EXISTING DATABASE -- this DROP+ADD is the only form that
-- reaches production, which is why `contact_form` was added the same way at :635 after
-- #784 hit a 23514 on its first live call.
ALTER TABLE rate_limit_attempts
  DROP CONSTRAINT IF EXISTS rate_limit_attempts_attempt_type_check;
ALTER TABLE rate_limit_attempts
  ADD CONSTRAINT rate_limit_attempts_attempt_type_check
  CHECK (attempt_type IN ('sign_in', 'sign_up', 'password_reset', 'contact_form', 'booking_lead'));

-- ============================================================================
-- WEBHOOK_EVENTS ACCEPTS SCHEDULERS, NOT JUST PAYMENT PROVIDERS (#562 T036)
-- ============================================================================
-- `webhook_events` is the idempotency ledger: a (provider, provider_event_id) pair that has
-- been seen is not processed twice. Booking confirmations need the same protection as
-- payment events, and the CHECK permitted only 'stripe' and 'paypal'.
--
-- BOTH SCHEDULERS ARE ADMITTED, not just the one this deployment runs. `calendar.config.ts`
-- types the provider as 'calendly' | 'calcom' and supports both by design (#1100 moved THIS
-- site to Cal.com because Calendly's free plan allows one active event type and two were
-- needed). A fork on Calendly must not hit a CHECK violation for using a supported provider.
--
-- DROP+ADD, because an inline edit to the CREATE TABLE at :262 is a silent no-op on a
-- provisioned database — the file says so itself at :365-366 and :591-593, and #784 paid for
-- the lesson with a 23514 on its first live call.
--
-- The other three provider CHECKs are deliberately left alone. They already disagree with
-- each other (payment_results and payment_provider_config admit cashapp/chime; subscriptions
-- does not), and harmonising them is a separate decision with its own blast radius.
ALTER TABLE webhook_events
  DROP CONSTRAINT IF EXISTS webhook_events_provider_check;
ALTER TABLE webhook_events
  ADD CONSTRAINT webhook_events_provider_check
  CHECK (provider IN ('stripe', 'paypal', 'calcom', 'calendly'));

-- ============================================================================
-- BAND PAGE ANONYMOUS SONG VOTES (#1416, feature 054)
-- ============================================================================
-- /band lists the house band's songs and lets any visitor vote up or down on each one.
-- The page is a kid-safe route and every visitor counts as under 13 (COPPA, the United
-- States children's privacy law), so a vote carries NO identity: no account, no session,
-- no cookie, no address kept by us. The browser sends one plain POST to cast_band_vote and
-- remembers its own vote in its own storage, which never leaves the device.
--
-- WHAT IS STORED. Counters only: (song id, hour rounded down) -> up, down, requests. There
-- is no row per voter. A visitor who changes their vote sends the earlier direction as
-- `p_previous`; the function takes one off that column, so a counter in a later hour can be
-- below zero while the sum over all hours is right. That is deliberate, it is not a bug.
--
-- WHO CAN DO WHAT. RLS is on and there is NO policy, and every table privilege is revoked
-- from anon and authenticated, so nobody can read or write the table directly. The only way
-- in is cast_band_vote, which `anon` may run and nothing else. The tower reads the counters
-- with the service-role key (never in the repository or the page) and writes
-- public/data/band-votes-site.json.
--
-- ABUSE LIMIT WITHOUT AN IDENTIFIER. Each song takes at most 30 requests an hour and all
-- songs together 300. Past a cap the function records nothing and answers 'later'. A flood
-- cannot be traced to anyone, and cannot move a score far: the page also caps a song's site
-- votes at 25 points either way when it scores them.
--
-- THE SONG LIST IS FIXED HERE, and a test (BandSongs.test.tsx) fails when it and
-- public/data/band-ranking.json disagree. Adding a song means adding its id below in the
-- same pull request that adds it to the JSON, and applying this file again.
--
-- SECURITY DEFINER is needed: the caller has no table privilege. It is safe because the
-- function takes three text arguments, checks each against a fixed list, pins search_path,
-- and writes only to this table.
CREATE TABLE IF NOT EXISTS band_site_votes (
  song_id  TEXT        NOT NULL,
  hour     TIMESTAMPTZ NOT NULL,
  up       INT         NOT NULL DEFAULT 0,
  down     INT         NOT NULL DEFAULT 0,
  requests INT         NOT NULL DEFAULT 0,
  PRIMARY KEY (song_id, hour)
);

ALTER TABLE band_site_votes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE band_site_votes FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.cast_band_vote(
  p_song_id   TEXT,
  p_direction TEXT,
  p_previous  TEXT DEFAULT NULL
)
RETURNS TEXT
SECURITY DEFINER
SET search_path = public, pg_temp
LANGUAGE plpgsql
AS $$
DECLARE
  c_song_ids CONSTANT TEXT[] := ARRAY['jam-2', 'jam-1', 'jam-3', 'psy-1', 'alt-1', 'fusion-1', 'psy-2', 'duet-2', 'fusion-2', 'n03', 'n10', 'duet-1'];
  c_per_song_cap CONSTANT INT := 30;
  c_overall_cap  CONSTANT INT := 300;
  v_hour     TIMESTAMPTZ := date_trunc('hour', now());
  v_previous TEXT := NULLIF(p_previous, '');
  v_song_n   INT;
  v_total_n  INT;
BEGIN
  IF p_song_id IS NULL OR NOT (p_song_id = ANY (c_song_ids)) THEN
    RAISE EXCEPTION 'unknown song' USING ERRCODE = '22023';
  END IF;
  IF p_direction IS NULL OR p_direction NOT IN ('up', 'down') THEN
    RAISE EXCEPTION 'direction must be up or down' USING ERRCODE = '22023';
  END IF;
  IF v_previous IS NOT NULL AND v_previous NOT IN ('up', 'down') THEN
    RAISE EXCEPTION 'previous must be up, down or empty' USING ERRCODE = '22023';
  END IF;

  -- One writer at a time, so the two caps cannot be passed by votes that arrive together.
  PERFORM pg_advisory_xact_lock(hashtext('band_site_votes'));

  SELECT COALESCE(SUM(requests) FILTER (WHERE song_id = p_song_id), 0),
         COALESCE(SUM(requests), 0)
    INTO v_song_n, v_total_n
    FROM band_site_votes
   WHERE hour = v_hour;

  IF v_song_n >= c_per_song_cap OR v_total_n >= c_overall_cap THEN
    RETURN 'later';
  END IF;

  INSERT INTO band_site_votes AS b (song_id, hour, up, down, requests)
  VALUES (
    p_song_id,
    v_hour,
    (CASE WHEN p_direction = 'up'   THEN 1 ELSE 0 END)
      - (CASE WHEN v_previous = 'up'   AND p_direction <> v_previous THEN 1 ELSE 0 END),
    (CASE WHEN p_direction = 'down' THEN 1 ELSE 0 END)
      - (CASE WHEN v_previous = 'down' AND p_direction <> v_previous THEN 1 ELSE 0 END),
    1
  )
  ON CONFLICT (song_id, hour) DO UPDATE
    SET up       = b.up + EXCLUDED.up,
        down     = b.down + EXCLUDED.down,
        requests = b.requests + 1;

  RETURN 'ok';
END;
$$;

REVOKE ALL ON FUNCTION public.cast_band_vote(TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cast_band_vote(TEXT, TEXT, TEXT) TO anon;

-- ============================================================================
-- BAND PAGE VOTE TOTALS FOR THE DEPLOY (#1527)
-- ============================================================================
-- band_site_votes (section above) is closed to every client role, so the deploy that rewrites
-- public/data/band-ranking.json could only read it with the service-role key. That key is kept
-- out of workflows that run on code (service-role-key-not-in-pr-ci.test.js, #575), so the
-- deploy reads the totals through this function instead, with the public anon key.
--
-- WHAT IT RETURNS. One row per song that has any votes: (song_id, up, down), each count the sum
-- over all hours. Nothing else: no hour, no request count, no row per voter. The summed counts
-- are the same numbers the page already shows once a deploy has run, so nothing new is exposed.
-- A song's up or down can be below zero in one hour (a changed vote takes one off the old
-- side); the sum over all hours is right, so this sums before it returns.
--
-- WHO CAN DO WHAT. The function only reads. `anon` may run it and nothing else may
-- (authenticated and PUBLIC are revoked, as for cast_band_vote). The table stays closed.
--
-- SECURITY DEFINER is needed: the caller has no table privilege. It is safe because the function
-- takes no arguments, runs one fixed SELECT, writes nothing, and pins search_path.
CREATE OR REPLACE FUNCTION public.get_band_vote_totals()
RETURNS TABLE (song_id TEXT, up BIGINT, down BIGINT)
SECURITY DEFINER
STABLE
SET search_path = public, pg_temp
LANGUAGE sql
AS $$
  SELECT v.song_id, SUM(v.up)::BIGINT, SUM(v.down)::BIGINT
    FROM band_site_votes v
   GROUP BY v.song_id
   ORDER BY v.song_id;
$$;

REVOKE ALL ON FUNCTION public.get_band_vote_totals() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_band_vote_totals() TO anon;

-- ============================================================================
-- END-OF-FILE CLEANUP (not a section: never applied on its own)
-- ============================================================================
-- This banner ends the section above for the apply-migration-section workflow, which cuts
-- a section from its banner to the next banner. Without it the last section would run on
-- into the DROP FUNCTION ... CASCADE lines below.
DROP FUNCTION IF EXISTS public.handle_new_user() CASCADE;
DROP FUNCTION IF EXISTS public.handle_updated_at() CASCADE;

-- Commit the transaction - everything succeeded
COMMIT;
