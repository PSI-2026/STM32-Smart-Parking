import { expect, test } from '@playwright/test';
import type { APIRequestContext } from '@playwright/test';

// Only the test client drives the disposable simulator. The browser observes it over GET.
async function submit(request: APIRequestContext, commandId: string, action: object) {
  const headers = { Authorization: `Bearer ${process.env.PARKING_E2E_TOKEN!}` };
  const url = 'http://127.0.0.1:18000/api/v1/commands';
  const admission = await request.post(url, { data: { commandId, action }, headers });
  expect(admission.status()).toBe(202);

  let result: { status?: string; sessionId?: string } = {};
  await expect.poll(async () => {
    const response = await request.get(`${url}/${commandId}`, { headers });
    result = await response.json();
    return result.status;
  }, { timeout: 10000 }).toBe('done');
  return result.sessionId;
}

test('v1 diagnostic card shows P01 as free, occupied, or unknown', async ({ page }) => {
  let occupied = false;
  let unavailable = false;

  await page.route('**/api/v1/diagnostics/legacy', async route => {
    if (unavailable) return route.abort('failed');
    return route.fulfill({
      json: {
        profile: 'hybrid-v1-readonly',
        selected: true,
        enabled: true,
        readOnly: true,
        unitId: 1,
        protocolVersion: 256,
        connected: true,
        quality: 'reported',
        observedAt: Date.now(),
        ageMs: 0,
        staleAfterMs: 2000,
        deviceHealth: 1,
        physicalSlotId: 1,
        deviceKnown: true,
        occupied,
        rawRegisters: [1, 256, 1, Number(occupied), Number(occupied), 1],
        freshnessGuarantee: 'communication-only',
        message: 'UI test fixture',
      },
    });
  });

  await page.goto('http://127.0.0.1:15174');
  await page.getByLabel('Token de acces', { exact: true }).fill(process.env.PARKING_E2E_TOKEN!);
  await page.getByRole('button', { name: 'Conectează', exact: true }).click();

  const sensor = page.getByRole('region', { name: 'Senzor fizic v1.0' });
  await expect(sensor.getByText('P01 liber (raportat de placă)', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Intrare vehicul', exact: true })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Situația parcării' })).toHaveCount(0);

  occupied = true;
  await expect(sensor.getByText('P01 ocupat (raportat de placă)', { exact: true })).toBeVisible();

  unavailable = true;
  await expect(sensor.getByText('P01 necunoscut', { exact: true })).toBeVisible();
});

test('dashboard reads parking, sessions, payments and history from FastAPI', async ({ page, request }) => {
  await page.setViewportSize({ width: 1600, height: 900 });
  const browserMethods = new Set<string>();
  const pageErrors: string[] = [];
  page.on('request', request => {
    if (new URL(request.url()).pathname.startsWith('/api/')) browserMethods.add(request.method());
  });
  page.on('pageerror', error => pageErrors.push(error.message));
  await page.goto('http://127.0.0.1:15173');
  const parking = page.getByRole('region', { name: 'Situația parcării' });
  await expect(parking).toHaveCount(0);
  await page.getByLabel('Token de acces', { exact: true }).fill(process.env.PARKING_E2E_TOKEN!);
  await page.getByRole('button', { name: 'Conectează', exact: true }).click();
  await expect(page.getByRole('banner').getByRole('button', { name: 'Backend conectat', exact: true })).toBeVisible();
  await expect(page.getByText('Simulare backend', { exact: true })).toBeVisible();
  await expect(page.getByText('Capacitate disponibilă: 4', { exact: false })).toBeVisible();

  const sessionId = await submit(request, 'read-entry', { type: 'enter', plate: 'E2E TEST 1' });
  expect(sessionId).toBeTruthy();
  const row = page.getByRole('row').filter({ has: page.getByRole('cell', { name: 'P01', exact: true }) });
  await expect(row.getByText('Neplătit', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'P01, Ocupat', exact: true }).click();
  await expect(page.getByRole('textbox', { name: 'Caută după codul sesiunii sau loc' })).toHaveValue('P01');

  await submit(request, 'read-pay', { type: 'pay', sessionId });
  await expect(row.getByText('Plătit · demo', { exact: true })).toBeVisible();
  await expect(row.getByText(/^Achitat: 5,00\s+RON$/)).toBeVisible();
  await submit(request, 'read-exit', { type: 'exit', sessionId });
  await expect(row).toHaveCount(0);
  await expect(page.getByText('Capacitate disponibilă: 4', { exact: false })).toBeVisible();
  await page.getByRole('button', { name: 'Istoric', exact: true }).click();
  await expect(row.getByText('Încheiată', { exact: true })).toBeVisible();
  await expect(row.locator('code')).toHaveText(sessionId!.slice(0, 8).toUpperCase());
  await expect(row.getByText(/^Achitat: 5,00\s+RON$/)).toBeVisible();

  await page.getByRole('button', { name: 'Sistem', exact: true }).click();
  const gateway = page.locator('.node-card').filter({ hasText: 'Gateway' });
  await expect(gateway.getByText('Conectat', { exact: true })).toBeVisible();
  await expect(gateway).toHaveCSS('border-left-width', '3px');
  await expect(gateway).toHaveCSS('background-color', 'rgb(238, 245, 233)');
  await expect(page.getByRole('region', { name: 'Jurnal de evenimente' })).toBeVisible();
  await expect(page.getByRole('switch')).toHaveCount(0);
  await page.getByRole('button', { name: 'Testează conexiunea', exact: true }).click();
  await expect(page.getByText(/Conexiune reușită/)).toBeVisible();
  expect([...browserMethods]).toEqual(['GET']);
  expect(pageErrors).toEqual([]);
});

