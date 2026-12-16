import http from 'node:http';
import crypto from 'node:crypto';

const HOST = '127.0.0.1';
const PORT = Number(process.env.PORT) || 4173;
const MAX_BODY_BYTES = 16384;
const SESSION_COOKIE = 'gate0_sid';

const DEMO_EMAIL = process.env.DEMO_USER_EMAIL || 'qa@gate0.local';
const DEMO_PASSWORD = process.env.DEMO_USER_PASSWORD || 'demo-gate0-access';

const CSP_POLICY = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "frame-ancestors 'none'",
].join('; ');

const VALID_PRIORITIES = new Set(['high', 'medium', 'low']);
const VALID_STATUSES = new Set(['pending', 'passed']);

/** @type {Map<string, { email: string, items: Array<{ id: string, title: string, priority: string, status: string }> }>} */
const sessions = new Map();

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const INDEX_HTML = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Release Gate Dashboard</title>
  <link rel="stylesheet" href="/styles.css" />
  <script type="module" src="/app.js"></script>
</head>
<body>
  <main class="container">
    <header class="page-header">
      <h1>Release Gate Dashboard</h1>
      <p class="subtitle">Gate 0 smoke harness for release readiness verification.</p>
    </header>

    <section id="auth-view" class="card" aria-labelledby="auth-heading" hidden>
      <h2 id="auth-heading">Sign in</h2>
      <form id="login-form" class="stack" novalidate>
        <div class="field">
          <label for="login-email">Email</label>
          <input id="login-email" name="email" type="email" autocomplete="username" placeholder="qa@gate0.local" required />
        </div>
        <div class="field">
          <label for="login-password">Password</label>
          <input id="login-password" name="password" type="password" autocomplete="current-password" placeholder="Enter access password" required />
        </div>
        <p id="login-error" class="alert" role="alert"></p>
        <div class="actions">
          <button id="login-submit" type="submit" class="btn-primary">Sign in</button>
        </div>
      </form>
    </section>

    <section id="workspace-view" class="stack" aria-labelledby="workspace-heading" hidden>
      <div class="card toolbar">
        <div>
          <h2 id="workspace-heading">Release gates</h2>
          <p class="meta">Signed in as <strong id="user-email"></strong></p>
        </div>
        <div class="toolbar-right">
          <span id="gate-count" class="count-badge" aria-live="polite">Total gates: 0</span>
          <button id="logout-btn" type="button" class="btn-secondary">Sign out</button>
        </div>
      </div>

      <section class="card" aria-labelledby="create-heading">
        <h3 id="create-heading">New release gate</h3>
        <form id="create-gate-form" class="stack" novalidate>
          <div class="form-row">
            <div class="field grow">
              <label for="gate-title">Gate title</label>
              <input id="gate-title" name="title" type="text" placeholder="e.g. Enable API rate limiter" required />
            </div>
            <div class="field">
              <label for="gate-priority">Priority</label>
              <select id="gate-priority" name="priority">
                <option value="high">High</option>
                <option value="medium" selected>Medium</option>
                <option value="low">Low</option>
              </select>
            </div>
          </div>
          <p id="gate-error" class="alert" role="alert"></p>
          <div class="actions">
            <button id="create-submit" type="submit" class="btn-primary">Add gate</button>
          </div>
        </form>
      </section>

      <section class="card stack" aria-label="Release gate controls and list">
        <div class="form-row">
          <div class="field">
            <label for="filter-status">Status filter</label>
            <select id="filter-status" name="status">
              <option value="all">All</option>
              <option value="pending">Pending</option>
              <option value="passed">Passed</option>
            </select>
          </div>
          <div class="field grow">
            <label for="filter-search">Search query</label>
            <input id="filter-search" name="search" type="search" placeholder="Filter by gate title..." />
          </div>
        </div>

        <ul id="gate-list" class="gate-list" aria-label="Release gate items"></ul>
        <p id="empty-state" class="empty-state" hidden>No release gates match the current filter.</p>
      </section>
    </section>
  </main>
