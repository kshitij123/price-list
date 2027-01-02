import { test, expect } from './fixtures.js';
import { IDS } from '../fixtures/catalog.js';

// Fake Web Bluetooth GATT printer installed before app scripts (canPrint()
// must see it). Writes are captured on window.__btWrites (arrays of bytes).
async function installBluetooth(page, mode = 'ok') {
  await page.addInitScript((initialMode) => {
    window.__btMode = initialMode;
    window.__btWrites = [];
    window.__btResolve = null;
    const characteristic = {
      properties: { write: true, writeWithoutResponse: false },
      async writeValueWithResponse(chunk) {
        window.__btWrites.push(Array.from(new Uint8Array(chunk.buffer ?? chunk, chunk.byteOffset ?? 0, chunk.byteLength)));
        if (window.__btMode === 'fail-write' && window.__btWrites.length > 1) throw new Error('write blew up');
      },
      async writeValue(chunk) { return this.writeValueWithResponse(chunk); },
    };
    const service = { async getCharacteristic() { return characteristic; } };
    const gatt = {
      connected: false,
      async connect() { this.connected = true; return this; },
      disconnect() { this.connected = false; },
      async getPrimaryService() { return service; },
    };
    const device = { name: 'EC58B', gatt };
    window.__btDevice = device;
    Object.defineProperty(navigator, 'bluetooth', { configurable: true, value: {
      requestDevice() {
        if (window.__btMode === 'notfound') {
          return Promise.reject(new DOMException('no device', 'NotFoundError'));
        }
        if (window.__btMode === 'manual') {
          return new Promise((resolve) => { window.__btResolve = () => resolve(device); });
        }
        return Promise.resolve(device);
      },
    } });
  }, mode);
}

const flatWrites = (page) => page.evaluate(() => window.__btWrites.flat());
const writeText = async (page) => {
  const bytes = await flatWrites(page);
  return new TextDecoder().decode(new Uint8Array(bytes));
};

async function addToQuote(page, goto, searchText, addName) {
  await goto('#/');
  await page.getByLabel('Search products').fill(searchText);
  await expect(page.locator('#results')).toContainText(addName);
  await page.getByRole('button', { name: new RegExp(`Add .*${addName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}.*to quote`) }).click().catch(async () => {
    await page.getByRole('button', { name: /Add .* to quote/ }).first().click();
  });
}

async function openQuoteReceipt(page, goto, customer = 'Test Customer') {
  await goto('#/quotes');
  await page.fill('#qName', customer);
  await page.getByRole('button', { name: 'Preview receipt' }).click();
  const dialog = page.getByRole('dialog', { name: 'Preview receipt' });
  await expect(dialog).toBeVisible();
  return dialog;
}

test('quote receipt dialog: title, canvas width 384 non-blank, paper toggle redraws 576, options persist shop (not mobile), close removes', async ({ goto, page }) => {
  await addToQuote(page, goto, 'Alpha Basic Switch', 'Alpha Basic Switch');
  const dialog = await openQuoteReceipt(page, goto);

  const canvas = dialog.locator('canvas').first();
  await expect.poll(async () => canvas.evaluate(c => c.width)).toBe(384);
  const dark = await canvas.evaluate((c) => {
    const ctx = c.getContext('2d');
    const img = ctx.getImageData(0, 0, c.width, Math.min(c.height, 200));
    let n = 0;
    for (let i = 0; i < img.data.length; i += 4) if (img.data[i] < 128) n++;
    return n;
  });
  if (!(dark > 100)) throw new Error(`preview canvas looks blank (dark pixels=${dark})`);

  await dialog.getByLabel('Change paper size').selectOption('576');
  await expect.poll(async () => canvas.evaluate(c => c.width)).toBe(576);

  await dialog.getByRole('button', { name: 'Edit receipt details' }).click();
  await dialog.locator('[name="shop"]').fill('My Test Shop');
  await dialog.locator('[name="address"]').fill('1 Test Road');
  await dialog.locator('[name="mobile"]').fill('9999999999');
  await dialog.getByRole('button', { name: 'Apply details' }).click();
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('receipt.shop.v1') || '{}'));
  if (saved.shop !== 'My Test Shop') throw new Error(`shop not persisted: ${JSON.stringify(saved)}`);
  if ('mobile' in saved) throw new Error('mobile must be print-only, not persisted');

  await dialog.getByRole('button', { name: 'Close' }).click();
  await expect(dialog).toBeHidden();
  await expect.poll(async () => page.locator('dialog.receipt').count()).toBe(0);
});

