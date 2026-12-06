import { expect, test } from '@playwright/test';

test('React → HTTP adapter → Vite proxy → FastAPI: enter, pay, exit', async ({ page }) => {
  const pageErrors: string[] = [];
  page.on('pageerror', error => pageErrors.push(error.message));
  await page.goto('http://127.0.0.1:15173');
  await expect(page.getByRole('button', { name: 'Intrare vehicul', exact: true })).toBeDisabled();
  await page.getByLabel('Token de acces', { exact: true }).fill(process.env.PARKING_E2E_TOKEN!);
  await page.getByRole('button', { name: 'Conectează API', exact: true }).click();
  await expect(page.getByText('API conectat · date furnizate de backend')).toBeVisible();
  await expect(page.getByText('Simulare backend', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Intrare vehicul', exact: true }).click();
  const entryDialog = page.getByRole('dialog', { name: 'Confirmă intrarea' });
  await expect(entryDialog.getByRole('textbox')).toHaveCount(0);
  await entryDialog.getByRole('button', { name: 'Autorizează intrarea', exact: true }).click();
  const row = page.getByRole('row').filter({ has: page.getByRole('cell', { name: 'P01', exact: true }) });
  await expect(row.getByText('Neplătit', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'P01, Ocupat', exact: true }).click();
  await expect(page.getByRole('textbox', { name: 'Caută după codul sesiunii sau loc' })).toHaveValue('P01');
  const sessionCode = await row.locator('code').innerText();
  await row.getByRole('button', { name: 'Plată demo', exact: true }).click();
  await expect(row.getByText('Plătit · demo', { exact: true })).toBeVisible();
  await expect(row.getByText(/^Achitat: 5,00\s+RON$/)).toBeVisible();
  await row.getByRole('button', { name: 'Autorizează ieșirea', exact: true }).click();
  await expect(row).toHaveCount(0);
  await expect(page.getByText('Capacitate disponibilă: 4', { exact: false })).toBeVisible();
  await page.getByRole('button', { name: 'Istoric', exact: true }).click();
  await expect(row.getByText('Încheiată', { exact: true })).toBeVisible();
  await expect(row.locator('code')).toHaveText(sessionCode);
  await expect(row.getByText(/^Achitat: 5,00\s+RON$/)).toBeVisible();
  await page.getByRole('button', { name: 'Curente', exact: true }).click();
  await expect(row).toHaveCount(0);
  await page.getByRole('button', { name: 'Sistem', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Date persistente' })).toBeDisabled();
  expect(pageErrors).toEqual([]);
});

test('hardware mode uses real backend unknown data and disables simulation controls', async ({ page }) => {
  await page.goto('http://127.0.0.1:15174');
  await page.getByLabel('Token de acces', { exact: true }).fill(process.env.PARKING_E2E_TOKEN!);
  await page.getByRole('button', { name: 'Conectează API', exact: true }).click();
  await expect(page.getByText('Mod hardware', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Intrare vehicul', exact: true })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Simulare senzori', exact: true })).toBeDisabled();
  await expect(page.getByText('Capacitate disponibilă: necunoscută', { exact: false })).toBeVisible();
  await page.getByRole('button', { name: 'Sistem', exact: true }).click();
  await expect(page.getByRole('switch')).toHaveCount(0);
});

test('lost command response resolves through polling without a second POST or invented ID', async ({ page }) => {
  await page.goto('http://127.0.0.1:15173');
  await page.getByLabel('Token de acces', { exact: true }).fill(process.env.PARKING_E2E_TOKEN!);
  await page.getByRole('button', { name: 'Conectează API', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Intrare vehicul', exact: true })).toBeEnabled();
  const posts: { commandId: string; action: { type: string; plate: string } }[] = [];
  await page.route('**/api/v1/commands', async route => {
    if (route.request().method() !== 'POST') return route.continue();
    posts.push(route.request().postDataJSON());
    await route.fetch(); // The real server has admitted the original request.
    await route.abort('failed'); // Only its response is lost.
  });
  await page.getByRole('button', { name: 'Intrare vehicul', exact: true }).click();
  await page.getByRole('button', { name: 'Autorizează intrarea', exact: true }).click();
  const row = page.getByRole('row').filter({ has: page.getByRole('cell', { name: 'P01', exact: true }) });
  await expect(row.getByText('Neplătit', { exact: true })).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(posts).toHaveLength(1);
  expect(posts[0].action).toEqual({ type: 'enter', plate: expect.stringMatching(/^R-[0-9A-F]{18}$/) });
  await expect(row).not.toContainText(posts[0].action.plate);
  expect(await page.evaluate(() => sessionStorage.getItem('parking.pending-command.v1'))).toBeNull();
});