</body>
</html>
`;

const STYLES_CSS = `*, *::before, *::after {
  box-sizing: border-box;
}

[hidden] {
  display: none !important;
}

body {
  margin: 0;
  font-family: system-ui, -apple-system, Segoe UI, Roboto, sans-serif;
  line-height: 1.5;
  color: #0f172a;
  background: #f1f5f9;
}

.container {
  max-width: 760px;
  margin: 0 auto;
  padding: 2rem 1rem 3rem;
}

.page-header {
  margin-bottom: 1.5rem;
}

.page-header h1 {
  margin: 0 0 0.25rem;
  font-size: 1.75rem;
  line-height: 1.2;
}

.subtitle, .meta {
  margin: 0;
  color: #334155;
  font-size: 0.95rem;
}

.card {
  background: #ffffff;
  border: 1px solid #cbd5e1;
  border-radius: 10px;
  padding: 1.25rem;
}

.card h2, .card h3 {
  margin: 0 0 0.75rem;
  font-size: 1.15rem;
}

.stack {
  display: flex;
  flex-direction: column;
  gap: 1rem;
}

.form-row {
  display: flex;
  flex-wrap: wrap;
  gap: 0.75rem;
  align-items: flex-end;
}

.field {
  display: flex;
  flex-direction: column;
  gap: 0.35rem;
}

.grow {
  flex: 1 1 240px;
}

label {
  font-weight: 600;
  font-size: 0.9rem;
  color: #0f172a;
}

input, select {
  width: 100%;
  min-height: 40px;
  padding: 0.5rem 0.75rem;
  border: 1px solid #64748b;
  border-radius: 6px;
  font: inherit;
  color: #0f172a;
  background: #ffffff;
}

input[aria-invalid="true"] {
  border-color: #b91c1c;
  background: #fef2f2;
}

input:focus-visible, select:focus-visible, button:focus-visible {
  outline: 3px solid #1d4ed8;
  outline-offset: 2px;
}

button {
  min-height: 40px;
  padding: 0.5rem 0.95rem;
  border-radius: 6px;
  border: 1px solid transparent;
  font: inherit;
  font-weight: 600;
  cursor: pointer;
}

button:disabled {
  opacity: 0.65;
  cursor: wait;
}

.btn-primary {
  background: #1d4ed8;
  color: #ffffff;
}

.btn-primary:hover {
  background: #1e40af;
}

.btn-secondary {
  background: #e2e8f0;
  border-color: #94a3b8;
  color: #0f172a;
}

.btn-secondary:hover {
  background: #cbd5e1;
}

.btn-danger {
  background: #b91c1c;
  color: #ffffff;
}

.btn-danger:hover {
  background: #991b1b;
}

.toolbar {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: center;
  gap: 1rem;
}

.toolbar-right {
  display: flex;
  align-items: center;
  gap: 0.75rem;
}

.count-badge {
  display: inline-block;
  padding: 0.35rem 0.7rem;
  border-radius: 999px;
  background: #e0e7ff;
  color: #1e3a8a;
  font-weight: 600;
  font-size: 0.875rem;
}

.alert {
  margin: 0;
  padding: 0.65rem 0.8rem;
  border-radius: 6px;
  border: 1px solid #fca5a5;
  background: #fef2f2;
  color: #991b1b;
  font-weight: 600;
  font-size: 0.925rem;
}

.alert:empty {
  padding: 0;
  border: 0;
  background: transparent;
}

.gate-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 0.65rem;
}

.gate-item {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: center;
  gap: 0.75rem;
  padding: 0.85rem 1rem;
  border: 1px solid #cbd5e1;
  border-radius: 8px;
  background: #f8fafc;
}

.gate-main {
  display: flex;
  flex-direction: column;
  gap: 0.35rem;
}

