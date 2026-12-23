#!/bin/bash

# CI Validation Script
# Runs the CI checks locally to catch issues before pushing to GitHub.
#
# Approximates the GitHub Actions pipeline; it is not a mirror of it. ci.yml has
# steps this lacks (detect-project, test:scripts), and the chunk-parse check
# below lives in deploy.yml rather than ci.yml. Treat a green run here as "very
# likely green in CI", not a guarantee.

set -e  # Exit on any error

echo "🚀 Starting CI Validation..."
echo "================================"

# Colors for output
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
NC='\033[0m' # No Color

# The app service is renamed by scripts/rebrand.sh, so a fork cannot exec the
# template's original service name. Shared with the Git hooks and the other
# scripts that exec into the app — see the header there for why it is shared.
# shellcheck source=scripts/lib/compose-service.sh
. "$(dirname "${BASH_SOURCE[0]}")/lib/compose-service.sh"
COMPOSE_SERVICE=$(compose_service)
[ -n "$COMPOSE_SERVICE" ] || COMPOSE_SERVICE=scripthammer

# Track if we're in Docker or not
if [ -f /.dockerenv ]; then
    IN_DOCKER=true
else
    IN_DOCKER=false
fi

if [ "$IN_DOCKER" = false ]; then
    # A worktree made before .husky/post-checkout did this still has no .env, and
    # Compose then refuses every command (#1642). .git is a FILE only in a worktree.
    if [ -f .git ] && [ ! -f .env ]; then
        ./scripts/worktree-setup.sh
    fi
    # Exec into this checkout's app container when it is up, else start a one-off
    # one. A worktree usually has none running, and `exec` then failed under the
    # check's name ("ESLint failed") without running it (#1642).
    if docker compose ps --status running --services 2>/dev/null | grep -qx "$COMPOSE_SERVICE"; then
        APP=(docker compose exec -T "$COMPOSE_SERVICE")
    else
        echo "No running $COMPOSE_SERVICE container here: each check starts a one-off one."
        APP=(docker compose run --rm -T "$COMPOSE_SERVICE")
    fi
fi

# NOTE: do NOT add a `rm -rf .next` here. This script used to open with one
# (exec'd into the live dev container, so it wiped the running dev server's
# .next and 500'd every route on every push — #293). Its stated reason,
# "avoid permission issues", was obsolete: docker/Dockerfile:117-119 pre-creates
# /app/.next node-owned. Nothing below needs a clean .next — `next build` cleans
# its own distDir (cleanDistDir), and it now runs in its own container anyway.

# Function to run a check
run_check() {
    local name=$1
    local command=$2

    echo -e "\n${YELLOW}🔍 Running: ${name}${NC}"
    echo "--------------------------------"

    if [ "$IN_DOCKER" = true ]; then
        # Running inside Docker, execute directly
        if $command; then
            echo -e "${GREEN}✅ ${name} passed${NC}"
        else
            echo -e "${RED}❌ ${name} failed${NC}"
            exit 1
        fi
    else
        # Running outside Docker, go through Compose (see APP above)
        if "${APP[@]}" $command; then
            echo -e "${GREEN}✅ ${name} passed${NC}"
        else
            echo -e "${RED}❌ ${name} failed${NC}"
            exit 1
        fi
    fi
}

# Same, but runs the command verbatim on the host rather than exec'ing it into
# the dev container — for steps that drive docker themselves.
run_host_check() {
    local name=$1
    local command=$2

    echo -e "\n${YELLOW}🔍 Running: ${name}${NC}"
    echo "--------------------------------"

    if $command; then
        echo -e "${GREEN}✅ ${name} passed${NC}"
    else
        echo -e "${RED}❌ ${name} failed${NC}"
        exit 1
    fi
}

# 1. Lint check
run_check "ESLint" "pnpm lint"

# 2. Type check
# src/config/project-detected.ts is generated and ignored, so a fresh worktree or
# clone has none and four imports of it fail (#1642). ci.yml generates it first too.
run_check "Project detection" "node scripts/detect-project.js"
run_check "TypeScript type check" "pnpm type-check"

# 2b. Breakpoint drift. The script existed and already failed — CSS said the `sm`
# breakpoint was 430px while src/config/breakpoints.ts said 428px — and it was
# wired into no workflow and no hook, so nothing ever ran it (#373 B2).
run_check "Breakpoint config" "pnpm validate:breakpoints"

