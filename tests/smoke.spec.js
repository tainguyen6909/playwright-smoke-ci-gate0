import { test, expect } from '@playwright/test';

const EMAIL = process.env.DEMO_USER_EMAIL || 'qa@gate0.local';
const PASSWORD = process.env.DEMO_USER_PASSWORD || 'demo-gate0-access';

async function signIn(page) {
  await page.goto('/');
  await page.getByLabel('Email').fill(EMAIL);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Release gates' })).toBeVisible();
}

test('auth guard rejects unauthenticated requests, invalid login alerts, and valid login persists across reload', async ({ page }) => {
  const unauthRes = await page.request.get('/api/items');
  expect(unauthRes.status()).toBe(401);

  await page.goto('/');
  await page.getByLabel('Email').fill(EMAIL);
  await page.getByLabel('Password').fill('wrong-password');
  await page.getByRole('button', { name: 'Sign in' }).click();

  await expect(page.getByRole('alert')).toBeVisible();
  await expect(page.getByRole('alert')).toHaveText('Invalid credentials.');

  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();

  await expect(page.getByRole('heading', { name: 'Release gates' })).toBeVisible();
  await expect(page.getByText(EMAIL)).toBeVisible();
  await expect(page.getByText('Total gates: 2')).toBeVisible();
  await expect(page.getByRole('listitem')).toHaveCount(2);

  await page.reload();
  await expect(page.getByRole('heading', { name: 'Release gates' })).toBeVisible();
  await expect(page.getByText(EMAIL)).toBeVisible();
  await expect(page.getByRole('listitem')).toHaveCount(2);
});

test('create release gate item and persist across reload', async ({ page }) => {
  await signIn(page);

  await page.getByLabel('Gate title').fill('Enable API rate limiter');
  await page.getByLabel('Priority').selectOption('high');
  await page.getByRole('button', { name: 'Add gate' }).click();

  await expect(page.getByText('Total gates: 3')).toBeVisible();
  await expect(page.getByRole('listitem')).toHaveCount(3);
  const createdItem = page.getByRole('listitem').filter({ hasText: 'Enable API rate limiter' });
  await expect(createdItem).toBeVisible();
  await expect(createdItem).toContainText('high');
  await expect(createdItem).toContainText('pending');

  await page.reload();
  await expect(page.getByText('Total gates: 3')).toBeVisible();
  await expect(page.getByRole('listitem')).toHaveCount(3);
  await expect(page.getByRole('listitem').filter({ hasText: 'Enable API rate limiter' })).toBeVisible();
});

test('gate title validation shows alert and aria-invalid then clears on valid recovery', async ({ page }) => {
  await signIn(page);

  const titleInput = page.getByLabel('Gate title');
  await titleInput.fill('   ');
  await page.getByRole('button', { name: 'Add gate' }).click();

  await expect(page.getByRole('alert')).toBeVisible();
  await expect(page.getByRole('alert')).toContainText('Gate title is required');
  await expect(titleInput).toHaveAttribute('aria-invalid', 'true');

  await titleInput.fill('ab');
  await page.getByRole('button', { name: 'Add gate' }).click();

  await expect(page.getByRole('alert')).toBeVisible();
  await expect(page.getByRole('alert')).toContainText('Gate title is required');
  await expect(titleInput).toHaveAttribute('aria-invalid', 'true');

  await titleInput.fill('Verify CSP headers');
  await page.getByRole('button', { name: 'Add gate' }).click();

  await expect(titleInput).not.toHaveAttribute('aria-invalid', 'true');
  await expect(page.getByRole('alert')).toBeHidden();
  await expect(page.getByRole('listitem')).toHaveCount(3);
  await expect(page.getByRole('listitem').filter({ hasText: 'Verify CSP headers' })).toBeVisible();

  await page.reload();
  await expect(page.getByRole('listitem')).toHaveCount(3);
  await expect(page.getByRole('listitem').filter({ hasText: 'Verify CSP headers' })).toBeVisible();
});

test('status toggle persists across reload and status/search filters narrow visible gates', async ({ page }) => {
  await signIn(page);

  const webhookItem = page.getByRole('listitem').filter({ hasText: 'Verify checkout webhook' });
  await webhookItem.getByRole('button', { name: 'Mark passed' }).click();
  await expect(webhookItem).toContainText('passed');
  await expect(webhookItem.getByRole('button', { name: 'Mark pending' })).toBeVisible();

  await page.getByLabel('Status filter').selectOption('passed');
  await expect(page.getByRole('listitem')).toHaveCount(1);
  await expect(page.getByRole('listitem').filter({ hasText: 'Verify checkout webhook' })).toBeVisible();

  await page.getByLabel('Status filter').selectOption('pending');
  await expect(page.getByRole('listitem')).toHaveCount(1);
  await expect(page.getByRole('listitem').filter({ hasText: 'Audit auth rate limit' })).toBeVisible();

  await page.getByLabel('Status filter').selectOption('all');
  await page.getByLabel('Search query').fill('webhook');
  await expect(page.getByRole('listitem')).toHaveCount(1);
  await expect(page.getByRole('listitem').filter({ hasText: 'Verify checkout webhook' })).toBeVisible();

  await page.getByLabel('Search query').fill('');
  await expect(page.getByRole('listitem')).toHaveCount(2);

  await page.reload();
  const reloadedWebhook = page.getByRole('listitem').filter({ hasText: 'Verify checkout webhook' });
  await expect(reloadedWebhook).toContainText('passed');
  await expect(reloadedWebhook.getByRole('button', { name: 'Mark pending' })).toBeVisible();
});

test('delete item persists across reload and sign out invalidates session', async ({ page }) => {
  await signIn(page);

  const auditItem = page.getByRole('listitem').filter({ hasText: 'Audit auth rate limit' });
  await auditItem.getByRole('button', { name: 'Delete' }).click();

  await expect(page.getByText('Total gates: 1')).toBeVisible();
  await expect(page.getByRole('listitem')).toHaveCount(1);
  await expect(page.getByRole('listitem').filter({ hasText: 'Audit auth rate limit' })).toHaveCount(0);

  await page.reload();
  await expect(page.getByText('Total gates: 1')).toBeVisible();
  await expect(page.getByRole('listitem')).toHaveCount(1);
  await expect(page.getByRole('listitem').filter({ hasText: 'Audit auth rate limit' })).toHaveCount(0);

  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();

  const afterLogoutRes = await page.request.get('/api/items');
  expect(afterLogoutRes.status()).toBe(401);

  await page.reload();
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
});