test('thermal connect flow: dialog closes while picker open, reopens connected; print sends ESC/POS + GS v 0 header + text lines', async ({ goto, page }) => {
  await installBluetooth(page, 'manual');
  await addToQuote(page, goto, 'Alpha Basic Switch', 'Alpha Basic Switch');
  const dialog = await openQuoteReceipt(page, goto);

  await dialog.locator('[data-print]').click();
  await expect(dialog).toBeHidden(); // dialog closes while the picker is "open"
  await expect(page.getByRole('button', { name: 'Waiting for Bluetooth…' })).toBeVisible();
  await page.evaluate(() => window.__btResolve());
  await expect(dialog).toBeVisible();
  await expect(dialog.locator('[role="status"]')).toContainText('Connected to EC58B');
  await expect(dialog.locator('[data-print]')).toContainText('Print via Bluetooth');

  await dialog.locator('[data-print]').click();
  await expect(dialog.locator('[role="status"]')).toContainText(/Receipt sent to EC58B/);

  const bytes = await flatWrites(page);
  if (!(bytes[0] === 27 && bytes[1] === 64 && bytes[2] === 10)) throw new Error(`missing ESC/POS init, got ${bytes.slice(0, 5)}`);
  // GS v 0 raster header for the 384-wide logo strip: stride 48 = 384/8
  const gsIdx = bytes.findIndex((b, i) => b === 29 && bytes[i + 1] === 118 && bytes[i + 2] === 48);
  if (gsIdx < 0) throw new Error('no GS v 0 raster header in writes');
  if (!(bytes[gsIdx + 4] === 48 && bytes[gsIdx + 5] === 0)) throw new Error(`bad GS width bytes ${bytes.slice(gsIdx, gsIdx + 8)}`);
  const text = await writeText(page);
  for (const expected of ['Alpha Basic Switch', 'Rs.600', 'Total', 'Quotation for']) {
    if (!text.includes(expected)) throw new Error(`printed text missing "${expected}":\n${text.slice(0, 400)}`);
  }
});

test('picking slip print (text mode): item + Req qty + Avl blank, and NO prices', async ({ goto, page }) => {
  await installBluetooth(page, 'ok');
  await goto('#/');
  await page.evaluate(() => {
    const p = {
      id: 'parchi-print-1', customer: 'Slip Customer', tier: 'customer', stage: 'godown', pages: [],
      lines: [{ id: 'l1', text: 'Holder', size: null, qty: 18, qtyRaw: '18', confidence: null, warnings: [], pageIndex: 0, productId: 'alp-sw-600', freeText: null, freePrice: null, qtyAvailable: null, reviewed: true }],
      createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), doneAt: null,
    };
    localStorage.setItem('pl.purchases.v1', JSON.stringify([p]));
  });
  await goto('#/scan/parchi-print-1');
  await page.locator('#godownSlipBtn').click();
  await page.locator('#slip').click();
  const dialog = page.getByRole('dialog', { name: 'Warehouse slip' });
  await expect(dialog).toBeVisible();
  await expect.poll(async () => dialog.locator('canvas').first().evaluate(c => c.width)).toBe(384);

  await dialog.locator('[data-print]').click();
  await expect(dialog.locator('[role="status"]')).toContainText('Connected to EC58B');
  await dialog.locator('[data-print]').click();
  await expect(dialog.locator('[role="status"]')).toContainText(/Receipt sent/);

  const bytes = await flatWrites(page);
  if (!(bytes[0] === 27 && bytes[1] === 64)) throw new Error('missing ESC/POS init');
  const text = await writeText(page);
  if (!text.includes('Req 18')) throw new Error(`slip missing Req qty:\n${text}`);
  if (!text.includes('Avl ______')) throw new Error(`slip missing Avl blank:\n${text}`);
  if (/₹|Rs\./.test(text)) throw new Error(`picking slip must carry NO prices:\n${text}`);
});

test('WhatsApp PDF (quote): shared File has pdf name/header/trailer/image XObject with 384 width', async ({ goto, page }) => {
  await page.addInitScript(() => {
    window.__shared = null;
    navigator.canShare = (payload) => !!payload.files;
    navigator.share = async (payload) => { window.__shared = payload.files[0]; };
  });
  await addToQuote(page, goto, 'Alpha Basic Switch', 'Alpha Basic Switch');
  const dialog = await openQuoteReceipt(page, goto);
  await dialog.locator('[data-share]').click();
  await expect.poll(async () => page.evaluate(() => window.__shared?.name || '')).toBe('quotation-58mm.pdf');

  const info = await page.evaluate(async () => {
    const buf = new Uint8Array(await window.__shared.arrayBuffer());
    const head = new TextDecoder().decode(buf.slice(0, 8));
    const tail = new TextDecoder().decode(buf.slice(-8));
    const all = new TextDecoder().decode(buf);
    return { head, tail, hasImage: all.includes('/Type /XObject /Subtype /Image'), hasWidth: all.includes('/Width 384'), size: buf.length };
  });
  if (info.head !== '%PDF-1.4') throw new Error(`bad pdf header ${info.head}`);
  if (!info.tail.includes('%%EOF')) throw new Error(`bad pdf trailer ${info.tail}`);
  if (!info.hasImage || !info.hasWidth) throw new Error(`pdf missing image object: ${JSON.stringify(info)}`);

  // 80mm variant filename
  await dialog.getByLabel('Change paper size').selectOption('576');
  await dialog.locator('[data-share]').click();
  await expect.poll(async () => page.evaluate(() => window.__shared?.name || '')).toBe('quotation-80mm.pdf');
});

