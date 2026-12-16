# playwright-smoke-ci-gate0

[![Playwright Smoke CI](https://github.com/tainguyen6909/playwright-smoke-ci-gate0/actions/workflows/playwright.yml/badge.svg)](https://github.com/tainguyen6909/playwright-smoke-ci-gate0/actions/workflows/playwright.yml)

## Why This Project Exists

- **Problem:** Early-stage CI pipelines often skip browser smoke checks because Playwright pollutes host environments and flakes behind retries, or ship client UIs without CSP/DOM hardening or failure traces.
- **Solution:** Establishes a deterministic Gate 0 baseline (`127.0.0.1:4173`): a zero-runtime-dependency Node.js HTTP SPA enforcing strict CSP (`default-src 'self'`, `script-src 'self'`, `style-src 'self'`, `object-src 'none'`, `base-uri 'self'`, `frame-ancestors 'none'`) and safe DOM construction (`document.createElement`, `textContent`), verified by 5 smoke tests (`tests/smoke.spec.js`) with `retries: 0` and `--trace=on` inside a 2-phase isolated Docker harness (`mcr.microsoft.com/playwright:v1.66.0-noble`: Phase A read-only `npm ci --ignore-scripts`; Phase B `--network=none`, `--cap-drop=ALL`, `--security-opt=no-new-privileges:true`).
- **Proof:** Isolated 2-phase Docker execution passes with zero host `node_modules/` and extracts `playwright-report/index.html` plus `trace.zip` artifacts; GitHub Actions Run [`49771682612`](https://github.com/tainguyen6909/playwright-smoke-ci-gate0/actions/runs/49771682612) passed green in `40s`.

### Engineering Guarantees

- **Zero Flake Masking (`retries: 0`):** `playwright.config.js` sets `retries: 0` and `forbidOnly: !!process.env.CI` so failures surface immediately.
- **Zero Playwright Anti-Patterns:** `0` `waitForTimeout`, `0` `{ force: true }`, and `0` `networkidle` waits across `tests/smoke.spec.js`—only semantic locators (`getByRole`, `getByLabel`, `getByText`) and web-first assertions.
- **Supply-Chain Hardening (`--ignore-scripts`):** Both Docker Phase A and GitHub Actions run `npm ci --ignore-scripts --no-audit --no-fund`, backed by `permissions: contents: read` and `persist-credentials: false`.
- **Strict CSP & Safe DOM:** Enforces `default-src 'self'; script-src 'self'; style-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'`, `X-Content-Type-Options: nosniff`, and `Cache-Control: no-store`, updating DOM nodes exclusively via `document.createElement` and `textContent`.
- **Always-On Trace Viewer Artifacts:** Both Docker Phase B and GitHub Actions pass `--trace=on`, guaranteeing `playwright-report/index.html` and `test-results/**/trace.zip` for every run.

## Architecture & Pipeline Flow

```mermaid
flowchart LR
  Repo["Repository Source (:ro)"] --> PhaseA["Docker Phase A: npm ci --ignore-scripts"]
  PhaseA --> WorkVol["Ephemeral Volume (/work)"]
  WorkVol --> PhaseB["Docker Phase B: --network=none + --cap-drop=ALL"]
  PhaseB --> Tests["5 Smoke Tests (127.0.0.1:4173, retries: 0, --trace=on)"]
  Tests --> Extract["Extract playwright-report + trace.zip"]
  Repo --> Actions["GitHub Actions (playwright:v1.66.0-noble)"]
  Actions --> CIInstall["npm ci --ignore-scripts"]
  CIInstall --> CITests["npx playwright test --workers=2 --trace=on"]
  CITests --> CIArtifacts["Upload playwright-traces + playwright-report (40s green)"]
```

### Application & Test Components

- **`app/server.mjs`**: Zero-dependency Node.js HTTP server (`node:http`, `node:crypto`) serving the Release Gate Dashboard SPA (`GET /`, `GET /styles.css`, `GET /app.js`), health probe (`GET /healthz`), and session-isolated REST API (`/api/auth/*`, `/api/items*`). Enforces `16384`-byte JSON body limits, SHA-256 constant-time credential verification (`crypto.timingSafeEqual`), `HttpOnly; SameSite=Lax` session cookies, per-session workspace isolation, and clean `SIGTERM`/`SIGINT` shutdown.
- **`playwright.config.js`**: Configures Playwright Chromium (`headless: true`, `workers: 2`, `fullyParallel: true`, `retries: 0`, `forbidOnly: !!process.env.CI`, `trace: 'retain-on-failure'`, `list` + `html` reporters) and manages `node app/server.mjs` via `webServer`.
- **`tests/smoke.spec.js`**: 5 independent deterministic E2E smoke tests:
  1. Unauthenticated `/api/items` guard (`401`), invalid login alert, valid login + reload persistence.
  2. Create release gate item + reload persistence (`Total gates: 3`).
  3. Validation error (`role="alert"` + `aria-invalid="true"`) on blank/short titles and recovery.
  4. Status toggle (`pending` <-> `passed`) + status/search filtering + reload persistence.
  5. Delete item + reload persistence + sign-out session invalidation (`401`).

## Quick Start & Credentials

Start the standalone HTTP server locally:

```sh
npm start
# Serves Release Gate Dashboard at http://127.0.0.1:4173 (override port via PORT)
```

Default demo credentials (override via `DEMO_USER_EMAIL` / `DEMO_USER_PASSWORD`):

- **Email:** `qa@gate0.local`
- **Password:** `demo-gate0-access`

Available `npm` scripts:

- `npm start`: Start `node app/server.mjs` on `127.0.0.1:4173`
- `npm test`: Run `playwright test` (`workers: 2`, `retries: 0`)
- `npm run test:trace`: Run `playwright test --trace=on`

## Two-Phase Docker Isolation (`scripts/run-in-docker.sh`)

On Omarchy/Arch Linux hosts, Playwright, Chromium, and `node_modules/` are never installed on the host OS, and the local non-root user is never added to the `docker` group. Running `sh scripts/run-in-docker.sh` performs a single `pkexec` escalation (triggering `omarchy-shell -q omarchy.polkit expect` when available) and runs `mcr.microsoft.com/playwright:v1.66.0-noble` in two isolated phases while cleaning up the container and temporary Docker volume (`pw-gate0-work-$$`) on exit or signal:

- **Phase A (Dependency Install):** Creates an isolated Docker volume (`pw-gate0-work-$$`) and runs with `--cap-drop=ALL`, `--security-opt=no-new-privileges:true`, and the repository mounted read-only (`:ro`). Copies `package.json` and `package-lock.json` into `/work` and executes `npm ci --ignore-scripts --no-audit --no-fund` without running lifecycle scripts or creating host `node_modules/`.
- **Phase B (Offline Test Execution):** Runs with `--network=none`, `--init`, `--shm-size=1g`, `--cap-drop=ALL`, `--security-opt=no-new-privileges:true`, `-e CI=1`, and the `:ro` source mount (no `--network=host`, no `/var/run/docker.sock`, no host SSH keys or secrets). Copies `app/`, `tests/`, and `playwright.config.js` into `/work` and runs `npx playwright test --workers=2 --trace=on` against `127.0.0.1:4173` inside the container.
- **Artifact Extraction:** Wipes any stale `test-results/` and `playwright-report/` directories before `docker cp`, extracts both directly to the repository root, `chown`s them back to `$PKEXEC_UID` (`$CALLER_UID:$CALLER_GID`), and verifies non-empty `playwright-report/index.html` and `trace.zip` files.

## GitHub Actions CI (`.github/workflows/playwright.yml`)

- **Triggers:** `push` (`main`), `pull_request` (`main`), and `workflow_dispatch`.
- **Permissions & Runtime:** `permissions: contents: read`, `runs-on: ubuntu-latest`, `timeout-minutes: 5`, running directly inside `container: mcr.microsoft.com/playwright:v1.66.0-noble` (`options: --shm-size=1g`) with Node.js and Chromium preinstalled.
- **Steps:**
  1. Checkout repository via `actions/checkout@v4` with `persist-credentials: false`.
  2. Install dependencies safely via `npm ci --ignore-scripts --no-audit --no-fund`.
  3. Run Playwright smoke tests with traces via `npx playwright test --workers=2 --trace=on`.
  4. Upload `playwright-traces` (`test-results/**/trace.zip`) and `playwright-report` (`playwright-report/`) via `actions/upload-artifact@v4` (`if: always()`, `if-no-files-found: error`).
- **Verified CI Run:** [Run `49771682612`](https://github.com/tainguyen6909/playwright-smoke-ci-gate0/actions/runs/49771682612) passed (`success` / `green`) in `40s`, publishing `playwright-traces` and `playwright-report`.

## Playwright Trace Viewer

While `playwright.config.js` defaults to `trace: 'retain-on-failure'` for local runs, both `scripts/run-in-docker.sh` and `.github/workflows/playwright.yml` pass `--trace=on` (matching `npm run test:trace`), ensuring trace archives are generated under `test-results/<test-folder>/trace.zip` alongside `playwright-report/index.html`. Inspect any Docker-extracted trace or downloaded `playwright-traces` CI artifact using Playwright in a compatible environment:

```sh
npx playwright show-trace test-results/<test-folder>/trace.zip
```

## Playwright CI Portfolio Series

| Tier | Repository | Architecture & Scope | Verified Proof |
|---|---|---|---|
| **Gate 0 — Smoke Baseline** | [playwright-smoke-ci-gate0](https://github.com/tainguyen6909/playwright-smoke-ci-gate0) *(this repo)* | Zero-dep strict-CSP SPA (`127.0.0.1:4173`), 2-phase `--network=none` Docker isolation, 5 deterministic smoke tests (`retries: 0`, `--trace=on`) | GitHub Actions Run `49771682612` green in `40s` |
| **Tier 1 — Flaky CI Rescue** | [playwright-flaky-ci-rescue](https://github.com/tainguyen6909/playwright-flaky-ci-rescue) | `before-flaky-ci` -> `after-rescue` fix for 5 CI flakiness modes (`AbortController`/sequence/`aria-busy`, worker isolation, web-first locators, modal gating, static gate + 10x soak) | Baseline `4 failed, 1 passed` (`10.8s`) -> Rescued `5/5` + `50/50` soak (`54s` local Docker; Actions Run `49883128938` green in `71s`) |
| **Tier 2 — Sharded Regression** | [playwright-e2e-regression-sharded](https://github.com/tainguyen6909/playwright-e2e-regression-sharded) | `node:sqlite` WAL (`BEGIN IMMEDIATE`) portal (`127.0.0.1:4175`), 3-role RBAC `storageState`, `internal: true` `read_only` Compose (`0` host ports), 18 flows across 5 specs | `27/27` across 3 shards (`70s` local Docker); Actions Run `49890692584` `5/5` jobs green in `1m48s` (`7` artifacts incl. merged HTML + `27` traces) |