.gate-title {
  font-size: 1rem;
  color: #0f172a;
}

.gate-tags {
  display: flex;
  gap: 0.45rem;
  flex-wrap: wrap;
}

.tag {
  display: inline-block;
  padding: 0.15rem 0.55rem;
  border-radius: 999px;
  font-size: 0.8rem;
  font-weight: 600;
  border: 1px solid #94a3b8;
  background: #ffffff;
  color: #1e293b;
}

.tag-passed {
  background: #dcfce7;
  border-color: #16a34a;
  color: #14532d;
}

.tag-pending {
  background: #fef3c7;
  border-color: #d97706;
  color: #78350f;
}

.gate-actions {
  display: flex;
  gap: 0.5rem;
}

.empty-state {
  margin: 0;
  color: #475569;
  font-style: italic;
}
`;

const APP_JS = `const authView = document.getElementById('auth-view');
const workspaceView = document.getElementById('workspace-view');
const loginForm = document.getElementById('login-form');
const loginEmail = document.getElementById('login-email');
const loginPassword = document.getElementById('login-password');
const loginError = document.getElementById('login-error');
const loginSubmit = document.getElementById('login-submit');
const userEmail = document.getElementById('user-email');
const gateCount = document.getElementById('gate-count');
const logoutBtn = document.getElementById('logout-btn');
const createForm = document.getElementById('create-gate-form');
const gateTitle = document.getElementById('gate-title');
const gatePriority = document.getElementById('gate-priority');
const gateError = document.getElementById('gate-error');
const createSubmit = document.getElementById('create-submit');
const filterStatus = document.getElementById('filter-status');
const filterSearch = document.getElementById('filter-search');
const gateList = document.getElementById('gate-list');
const emptyState = document.getElementById('empty-state');

const state = {
  items: [],
  statusFilter: 'all',
  searchQuery: '',
};

async function requestJson(path, options = {}) {
  const res = await fetch(path, {
    credentials: 'same-origin',
    ...options,
    headers: {
      ...(options.body ? { 'content-type': 'application/json' } : {}),
      ...(options.headers || {}),
    },
  });
  const data = await res.json().catch(() => ({}));
  return { res, data };
}

function showAuthView() {
  workspaceView.hidden = true;
  authView.hidden = false;
  gateError.textContent = '';
  gateTitle.removeAttribute('aria-invalid');
  userEmail.textContent = '';
  state.items = [];
  state.statusFilter = 'all';
  state.searchQuery = '';
  filterStatus.value = 'all';
  filterSearch.value = '';
}

function showWorkspaceView(email) {
  authView.hidden = true;
  workspaceView.hidden = false;
  loginError.textContent = '';
  userEmail.textContent = email;
}

