# playwright-smoke-ci-gate0

Gate 0.1 reference repository demonstrating deterministic Playwright Chromium smoke tests, strict Content Security Policy (CSP) UI engineering, two-phase Docker isolation on Omarchy/Arch Linux, and GitHub Actions CI with Trace Viewer artifacts.

## Architecture

- **`app/server.mjs`**: Zero-dependency Node.js HTTP server (`node:http`, `node:crypto`) serving the Release Gate Dashboard SPA (`GET /`, `GET /styles.css`, `GET /app.js`), health probe (`GET /healthz`), and session-isolated REST API (`/api/auth/*`, `/api/items*`).
  - Enforces strict CSP (`default-src 'self'; script-src 'self'; style-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'`), `X-Content-Type-Options: nosniff`, and `Cache-Control: no-store`.
  - Updates DOM safely with `document.createElement` and `textContent` only.
  - Enforces `16384`-byte JSON body limits, SHA-256 constant-time credential verification, `HttpOnly; SameSite=Lax` session cookies, per-session workspace isolation, and clean `SIGTERM`/`SIGINT` shutdown.
- **`playwright.config.js`**: Configures Playwright Chromium (`headless: true`, `workers: 2`, `fullyParallel: true`, `retries: 0`, `forbidOnly: !!process.env.CI`, `trace: 'retain-on-failure'`, `list` + `html` reporters) and manages `node app/server.mjs` via `webServer`.
- **`tests/smoke.spec.js`**: Five independent deterministic E2E smoke tests using semantic locators (`getByRole`, `getByLabel`, `getByText`) and web-first assertions with zero `waitForTimeout` and zero `{ force: true }`:
  1. Unauthenticated `/api/items` guard (`401`), invalid login alert, valid login + reload persistence.
  2. Create release gate item + reload persistence (`Total gates: 3`).
  3. Validation error (`role="alert"` + `aria-invalid="true"`) on blank/short titles and recovery.
  4. Status toggle (`pending` <-> `passed`) + status/search filtering + reload persistence.
  5. Delete item + reload persistence + sign-out session invalidation (`401`).

## Two-Phase Docker Isolation (`scripts/run-in-docker.sh`)

On Omarchy/Arch Linux hosts, Playwright and Chromium are never installed on the host OS. `scripts/run-in-docker.sh` runs tests inside the pinned `mcr.microsoft.com/playwright:v1.66.0-noble` Ubuntu container with strict host-protection boundaries:

- **Phase 1 (Dependency Install — Networked Bridge):** Runs `npm ci --ignore-scripts` inside an ephemeral isolated container to install dependencies into an isolated volume/copy without executing untrusted lifecycle scripts and without polluting the host workspace with `node_modules/`.
- **Phase 2 (Test Execution — `--network=none`):** Runs `npx playwright test` against the local `127.0.0.1:4173` server inside the container with `--network=none` (no internet egress, no `--network=host`, no `/var/run/docker.sock` mount, no `~/.ssh` or host secrets mounted) and exports reports/traces to `artifacts-docker/`.

## GitHub Actions CI (`.github/workflows/playwright.yml`)

Runs on `ubuntu-latest` (`push` and `pull_request` on `main`):

1. Checks out repository and sets up Node.js (`22` / matching LTS) with `npm` caching.
2. Installs dependencies securely with `npm ci --ignore-scripts`.
3. Installs Chromium browser binary (`npx playwright install --with-deps chromium`).
4. Runs the Playwright smoke suite (`npm test`).
5. Uploads `playwright-report/` and `test-results/` (including traces) as workflow artifacts via `actions/upload-artifact` (`if: ${{ !cancelled() }}`).

## Playwright Trace Viewer

When a test fails (or when running `npm run test:trace`), Playwright saves trace archives under `test-results/` (or `artifacts-docker/test-results/`). Inspect any failure trace locally or from a CI artifact download with:

```sh
npx playwright show-trace test-results/<test-folder>/trace.zip
```
