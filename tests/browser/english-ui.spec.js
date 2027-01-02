import { test, expect } from './fixtures.js';

const OLD = ['Parchi padho', 'Band karo', 'Bhejo', 'Poora', 'Chahiye', 'Naya parchi', 'Photo kheenchho', 'Item chuno', 'Bol kar badlo'];

async function assertNoOld(page) {
  const body = await page.locator('body').innerText();
  for (const old of OLD) expect(body, old).not.toContain(old);
}

test('english-ui: scan list and capture show English labels only', async ({ goto, page }) => {
  await goto('#/scan');
  await expect(page.getByRole('button', { name: /New customer list/ })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Scan customer list' })).toBeVisible();
  await page.getByRole('button', { name: /New customer list/ }).click();
  await expect(page.getByRole('button', { name: /Take photo/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /Choose from gallery/ })).toBeVisible();
  await assertNoOld(page);
});

test('english-ui: warehouse step shows Required/Available and Full qty in English', async ({ goto, page }) => {
  await goto('#/');
  await page.evaluate(() => {
    const p = {
      id: 'english-ui-1', customer: 'English UI', tier: 'customer', stage: 'godown', pages: [],
      lines: [{ id: 'l1', text: 'Holder', size: null, qty: 5, qtyRaw: '5', confidence: null, warnings: [], pageIndex: 0, productId: null, freeText: 'Holder', freePrice: null, qtyAvailable: null, reviewed: true }],
      createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), doneAt: null, nameChecked: true, quoteId: null,
    };
    localStorage.setItem('pl.purchases.v1', JSON.stringify([p]));
  });
  await goto('#/scan/english-ui-1');
  await expect(page.locator('.godown-need')).toContainText('Required 5');
  await expect(page.getByRole('button', { name: 'Full qty' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Warehouse slip' })).toBeVisible();
  await assertNoOld(page);
});