function renderItems() {
  gateCount.textContent = \`Total gates: \${state.items.length}\`;
  const query = state.searchQuery.trim().toLowerCase();
  const visible = state.items.filter((item) => {
    if (state.statusFilter !== 'all' && item.status !== state.statusFilter) return false;
    if (query && !item.title.toLowerCase().includes(query)) return false;
    return true;
  });

  gateList.replaceChildren();
  emptyState.hidden = visible.length > 0;

  for (const item of visible) {
    const li = document.createElement('li');
    li.className = 'gate-item';

    const main = document.createElement('div');
    main.className = 'gate-main';

    const title = document.createElement('strong');
    title.className = 'gate-title';
    title.textContent = item.title;

    const tags = document.createElement('div');
    tags.className = 'gate-tags';

    const priorityTag = document.createElement('span');
    priorityTag.className = 'tag';
    priorityTag.textContent = item.priority;

    const statusTag = document.createElement('span');
    statusTag.className = item.status === 'passed' ? 'tag tag-passed' : 'tag tag-pending';
    statusTag.textContent = item.status;

    tags.append(priorityTag, statusTag);
    main.append(title, tags);

    const actions = document.createElement('div');
    actions.className = 'gate-actions';

    const toggleBtn = document.createElement('button');
    toggleBtn.type = 'button';
    toggleBtn.className = 'btn-secondary';
    toggleBtn.textContent = item.status === 'passed' ? 'Mark pending' : 'Mark passed';
    toggleBtn.addEventListener('click', () => handleToggle(item));

    const deleteBtn = document.createElement('button');
    deleteBtn.type = 'button';
    deleteBtn.className = 'btn-danger';
    deleteBtn.textContent = 'Delete';
    deleteBtn.addEventListener('click', () => handleDelete(item));

    actions.append(toggleBtn, deleteBtn);
    li.append(main, actions);
    gateList.append(li);
  }
}

async function loadItems() {
  const { res, data } = await requestJson('/api/items');
  if (res.status === 401) {
    showAuthView();
    return false;
  }
  if (!res.ok) {
    gateError.textContent = data.error || 'Failed to load release gates.';
    return true;
  }
  gateError.textContent = '';
  state.items = Array.isArray(data.items) ? data.items : [];
  renderItems();
  return true;
}

async function handleToggle(item) {
  gateError.textContent = '';
  const nextStatus = item.status === 'passed' ? 'pending' : 'passed';
  const { res, data } = await requestJson(\`/api/items/\${encodeURIComponent(item.id)}\`, {
    method: 'PATCH',
    body: JSON.stringify({ status: nextStatus }),
  });
  if (res.status === 401) {
    showAuthView();
    return;
  }
  if (!res.ok) {
    gateError.textContent = data.error || 'Failed to update gate status.';
    return;
  }
  state.items = state.items.map((existing) => (existing.id === item.id ? data.item : existing));
  renderItems();
}

async function handleDelete(item) {
  gateError.textContent = '';
  const { res, data } = await requestJson(\`/api/items/\${encodeURIComponent(item.id)}\`, {
    method: 'DELETE',
  });
  if (res.status === 401) {
    showAuthView();
    return;
  }
  if (!res.ok) {
    gateError.textContent = data.error || 'Failed to delete gate.';
    return;
  }
  state.items = state.items.filter((existing) => existing.id !== item.id);
  renderItems();
}

loginForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  loginError.textContent = '';
  loginSubmit.disabled = true;
  try {
    const { res, data } = await requestJson('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({
        email: loginEmail.value,
        password: loginPassword.value,
      }),
    });
    if (!res.ok) {
      loginError.textContent = data.error || 'Invalid credentials.';
      return;
    }
    loginPassword.value = '';
    if (await loadItems()) {
      showWorkspaceView(data.user.email);
    }
  } catch {
    loginError.textContent = 'Unable to sign in. Please try again.';
  } finally {
    loginSubmit.disabled = false;
  }
});

createForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  gateError.textContent = '';
  gateTitle.removeAttribute('aria-invalid');

  const trimmed = gateTitle.value.trim();
  if (trimmed.length < 3 || trimmed.length > 80) {
    gateTitle.setAttribute('aria-invalid', 'true');
    gateError.textContent = 'Gate title is required (3–80 characters).';
    gateTitle.focus();
    return;
  }

  createSubmit.disabled = true;
  try {
    const { res, data } = await requestJson('/api/items', {
      method: 'POST',
      body: JSON.stringify({
        title: trimmed,
        priority: gatePriority.value,
      }),
    });
    if (res.status === 401) {
      showAuthView();
      return;
    }
    if (!res.ok) {
      gateTitle.setAttribute('aria-invalid', 'true');
      gateError.textContent = data.error || 'Unable to create release gate.';
      return;
    }
    gateTitle.value = '';
    gatePriority.value = 'medium';
    state.items.push(data.item);
    renderItems();
  } catch {
    gateError.textContent = 'Unable to create release gate.';
  } finally {
    createSubmit.disabled = false;
  }
});

filterStatus.addEventListener('change', () => {
  state.statusFilter = filterStatus.value;
  renderItems();
});

filterSearch.addEventListener('input', () => {
  state.searchQuery = filterSearch.value;
  renderItems();
});

logoutBtn.addEventListener('click', async () => {
  logoutBtn.disabled = true;
  try {
    await requestJson('/api/auth/logout', { method: 'POST' });
  } finally {
    logoutBtn.disabled = false;
    showAuthView();
  }
});

async function init() {
  try {
    const { res, data } = await requestJson('/api/auth/me');
    if (res.ok && data.user) {
      if (await loadItems()) {
        showWorkspaceView(data.user.email);
      }
      return;
    }
  } catch {}
  showAuthView();
}

init();
`;

function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const digestA = crypto.createHash('sha256').update(a).digest();
  const digestB = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(digestA, digestB);
}

