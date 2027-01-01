import { test, expect } from './fixtures.js';

// Voice-edit INLINE panel in the Scan wizard: no dialog/page — the parchi stays
// visible above while recording (progress bar inline), transcript + proposed
// changes (diff) show in the panel at the bottom, Apply edits the lines above.
// Stubbed mic (fake MediaRecorder) + intercepted POST /api/voice/edit.
let seq = 0;
const line = (over = {}) => ({
  id: `vline-${++seq}`, text: '', size: null, qty: null, qtyRaw: '', confidence: null,
  warnings: [], pageIndex: 0, productId: null, freeText: null, freePrice: null,
  qtyAvailable: null, reviewed: false, ...over,
});

const purchase = () => ({
  id: 'parchi-voice-1', customer: 'Voice Customer', tier: 'customer', stage: 'review', pages: [],
  lines: [
    line({ id: 'vline-1', text: 'Wire 2.5mm Red', qty: 6 }),
    line({ id: 'vline-2', text: '12 module plate', qty: 1 }),
  ],
  createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), doneAt: null,
});

async function seed(page, goto, p) {
  await goto('#/');
  await page.evaluate((pur) => {
    const list = JSON.parse(localStorage.getItem('pl.purchases.v1') || '[]');
    list.unshift(pur);
    localStorage.setItem('pl.purchases.v1', JSON.stringify(list));
  }, p);
  await goto(`#/scan/${p.id}`);
}

async function stubMic(page) {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'mediaDevices', {
      value: { getUserMedia: async () => ({ getTracks: () => [{ stop() {} }] }) },
    });
    window.MediaRecorder = class {
      static isTypeSupported() { return true; }
      constructor(_stream, opts = {}) { this.mimeType = opts.mimeType || 'audio/webm'; this.state = 'inactive'; }
      start() {
        this.state = 'recording';
        queueMicrotask(() => this.ondataavailable?.({ data: new Blob(['x'], { type: this.mimeType }) }));
      }
      stop() {
        if (this.state === 'inactive') return;
        this.state = 'inactive';
        queueMicrotask(() => this.onstop?.());
      }
    };
  });
}

const storedLines = (page) => page.evaluate(() => {
  const list = JSON.parse(localStorage.getItem('pl.purchases.v1') || '[]');
  return list.find((p) => p.id === 'parchi-voice-1')?.lines;
});

