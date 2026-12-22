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
  await page.goto('/#/overview');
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
  await page.goto('/#/overview');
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

test('landing replays real transitions and opens the recorded console', async ({ page }, info) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'RivetKV', exact: true })).toBeVisible();
  await expect(page.getByText('186,476')).toBeVisible();
  await expect(page.getByRole('img', { name: /Node 3 leader/ })).toBeVisible();
  await capture(page, info, 'landing');
  await page.screenshot({ path: info.outputPath('full.png'), fullPage: true });
  await page.getByRole('button', { name: 'Play failover' }).click();
  await expect(page.getByRole('button', { name: 'Continuous writes' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await page.getByRole('button', { name: 'Pause replay' }).click();
  await page.getByRole('button', { name: 'Node 3 stopped' }).click();
  await expect(page.getByRole('img', { name: /Node 3 offline/ })).toBeVisible();
  await page.getByRole('button', { name: 'Node 2 elected' }).click();
  await expect(page.getByRole('img', { name: /Node 2 leader/ })).toBeVisible();
  await page.getByRole('link', { name: 'Launch demo' }).last().click();
  await expect(page.getByRole('heading', { name: 'Overview' })).toBeVisible();
  await page.getByRole('link', { name: 'RivetKV home' }).click();
  await page.getByRole('link', { name: 'Open Failure Lab' }).click();
  await expect(page.getByRole('button', { name: 'Play run' })).toBeVisible();
});

test('architecture follows the source trace and charts display measured medians', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('link', { name: 'Architecture' }).click();
  await expect(page.locator('#architecture')).toBeInViewport();
  await page.getByRole('button', { name: /Commit with a majority/ }).click();
  await expect(page.getByText('raft_majority_ack')).toBeVisible();
  await page.getByRole('link', { name: 'Inspect trace' }).click();
  await expect(page.getByText('HTTP 204', { exact: true })).toBeVisible();
  await page.goBack();
  await page.getByRole('link', { name: 'Benchmarks' }).click();
  await expect(page.locator('#benchmarks')).toBeInViewport();
  await expect(page.locator('.bars')).toContainText('1,207.8 ops/s');
  await page.getByLabel('Metric', { exact: true }).selectOption('p99 latency');
  await expect(page.locator('.bars')).toContainText('541.08 ms');
  await page.getByLabel('Read ratio').selectOption('0.1');
  await expect(page.locator('.bars')).toContainText('479.81 ms');
  await page.getByLabel('Dataset').selectOption('128');
  await expect(page.locator('.bars')).not.toContainText('479.81 ms');
});

test('site adapts to narrow screens and tablet widths', async ({ page }, info) => {
  await page.goto('/');
  await expect(page.getByText('Replay failover', { exact: true })).toBeVisible();
  for (const width of [320, 375, 768, 900, 1024, 1280]) {
    await page.setViewportSize({ width, height: 850 });
    await page.evaluate(() => document.fonts.ready.then(() => true));
    expect(await page.evaluate(() => document.documentElement.scrollWidth), String(width)).toBe(width);
    if (width === 375 || width === 900) await capture(page, info, 'home-' + width);
  }
  await page.setViewportSize({ width: 375, height: 812 });
  await page.getByRole('button', { name: 'Open menu' }).click();
  await page.getByRole('link', { name: 'Benchmarks' }).click();
  await expect(page.locator('#benchmarks')).toBeInViewport();
  await expect(page.getByRole('button', { name: 'Open menu' })).toBeAttached();
});

test('demo can recover from a missing recording without a backend', async ({ page }) => {
  await page.route('**/replay.json', (route) => route.fulfill({ status: 404, body: '' }));
  await page.goto('/#/overview');
  await expect(page.getByText(/Recording unavailable/)).toBeVisible({ timeout: 15000 });
  await page.unroute('**/replay.json');
  await page.getByRole('button', { name: 'Retry' }).click();
  await expect(page.locator('.recharts-area-curve')).toBeVisible();
});
