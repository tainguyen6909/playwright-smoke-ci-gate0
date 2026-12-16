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

On Omarchy/Arch Linux hosts, Playwright, Chromium, and `node_modules/` are never installed on the host OS, and the user (`ntt`) is never added to the `docker` group. Running `sh scripts/run-in-docker.sh` performs a single `pkexec` escalation (triggering `omarchy-shell -q omarchy.polkit expect` when available) and runs `mcr.microsoft.com/playwright:v1.66.0-noble` in two isolated phases while cleaning up the container and temporary Docker volume (`pw-gate0-work-$$`) on exit or signal:

- **Phase A (Dependency Install):** Creates an isolated Docker volume (`pw-gate0-work-$$`) and runs with `--cap-drop=ALL`, `--security-opt=no-new-privileges:true`, and the repository mounted read-only (`:ro`). Copies `package.json` and `package-lock.json` into `/work` and executes `npm ci --ignore-scripts --no-audit --no-fund` without running lifecycle scripts or creating host `node_modules/`.
- **Phase B (Offline Test Execution):** Runs with `--network=none`, `--init`, `--shm-size=1g`, `--cap-drop=ALL`, `--security-opt=no-new-privileges:true`, `-e CI=1`, and the `:ro` source mount (no `--network=host`, no `/var/run/docker.sock`, no `~/.ssh` or host secrets). Copies `app/`, `tests/`, and `playwright.config.js` into `/work` and runs `npx playwright test --workers=2 --trace=on` against `127.0.0.1:4173` inside the container.
- **Artifact Extraction:** Wipes any stale `test-results/` and `playwright-report/` directories before `docker cp`, extracts `test-results/` and `playwright-report/` directly to the repository root, `chown`s them back to `$PKEXEC_UID` (`$CALLER_UID:$CALLER_GID`), and verifies non-empty `playwright-report/index.html` and `trace.zip` files.

## GitHub Actions CI (`.github/workflows/playwright.yml`)

- **Triggers:** `push` (`main`), `pull_request` (`main`), and `workflow_dispatch`.
- **Permissions & Runtime:** `permissions: contents: read`, `runs-on: ubuntu-latest`, `timeout-minutes: 5`, running directly inside `container: mcr.microsoft.com/playwright:v1.66.0-noble` (`options: --shm-size=1g`), with Node.js and Chromium preinstalled in the container image (no `setup-node`, `npm` cache, or `npx playwright install --with-deps chromium` step).
- **Steps:**
  1. Checkout repository via `actions/checkout@v4` with `persist-credentials: false`.
  2. Install dependencies safely via `npm ci --ignore-scripts --no-audit --no-fund`.
  3. Run Playwright smoke tests with traces via `npx playwright test --workers=2 --trace=on`.
  4. Upload two artifacts via `actions/upload-artifact@v4` (`if: always()`, `if-no-files-found: error`):
     - `playwright-traces` (`test-results/**/trace.zip`)
     - `playwright-report` (`playwright-report/`)

## Playwright Trace Viewer

While `playwright.config.js` defaults to `trace: 'retain-on-failure'` for local runs, both `scripts/run-in-docker.sh` and `.github/workflows/playwright.yml` pass `--trace=on` (matching `npm run test:trace`), so trace archives are always generated under `test-results/<test-folder>/trace.zip` alongside `playwright-report/index.html`. Inspect any Docker-extracted trace or downloaded `playwright-traces` CI artifact using Playwright in a compatible environment:

```sh
npx playwright show-trace test-results/<test-folder>/trace.zip
```
