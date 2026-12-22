import { expect, test } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  const errors = [];
  const backend = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('request', (req) => {
    if (
      new URL(req.url()).origin !== 'http://127.0.0.1:4299' ||
      new URL(req.url()).pathname.startsWith('/rivet/') ||
      req.method() !== 'GET'
    )
      backend.push(req.url());
  });
  page.issues = { errors, backend };
});

test.afterEach(async ({ page }) => {
  expect(page.issues).toEqual({ errors: [], backend: [] });
});

async function capture(page, info, name) {
  await page.evaluate(() => document.fonts.ready.then(() => true));
  await page.screenshot({ path: info.outputPath(name + '.png'), animations: 'disabled' });
}

test('overview and failure timeline reflect the recording', async ({ page }, info) => {
  await page.goto('/');
  await expect(page.locator('.recharts-area-curve')).toBeVisible();
  await capture(page, info, 'overview');
  await page.getByRole('link', { name: 'Replay leader failure' }).click();
  await page.getByRole('button', { name: /Node \d+ elected/ }).click();
  await expect(page.getByText(/2 reporting/)).toBeVisible();
  await expect(page.getByText(/Recorded run.*3\/3/)).toHaveCount(0);
  await capture(page, info, 'election');
  await page.getByRole('button', { name: /HTTP 503/ }).click();
  await expect(page.getByText(/1 reporting/)).toBeVisible();
  await page.getByRole('button', { name: /keys readable/ }).click();
  await expect(page.getByText(/3 reporting/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Next' })).toBeDisabled();
});

test('keys paginate without writes and the failed read has a trace', async ({ page }) => {
  await page.goto('/#/keys');
  await page.getByRole('button', { name: 'Next page' }).click();
  await expect(page.getByText(/Page 2, 5 keys/)).toBeVisible();
  await page.getByRole('button', { name: 'release/channel' }).click();
  await expect(page.getByText('stable', { exact: true }).last()).toBeVisible();
  await expect(page.getByRole('button', { name: /Add key|Edit value|Delete/ })).toHaveCount(0);
  await page.getByRole('link', { name: 'Request Explorer' }).click();
  await page.getByLabel('Errors only').check();
  await expect(page.getByText('HTTP 503', { exact: true })).toBeVisible();
});

test('all mobile routes fit with local scrolling for wide tables', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto('/');
  await expect(page.locator('.recharts-area-curve')).toBeVisible();
  for (const name of [
    'Cluster',
    'Key Browser',
    'Storage Engine',
    'Request Explorer',
    'Failure Lab',
    'Benchmarks',
    'Event Logs',
    'Settings',
    'Overview',
  ]) {
    await page.getByRole('button', { name: 'Open navigation' }).click();
    await page.getByRole('link', { name, exact: true }).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(new RegExp(name, 'i'));
    await expect(page.locator('main')).not.toContainText('Loading…');
    const overflow = await page.locator('main').evaluate((el) => el.scrollWidth - el.clientWidth);
    expect(overflow, name).toBe(0);
  }
});

test('preview server exposes no live API proxy', async ({ request }) => {
  for (const endpoint of ['/rivet/lab/v1/lab/state', '/rivet/node/1/v1/cluster']) {
    const response = await request.get(endpoint, { headers: { accept: 'application/json' } });
    expect(response.status()).toBe(404);
  }
});