# 3. Unit tests — FULL RUN ONLY, never under --quick.
#
# --quick is what .husky/pre-push invokes, on every single push. This step is
# ~3m45s and `Test` re-runs the identical suite minutes later; it is the
# largest single duplication in the loop (#573). The fast checks above (lint,
# type-check, breakpoints — ~37s combined) stay, because catching a typo before
# burning a CI slot is worth 37 seconds. Re-running 4282 tests to learn what CI
# will tell you anyway is not.
#
# This also removes a reason to reach for `git push --no-verify`, which
# pre-push's own help text advertises — a gate routinely bypassed is not a gate.
if [ "$1" != "--quick" ]; then
    run_check "Unit tests" "pnpm test --run"
    run_check "Test coverage" "pnpm test:coverage"
fi

# 5. Production build — in its OWN container (#293).
#
# This must never be `docker compose exec scripthammer pnpm build`. That is the
# dev server's container; `next dev` and `next build` both own /app/.next, so the
# build wipes what the dev server is serving and every route 500s until it
# recompiles. That is what this script did on every push for months.
#
# The `builder` service is the same image with its own .next volume, so the two
# cannot collide. out/ still lands on the bind mount, so the chunk check below
# sees this build's output exactly as it would in CI.
if [ "$IN_DOCKER" = true ]; then
    # Already inside a container. That is fine — UNLESS it is the one serving
    # `next dev`, which is precisely the collision above. Check for the dev
    # server rather than for "am I in Docker": running this inside the builder
    # container is legitimate, running it inside the dev container is the bug.
    if pgrep -f 'next-server|next/dist/bin/next' >/dev/null 2>&1; then
        echo -e "\n${RED}❌ Refusing to build inside the dev-server container (#293).${NC}"
        echo -e "   It would wipe the .next this container is serving from and"
        echo -e "   500 every route. Run it from the host instead:"
        echo -e "     ${YELLOW}./scripts/validate-ci.sh $*${NC}"
        exit 1
    fi
    # MANIFEST_OUTPUT_DIR keeps this VALIDATION build from rewriting the tracked
    # public/manifest.json (#1114). The builder inherits NEXT_PUBLIC_BASE_PATH from .env,
    # which for a custom-domain deploy differs from what the deployed site serves — so the
    # generator rewrote start_url, scope and every icon in a TRACKED file, leaving the tree
    # dirty on EVERY push. Observed five times in one session, each one `git add -A` away
    # from shipping a manifest that breaks PWA install and offline in production.
    #
    # The seam already existed for exactly this (#931). This build only needs to prove the
    # build succeeds; it does not need its manifest kept, so it writes to a scratch path and
    # the committed artifact is left alone.
    #
    # Deliberately scoped to the pre-push gate rather than taught to the generator: a rebrand
    # LEGITIMATELY regenerates this file with a diverging base path (#985,
    # tests/rebrand/test-rebrand.sh), and a generator-side rule cannot tell that apart from
    # this accidental case.
    #
    # ROBOTS_OUTPUT_DIR is the SAME defect one artifact over (#1171). prebuild also runs
    # generate-sitemap.js, which writes the tracked public/robots.txt with a Sitemap line
    # derived from NEXT_PUBLIC_DEPLOY_URL. A worktree provisioned from .env.example does not
    # set that, so the line falls back to a github.io origin (#504) and every validation
    # build dirtied the tree again — the manifest fix was half the problem, and the half it
    # left behind was invisible here because this machine takes the host branch below.
    run_check "Production build" "env MANIFEST_OUTPUT_DIR=/tmp ROBOTS_OUTPUT_DIR=/tmp pnpm build"
else
    run_host_check "Production build" "docker compose run --rm -e MANIFEST_OUTPUT_DIR=/tmp -e ROBOTS_OUTPUT_DIR=/tmp builder pnpm build"
fi

# 5b. Browser-parseability of emitted chunks (#294). `next build` succeeds even
# when it emits a chunk the browser cannot PARSE (e.g. an inlined WASM binary as
# a template literal with octal escapes). That passes every check above and only
# fails at browser parse time — killing client JS on every route. This gate is
# the one that catches it.
run_check "Chunk parse check (#294)" "node scripts/check-chunks-parse.mjs"

# 5c. First-load budget (#291): three.js (2.66MB) must not ship in the initial
# payload of any non-3D route. `next build` never measured first-load JS, so
# three silently rode the initial vendor chunk on every route. This gate fails
# the push if it regresses (a lost cacheGroup entry or a new static three import).
run_check "First-load budget (#291)" "node scripts/check-first-load-budget.mjs"

# 6. Storybook build (optional - can be slow)
if [ "$1" != "--quick" ]; then
    run_check "Storybook build" "pnpm build-storybook"
fi

echo -e "\n================================"
echo -e "${GREEN}🎉 All CI checks passed!${NC}"
echo -e "Safe to push to GitHub.\n"