test('printer failure paths: picker NotFound -> friendly status + dialog restored + retry works; no bluetooth -> print hidden; mid-print failure -> interrupted', async ({ goto, page }) => {
  await installBluetooth(page, 'notfound');
  await addToQuote(page, goto, 'Alpha Basic Switch', 'Alpha Basic Switch');
  const dialog = await openQuoteReceipt(page, goto);

  await dialog.locator('[data-print]').click();
  await expect(dialog).toBeVisible();
  await expect(dialog.locator('[role="status"]')).toContainText(/No printer selected/);
  await page.evaluate(() => { window.__btMode = 'ok'; });
  await dialog.locator('[data-print]').click();
  await expect(dialog.locator('[role="status"]')).toContainText('Connected to EC58B');

  // mid-print write failure
  await page.evaluate(() => { window.__btMode = 'fail-write'; window.__btWrites = []; });
  await dialog.locator('[data-print]').click();
  await expect(dialog.locator('[role="status"]')).toContainText(/Printing interrupted/);
});

test('no navigator.bluetooth: Print button hidden with unsupported-browser guidance', async ({ goto, page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'bluetooth', { value: undefined, configurable: true });
  });
  await addToQuote(page, goto, 'Alpha Basic Switch', 'Alpha Basic Switch');
  const dialog = await openQuoteReceipt(page, goto);
  await expect(dialog.locator('[data-print]')).toBeHidden();
  await expect(dialog.locator('[role="status"]')).toContainText(/can’t print over Bluetooth/);
});

test('non-ASCII (Devanagari) name: text generator bails, printing falls back to raster GS v 0 blocks without error', async ({ goto, page }) => {
  await installBluetooth(page, 'ok');
  await addToQuote(page, goto, 'बल्ब', 'LED बल्ब');
  const dialog = await openQuoteReceipt(page, goto, 'ग्राहक');
  await dialog.locator('[data-print]').click();
  await expect(dialog.locator('[role="status"]')).toContainText('Connected to EC58B');
  await dialog.locator('[data-print]').click();
  await expect(dialog.locator('[role="status"]')).toContainText(/Receipt sent/);

  const bytes = await flatWrites(page);
  if (!(bytes[0] === 27 && bytes[1] === 64)) throw new Error('missing ESC/POS init');
  const gsCount = bytes.filter((b, i) => b === 29 && bytes[i + 1] === 118 && bytes[i + 2] === 48).length;
  if (gsCount < 1) throw new Error('raster fallback produced no GS v 0 blocks');
  const text = await writeText(page);
  if (text.includes('Rs.')) throw new Error('raster path should not contain text-mode lines');
});

test('final customer list print (simple text): qty x Rs. lines and Rs. total reach the printer', async ({ goto, page }) => {
  await installBluetooth(page, 'ok');
  await goto('#/');
  await page.evaluate(() => {
    const p = {
      id: 'parchi-print-2', customer: 'Final Customer', tier: 'customer', stage: 'final', pages: [],
      lines: [{ id: 'l1', text: 'Alpha Basic Switch', size: null, qty: 2, qtyRaw: '2', confidence: null, warnings: [], pageIndex: 0, productId: 'alp-sw-600', freeText: null, freePrice: null, qtyAvailable: 2, reviewed: true }],
      createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), doneAt: new Date().toISOString(),
    };
    localStorage.setItem('pl.purchases.v1', JSON.stringify([p]));
  });
  await goto('#/scan/parchi-print-2');
  await page.locator('#printFinal').click();
  const dialog = page.getByRole('dialog', { name: 'Final customer list' });
  await expect(dialog).toBeVisible();
  await dialog.locator('[data-print]').click();
  await expect(dialog.locator('[role="status"]')).toContainText('Connected to EC58B');
  await dialog.locator('[data-print]').click();
  await expect(dialog.locator('[role="status"]')).toContainText(/Receipt sent/);
  const text = await writeText(page);
  for (const expected of ['2 x Rs.600', 'Rs.1,200', 'Total']) {
    if (!text.includes(expected)) throw new Error(`final customer list text missing "${expected}":\n${text.slice(0, 300)}`);
  }
});