test('inline voice panel: record with progress -> transcript + exact diff at bottom -> Apply edits lines above -> Undo restores (no dialog ever)', async ({ goto, page }) => {
  await stubMic(page);
  let sentBody = null;
  await page.route('**/api/voice/edit', async (route) => {
    sentBody = route.request().postDataJSON();
    await route.fulfill({
      status: 200, contentType: 'application/json',
      body: JSON.stringify({
        transcript: 'wire 6 se 4 kar do, plate hata do, 16A switch aur add karo',
        ops: [
          { op: 'setQty', lineId: 'vline-1', qty: 4 },
          { op: 'removeLine', lineId: 'vline-2' },
          { op: 'addLine', text: '16A switch', size: '16A', qty: 2 },
        ],
        unmatched: [],
      }),
    });
  });

  await seed(page, goto, purchase());
  await expect(page.getByRole('dialog', { name: /Bol kar badlav karo/ })).toHaveCount(0);
  await page.getByRole('button', { name: /Bol kar badlav karo/ }).click();

  const panel = page.locator('.voice-inline');
  await expect(panel).toBeVisible();
  await expect(page.getByRole('dialog', { name: /Bol kar badlav karo/ })).toHaveCount(0);
  // Main purchase stays visible above the inline panel — no popup blocking it.
  await expect(page.locator('.review-line').first()).toBeVisible();
  await expect(page.locator('[data-line="vline-1"] input[data-f="qty"]')).toHaveValue('6');

  // One tap on the wizard button already started listening: progress bar
  // running inline, NO second click on "Bolna shuru karo" needed.
  await expect(panel.locator('.voice-progress')).toBeVisible();
  await expect(panel.getByRole('button', { name: /Ruko/ })).toBeVisible();
  await expect(panel.locator('.voice-status')).toContainText(/Boliye/);
  await page.waitForTimeout(300);
  const widthDuring = await panel.locator('.voice-progress-fill').evaluate((e) => parseFloat(e.style.width) || 0);
  expect(widthDuring).toBeGreaterThan(0);

  await panel.getByRole('button', { name: /Ruko/ }).click();
  await expect(panel.locator('[data-transcript]')).toHaveValue('wire 6 se 4 kar do, plate hata do, 16A switch aur add karo');
  await expect(panel.locator('.voice-diff-row[data-kind="setQty"]')).toContainText('Wire 2.5mm Red: 6 → 4');
  await expect(panel.locator('.voice-diff-row[data-kind="removeLine"]')).toContainText('12 module plate hata jayegi');
  await expect(panel.locator('.voice-diff-row[data-kind="addLine"]')).toContainText('16A switch × 2 — nayi line');

  // The request carried the audio clip and the current parchi context.
  expect(sentBody.audio.dataUrl).toMatch(/^data:audio\/webm;base64,/);
  expect(sentBody.context.lines.map((l) => l.id)).toEqual(['vline-1', 'vline-2']);
  expect(sentBody.context.lines[0]).toMatchObject({ text: 'Wire 2.5mm Red', qty: 6 });

  // Nothing applied before the Apply tap; the parchi above is still untouched.
  expect((await storedLines(page))[0].qty).toBe(6);
  await panel.getByRole('button', { name: 'Badlav lagao' }).click();

  // Apply edits the lines right in the wizard above the panel.
  await expect(page.locator('.review-line')).toHaveCount(2);
  await expect(page.locator('[data-line="vline-1"] input[data-f="qty"]')).toHaveValue('4');
  const applied = await storedLines(page);
  expect(applied.map((l) => l.text)).toEqual(['Wire 2.5mm Red', '16A switch']);
  expect(applied[0].qty).toBe(4);
  expect(applied[1].productId).toBeNull();
  await expect(panel).toBeVisible();

  // Undo (inline, in the panel) restores the original lines exactly.
  await panel.getByRole('button', { name: /Undo/ }).click();
  const restored = await storedLines(page);
  expect(restored.map((l) => [l.text, l.qty])).toEqual([['Wire 2.5mm Red', 6], ['12 module plate', 1]]);
  await expect(page.locator('[data-line="vline-1"] input[data-f="qty"]')).toHaveValue('6');

  // Close hides the panel inline — still no dialog.
  await panel.locator('[data-voice-close]').click();
  await expect(panel).toBeHidden();
  await expect(page.getByRole('dialog', { name: /Bol kar badlav karo/ })).toHaveCount(0);
});

test('inline voice panel: server 502 shows the error inline and leaves the draft untouched', async ({ goto, page }) => {
  await stubMic(page);
  await page.route('**/api/voice/edit', async (route) => {
    await route.fulfill({
      status: 502, contentType: 'application/json',
      body: JSON.stringify({ error: 'Awaaz samajh nahi aayi — dobara boliye', code: 'empty_transcript' }),
    });
  });
  await seed(page, goto, purchase());
  await page.getByRole('button', { name: /Bol kar badlav karo/ }).click();
  const panel = page.locator('.voice-inline');
  await expect(panel.getByRole('button', { name: /Ruko/ })).toBeVisible();
  await panel.getByRole('button', { name: /Ruko/ }).click();

  await expect(panel.locator('.voice-status')).toContainText('Awaaz samajh nahi aayi');
  await expect(panel.locator('[data-apply]')).toBeHidden();
  expect((await storedLines(page)).map((l) => [l.text, l.qty])).toEqual([['Wire 2.5mm Red', 6], ['12 module plate', 1]]);
});

test('voice button disabled when /api/voice/config says not enabled', async ({ goto, page }) => {
  await page.route('**/api/voice/config', async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ enabled: false }) });
  });
  await seed(page, goto, purchase());
  await expect(page.getByRole('button', { name: /Bol kar badlav karo/ })).toBeDisabled();
});