test('displays the unknown sensor readings reported by FastAPI in hardware mode', async ({ page }) => {
  await page.goto('http://127.0.0.1:15174');
  await page.getByLabel('Token de acces', { exact: true }).fill(process.env.PARKING_E2E_TOKEN!);
  await page.getByRole('button', { name: 'Conectează', exact: true }).click();
  await expect(page.getByText('Mod hardware', { exact: true })).toBeVisible();
  await expect(page.getByText('Capacitate disponibilă: necunoscută', { exact: false })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Intrare vehicul', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Simulare senzori', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Sistem', exact: true }).click();
  const gateway = page.locator('.node-card').filter({ hasText: 'Gateway' });
  await expect(gateway.getByText(/^Indisponibil/)).toBeVisible();
  await expect(gateway).toHaveCSS('border-left-color', 'rgb(138, 147, 158)');
  await expect(gateway).toHaveCSS('background-color', 'rgb(240, 242, 244)');
});

test('clears live data when the snapshot request fails', async ({ page }) => {
  await page.goto('http://127.0.0.1:15173');
  await page.getByLabel('Token de acces', { exact: true }).fill(process.env.PARKING_E2E_TOKEN!);
  await page.getByRole('button', { name: 'Conectează', exact: true }).click();
  const parking = page.getByRole('region', { name: 'Situația parcării' });
  await expect(parking).toBeVisible();
  await page.route('**/api/v1/snapshot', route => route.abort('failed'));
  await expect(parking).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Sesiuni de parcare' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Sistem', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Jurnal de evenimente' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Testează conexiunea', exact: true })).toBeVisible();
});

test('sign-in becomes a header menu that is available from both pages', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const prompt = 'Introdu tokenul pentru a vedea datele parcării.';
  const invalidMessage = 'Tokenul nu a fost acceptat. Verifică-l și încearcă din nou.';
  const initialProbe = page.waitForResponse(response => response.url().endsWith('/api/v1/snapshot') && response.status() === 401);
  await page.goto('http://127.0.0.1:15173');
  await initialProbe;
  const access = page.getByRole('region', { name: 'Acces backend' });
  const field = access.getByLabel('Token de acces');
  const connect = access.getByRole('button', { name: 'Conectează', exact: true });
  const header = page.getByRole('banner');
  const status = header.getByRole('button', { name: 'Backend conectat', exact: true });
  const disconnect = header.getByRole('button', { name: 'Deconectează', exact: true });
  await expect(access.getByRole('status')).toHaveText(prompt);
  await expect(disconnect).toHaveCount(0);

  let release!: () => void;
  const pendingRequest = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/api/v1/snapshot', async route => {
    if (route.request().headers().authorization === 'Bearer invalid-test-token') await pendingRequest;
    await route.continue();
  });
  await field.fill('invalid-test-token');
  try {
    await connect.click();
    await expect(access.getByRole('button', { name: 'Se conectează…' })).toBeDisabled();
  } finally {
    release();
  }
  await expect(access.getByRole('status')).toHaveText(invalidMessage);
  await expect(field).toHaveAttribute('aria-invalid', 'true');

  await field.fill(process.env.PARKING_E2E_TOKEN!);
  await connect.click();
  await expect(access).toHaveCount(0);
  await expect(status).toBeInViewport({ ratio: 1 });
  await expect(status).toHaveAttribute('aria-expanded', 'false');
  await expect(disconnect).not.toBeVisible();
  await status.click();
  await expect(disconnect).toBeVisible();
  await expect(disconnect).toHaveCSS('border-top-width', '0px');
  await status.press('Escape');
  await expect(disconnect).not.toBeVisible();
  await expect(status).toBeFocused();

  await page.getByRole('button', { name: 'Sistem', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Starea sistemului' })).toBeVisible();
  await expect(access).toHaveCount(0);
  await status.click();
  await disconnect.click();
  await expect(access.getByRole('status')).toHaveText(prompt);
  await expect(field).toBeFocused();
});

test('can log out with an unavailable backend and stays disconnected after recovery', async ({ page }) => {
  await page.clock.install();
  let offline = false;
  const authorization: (string | undefined)[] = [];
  await page.route('**/api/v1/snapshot', async route => {
    authorization.push(route.request().headers().authorization);
    if (offline) await route.abort('failed');
    else await route.continue();
  });
  await page.goto('http://127.0.0.1:15173');
  const field = page.getByLabel('Token de acces', { exact: true });
  const connect = page.getByRole('button', { name: 'Conectează', exact: true });
  const connected = page.getByRole('button', { name: 'Backend conectat', exact: true });
  const parking = page.getByRole('region', { name: 'Situația parcării' });
  await field.fill(process.env.PARKING_E2E_TOKEN!);
  await connect.click();
  await expect(connected).toBeVisible();
  await expect(parking).toBeVisible();

  offline = true;
  await expect(page.getByText('Datele backendului nu sunt disponibile.')).toBeVisible();
  await expect(parking).toHaveCount(0);
  await expect(connected).toHaveCount(0);
  const access = page.getByRole('button', { name: 'Acces backend', exact: true });
  await access.click();
  await page.getByRole('button', { name: 'Deconectează', exact: true }).click();
  await expect(access).toHaveCount(0);
  await expect(field).toBeFocused();
  await expect(field).toHaveValue('');

  const callsAtLogout = authorization.length;
  expect(authorization).toContain('Bearer ' + process.env.PARKING_E2E_TOKEN);
  offline = false;
  await page.clock.runFor(2000);
  expect(authorization).toHaveLength(callsAtLogout);
  await expect(parking).toHaveCount(0);

  await field.fill(process.env.PARKING_E2E_TOKEN!);
  await connect.click();
  await expect(connected).toBeVisible();
  await expect(parking).toBeVisible();
});
