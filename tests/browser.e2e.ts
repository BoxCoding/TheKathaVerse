import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright-core';

const browserPath = [
  process.env.KV_CHROME_EXECUTABLE, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome', '/usr/bin/chromium',
].find((value): value is string => !!value && existsSync(value));

test('desktop and mobile Studio create a project, approve the pilot and render a downloadable preview', { timeout: 120000 }, async () => {
  assert.ok(browserPath, 'Install Chrome or set KV_CHROME_EXECUTABLE.');
  const data = await mkdtemp(join(tmpdir(), 'kathaverse-browser-'));
  const reservation = createServer();
  await new Promise<void>((resolve, reject) => { reservation.once('error', reject); reservation.listen(0, '127.0.0.1', resolve); });
  const port = (reservation.address() as AddressInfo).port;
  await new Promise<void>((resolve) => reservation.close(() => resolve()));
  const url = `http://127.0.0.1:${port}`;
  const env = { ...process.env, KV_DATA_DIR: data, KV_PORT: String(port), KV_OWNER_PASSWORD: '' };
  const server = spawn(process.execPath, ['server/index.ts'], { env, stdio: 'inherit' });
  const worker = spawn(process.execPath, ['server/worker.ts'], { env, stdio: 'inherit' });
  const errors: string[] = [];
  let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
  try {
    let healthy = false;
    for (let attempt = 0; attempt < 40 && !healthy; attempt++) {
      healthy = await fetch(url + '/api/health').then((response) => response.ok).catch(() => false);
      if (!healthy) await delay(100);
    }
    assert.ok(healthy, 'Studio HTTP server did not start.');
    browser = await chromium.launch({ executablePath: browserPath });
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto(url);
    await page.getByRole('heading', { name: 'Kal Se Aaya Phone', exact: true }).waitFor();
    assert.equal(await page.locator('nav a').count(), 18);
    if (process.env.KV_UI_SCREENSHOT) await page.screenshot({ path: process.env.KV_UI_SCREENSHOT, fullPage: true });
    await page.getByRole('button', { name: 'New project', exact: true }).click();
    await page.getByLabel('Working title').fill('Window Test Film');
    await page.getByLabel('Original premise').fill('A sound engineer finds a message hidden in a building’s room tone.');
    await page.getByRole('dialog', { name: 'New project' }).getByRole('button', { name: 'Create project', exact: true }).click();
    await page.getByRole('heading', { name: 'Production brief' }).waitFor();
    assert.match(await page.locator('main').innerText(), /sound engineer/);
    await page.reload();
    await page.getByRole('heading', { name: 'Production brief' }).waitFor();
    assert.match(await page.locator('main').innerText(), /sound engineer/);
    await page.getByLabel('Active project').selectOption({ label: 'Kal Se Aaya Phone' });
    await page.getByRole('button', { name: 'Approve direction', exact: true }).click();
    await page.getByText('Approved on revision 1').waitFor();
    await page.getByRole('link', { name: 'Three-Hook Lab', exact: true }).click();
    await page.getByRole('button', { name: 'Approve script', exact: true }).click();
    await page.getByText('Approved on revision 1').waitFor();
    await page.getByRole('link', { name: 'Virtual Actor Studio', exact: true }).click();
    await page.getByRole('button', { name: 'Approve cast', exact: true }).click();
    await page.getByText('Approved on revision 1').waitFor();
    await page.getByRole('link', { name: 'Storyboard Studio', exact: true }).click();
    await page.getByRole('button', { name: 'Approve storyboard', exact: true }).click();
    await page.getByText('Approved on revision 1').waitFor();
    await page.getByRole('link', { name: 'Film Editor', exact: true }).first().click();
    await page.getByRole('button', { name: 'Render preview', exact: true }).click();
    await page.getByRole('link', { name: 'Export bundle', exact: true }).waitFor({ timeout: 75000 });
    const source = await page.locator('video source').getAttribute('src');
    assert.ok(source);
    const bytes = await page.request.get(url + source, { headers: { Range: 'bytes=0-63' } });
    assert.equal(bytes.status(), 206);
    assert.equal((await bytes.body()).length, 64);
    const bundle = await page.getByRole('link', { name: 'Export bundle', exact: true }).getAttribute('href');
    assert.ok(bundle);
    assert.equal((await page.request.head(url + bundle)).status(), 200);
    await page.getByRole('heading', { name: 'Production cut', exact: true }).waitFor();
    await page.getByRole('heading', { name: 'Timeline revisions' }).waitFor();
    await page.getByRole('link', { name: 'Video Generation', exact: true }).click();
    await page.getByText(/10 shots · .* final runtime · .* planned generation/).waitFor();
    await page.getByLabel('Media role').selectOption({ label: 'Shot first frame' });
    assert.equal(await page.getByLabel('Applies to').locator('option').count(), 10);
    await page.getByRole('link', { name: 'Publishing Studio' }).click();
    await page.getByRole('heading', { name: 'YouTube connections' }).waitFor();
    await page.getByRole('heading', { name: 'Approve a YouTube operation' }).waitFor();
    assert.deepEqual(errors, []);

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(url);
    await page.getByRole('button', { name: 'Open navigation' }).click();
    await page.getByRole('link', { name: 'Legacy Revival' }).click();
    await page.getByRole('heading', { name: 'Legacy Channel Revival' }).waitFor();
    await page.getByText('Hima das goes to final').waitFor();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  } finally {
    await browser?.close();
    for (const process of [worker, server]) await new Promise<void>((resolve) => {
      if (process.exitCode !== null || process.signalCode) { resolve(); return; }
      process.once('exit', () => resolve()); process.kill('SIGTERM');
    });
    await rm(data, { recursive: true, force: true });
  }
});