function seedItems() {
  return [
    { id: crypto.randomUUID(), title: 'Verify checkout webhook', priority: 'high', status: 'pending' },
    { id: crypto.randomUUID(), title: 'Audit auth rate limit', priority: 'medium', status: 'pending' },
  ];
}

function send(res, status, contentType, body, extraHeaders = {}) {
  res.writeHead(status, {
    'Content-Type': contentType,
    'Content-Security-Policy': CSP_POLICY,
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'no-store',
    ...extraHeaders,
  });
  res.end(body);
}

function sendJson(res, status, payload, extraHeaders = {}) {
  send(res, status, 'application/json; charset=utf-8', JSON.stringify(payload), extraHeaders);
}

function parseCookies(cookieHeader) {
  const cookies = {};
  if (typeof cookieHeader !== 'string' || !cookieHeader) return cookies;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) cookies[key] = val;
  }
  return cookies;
}

function getSession(req) {
  const cookies = parseCookies(req.headers.cookie);
  const sid = cookies[SESSION_COOKIE];
  if (!sid) return null;
  const session = sessions.get(sid);
  return session ? { sid, session } : null;
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let bytes = 0;
    let settled = false;
    const chunks = [];

    req.on('data', (chunk) => {
      if (settled) return;
      bytes += chunk.length;
      if (bytes > MAX_BODY_BYTES) {
        settled = true;
        chunks.length = 0;
        req.pause();
        reject(new HttpError(413, 'Request body too large.'));
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      if (settled) return;
      settled = true;
      const raw = Buffer.concat(chunks).toString('utf8');
      try {
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          reject(new HttpError(400, 'Invalid JSON body.'));
          return;
        }
        resolve(parsed);
      } catch {
        reject(new HttpError(400, 'Invalid JSON body.'));
      }
    });

    req.on('error', () => {
      if (!settled) {
        settled = true;
        reject(new HttpError(400, 'Invalid request body.'));
      }
    });
  });
}

async function handleRequest(req, res) {
  const method = req.method || 'GET';
  const pathname = (req.url || '/').split('?', 1)[0];

  if (method === 'GET' && pathname === '/healthz') {
    return sendJson(res, 200, { ok: true });
  }
  if (method === 'GET' && pathname === '/') {
    return send(res, 200, 'text/html; charset=utf-8', INDEX_HTML);
  }
  if (method === 'GET' && pathname === '/styles.css') {
    return send(res, 200, 'text/css; charset=utf-8', STYLES_CSS);
  }
  if (method === 'GET' && pathname === '/app.js') {
    return send(res, 200, 'application/javascript; charset=utf-8', APP_JS);
  }

  if (method === 'POST' && pathname === '/api/auth/login') {
    const body = await readJsonBody(req);
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const password = typeof body.password === 'string' ? body.password : '';
    const emailOk = safeEqual(email, DEMO_EMAIL.trim().toLowerCase());
    const passOk = safeEqual(password, DEMO_PASSWORD);
    if (!emailOk || !passOk) {
      return sendJson(res, 401, { error: 'Invalid credentials.' });
    }
    const sid = crypto.randomBytes(24).toString('hex');
    const canonicalEmail = DEMO_EMAIL.trim();
    sessions.set(sid, { email: canonicalEmail, items: seedItems() });
    return sendJson(
      res,
      200,
      { user: { email: canonicalEmail } },
      { 'Set-Cookie': `${SESSION_COOKIE}=${sid}; HttpOnly; SameSite=Lax; Path=/` },
    );
  }

  if (method === 'GET' && pathname === '/api/auth/me') {
    const auth = getSession(req);
    if (!auth) return sendJson(res, 401, { error: 'Unauthorized.' });
    return sendJson(res, 200, { user: { email: auth.session.email } });
  }

  if (method === 'POST' && pathname === '/api/auth/logout') {
    const auth = getSession(req);
    if (auth) sessions.delete(auth.sid);
    return sendJson(
      res,
      200,
      { ok: true },
      { 'Set-Cookie': `${SESSION_COOKIE}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0` },
    );
  }

  if (pathname === '/api/items') {
    const auth = getSession(req);
    if (!auth) return sendJson(res, 401, { error: 'Unauthorized.' });

    if (method === 'GET') {
      return sendJson(res, 200, { items: auth.session.items });
    }
    if (method === 'POST') {
      const body = await readJsonBody(req);
      const title = typeof body.title === 'string' ? body.title.trim() : '';
      if (title.length < 3 || title.length > 80) {
        return sendJson(res, 400, { error: 'Gate title is required (3–80 characters).' });
      }
      const priority = body.priority === undefined ? 'medium' : body.priority;
      if (typeof priority !== 'string' || !VALID_PRIORITIES.has(priority)) {
        return sendJson(res, 400, { error: 'Invalid priority.' });
      }
      const item = { id: crypto.randomUUID(), title, priority, status: 'pending' };
      auth.session.items.push(item);
      return sendJson(res, 201, { item });
    }
    return sendJson(res, 405, { error: 'Method not allowed.' });
  }

  const itemMatch = pathname.match(/^\/api\/items\/([^/]+)$/);
  if (itemMatch) {
    const auth = getSession(req);
    if (!auth) return sendJson(res, 401, { error: 'Unauthorized.' });
    let itemId;
    try {
      itemId = decodeURIComponent(itemMatch[1]);
    } catch {
      throw new HttpError(400, 'Invalid item identifier.');
    }

    if (method === 'PATCH') {
      const body = await readJsonBody(req);
      if (typeof body.status !== 'string' || !VALID_STATUSES.has(body.status)) {
        return sendJson(res, 400, { error: 'Invalid status.' });
      }
      const item = auth.session.items.find((entry) => entry.id === itemId);
      if (!item) return sendJson(res, 404, { error: 'Gate item not found.' });
      item.status = body.status;
      return sendJson(res, 200, { item });
    }

    if (method === 'DELETE') {
      const idx = auth.session.items.findIndex((entry) => entry.id === itemId);
      if (idx === -1) return sendJson(res, 404, { error: 'Gate item not found.' });
      auth.session.items.splice(idx, 1);
      return sendJson(res, 200, { ok: true });
    }

    return sendJson(res, 405, { error: 'Method not allowed.' });
  }

  return sendJson(res, 404, { error: 'Not found.' });
}

const server = http.createServer((req, res) => {
  handleRequest(req, res).catch((err) => {
    if (err instanceof HttpError) {
      const extra = err.status === 413 ? { Connection: 'close' } : {};
      sendJson(res, err.status, { error: err.message }, extra);
      if (err.status === 413) res.once('finish', () => req.destroy());
      return;
    }
    sendJson(res, 500, { error: 'Internal server error.' });
  });
});

function shutdown() {
  server.close(() => process.exit(0));
  server.closeAllConnections?.();
}

process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);

server.listen(PORT, HOST, () => {
  process.stdout.write(`Release Gate Dashboard listening on ${HOST}:${PORT}\n`);
});
