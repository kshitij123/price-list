// Phone-layout regressions (B1-B11 from the parchi phone UI plan) plus
// tap-only journeys. Run on iphone / iphone-small / android projects.
// tapAt/expectTappable never scroll first, so off-screen or covered
// controls fail here even though Playwright click() would scroll to them.
import { test, expect } from './fixtures.js';
import {
  seedParchi, tapAt, expectTappable, expectNoClip, expectNoOverlap, storedParchi, mline,
} from './mobileHelpers.js';

function stubMic(page) {
  return page.addInitScript(() => {
    Object.defineProperty(navigator, 'mediaDevices', {
      value: { getUserMedia: async () => ({ getTracks: () => [{ stop() {} }] }) },
    });
    window.MediaRecorder = class {
      static isTypeSupported() { return true; }
      constructor(_s, opts = {}) { this.mimeType = opts.mimeType || 'audio/webm'; this.state = 'inactive'; }
      start() { this.state = 'recording'; queueMicrotask(() => this.ondataavailable?.({ data: new Blob(['x'], { type: this.mimeType }) })); }
      stop() { if (this.state === 'inactive') return; this.state = 'inactive'; queueMicrotask(() => this.onstop?.()); }
    };
  });
}
const fulfill = (route, body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
const doneRes = (ops, transcript = 'wire 4 kar do') => ({ transcript, status: 'done', ops, reply: 'Ho gaya', unmatched: [], source: 'agent' });
const bar = (page) => page.locator('[data-voice-bar]');

async function voiceSend(page, body) {
  await page.route('**/api/voice/agent', async (route) => { await fulfill(route, body); });
  await bar(page).locator('[data-v-mic]').click();
  await expect(bar(page).locator('[data-v-send]')).toBeVisible();
  await bar(page).locator('[data-v-send]').click();
}

test('regression: B1 check item names show in full (textarea, no clip, wraps)', async ({ goto, page }) => {
  await seedParchi(page, goto, { stage: 'review' });
  const name = page.locator('.review-line textarea[data-f="text"]').first();
  await expect(name).toBeVisible();
  await expectNoClip(name);
  await name.scrollIntoViewIfNeeded();
  await expectNoClip(name);
  const font = await name.evaluate((e) => parseFloat(getComputedStyle(e).fontSize));
  expect(font).toBeGreaterThanOrEqual(16);
});

test('regression: B2 voice result is a small closable strip; X keeps the change and undo', async ({ goto, page }) => {
  await stubMic(page);
  const p = await seedParchi(page, goto, { stage: 'review' });
  await voiceSend(page, doneRes([{ op: 'setQty', lineId: 'mline-1', qty: 4 }], '2 module light ko 4 piece kar do'));
  const bubble = bar(page).locator('[data-v-bubble]');
  await expect(bubble).toBeVisible();
  await expect(bubble).toContainText('4');
  const box = await bubble.boundingBox();
  expect(box.height, 'result strip at most 96px').toBeLessThanOrEqual(96);
  await tapAt(bar(page).locator('[data-v-close]'));
  await expect(bubble).toBeHidden();
  expect((await storedParchi(page, p.id)).lines.find((l) => l.id === 'mline-1').qty).toBe(4);
  // Undo still available from the small button by the mic.
  await tapAt(bar(page).locator('[data-v-undo]'));
  expect((await storedParchi(page, p.id)).lines.find((l) => l.id === 'mline-1').qty).toBe(1);
});

test('regression: B3 Choose on items 2, 5 and 10 opens a card inside the viewport', async ({ goto, page }) => {
  await seedParchi(page, goto, { stage: 'map' });
  for (const idx of [1, 4, 9]) {
    const card = page.locator(`.map-card[data-line="mline-${idx + 1}"]`);
    // Scroll the row into the middle of the screen (as a user would), then
    // real-tap Choose without any further scrolling.
    await card.evaluate((el) => window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY - 160));
    await tapAt(card.locator('[data-open-line]'));
    const open = page.locator(`.map-card[data-line="mline-${idx + 1}"]`);
    await expect(open.locator('[data-choose-item]')).toBeVisible();
    const box = await open.boundingBox();
    expect(box.y, 'open card top inside viewport').toBeGreaterThanOrEqual(0);
    await expectTappable(open.locator('[data-choose-item]'));
  }
});

test('regression: B4 dock primary and mic are tappable at top, middle and bottom of every step', async ({ goto, page }) => {
  const primaries = { capture: null, review: '#toMap', map: '#toGodown', godown: '#toFinal', final: '#printFinal' };
  for (const stage of Object.keys(primaries)) {
    await seedParchi(page, goto, {
      stage,
      pages: stage === 'capture' ? ['data:image/jpeg;base64,/9j/4AAQ'] : [],
      lines: [mline({ id: 'mline-1', text: '2 Module Light', qty: 2, qtyAvailable: 2, productId: 'alp-sw-600' })],
    });
    const dock = page.locator('[data-scan-dock]');
    await expect(dock).toBeVisible();
    for (const scrollY of ['top', 'mid', 'bottom']) {
      if (scrollY === 'top') await page.evaluate(() => window.scrollTo(0, 0));
      else if (scrollY === 'mid') await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight / 2));
      else await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
      await expectTappable(bar(page).locator('[data-v-mic]'));
      if (primaries[stage]) await expectTappable(page.locator(primaries[stage]));
    }
    if (stage === 'capture') await expectTappable(page.locator('#read'));
  }
});

test('regression: B5 picking a model never redraws another page 5s later', async ({ goto, page }) => {
  await seedParchi(page, goto, { stage: 'map', lines: [mline({ id: 'mline-1', text: '6 Amp Switch', size: '6A', qty: 2 })] });
  await page.locator('[data-choose-item]').click();
  await page.locator('[data-hier-option="Alpha"]').click();
  await page.locator('dialog.cascade-sheet [data-pick]').first().click();
  await page.evaluate(() => { location.hash = '#/'; });
  await expect(page.locator('#view')).toContainText(/Alpha|Home|compare/i);
  await page.waitForTimeout(6000);
  expect(page.url()).toContain('#/');
  await expect(page.locator('.map-card')).toHaveCount(0);
});

test('regression: B7 undo keeps a later typed customer name', async ({ goto, page }) => {
  await stubMic(page);
  const p = await seedParchi(page, goto, { stage: 'review' });
  await voiceSend(page, doneRes([{ op: 'setQty', lineId: 'mline-1', qty: 4 }]));
  await expect(bar(page).locator('[data-v-bubble]')).toBeVisible();
  await page.locator('#revCustomer').fill('Typed Later ji');
  await tapAt(bar(page).locator('[data-v-undo]'));
  const stored = await storedParchi(page, p.id);
  expect(stored.customer).toBe('Typed Later ji');
  expect(stored.stage).toBe('review');
  expect(stored.lines.find((l) => l.id === 'mline-1').qty).toBe(1);
});

test('regression: B9 all phone fields are at least 16px (no iPhone zoom)', async ({ goto, page }) => {
  await seedParchi(page, goto, { stage: 'review' });
  const sizes = await page.locator('.scan-open input, .scan-open textarea, .scan-open select').evaluateAll(
    (els) => els.filter((e) => e.offsetParent !== null).map((e) => parseFloat(getComputedStyle(e).fontSize)));
  expect(sizes.length).toBeGreaterThan(0);
  for (const s of sizes) expect(s).toBeGreaterThanOrEqual(16);
});

test('regression: B10 search keeps the same input element while typing', async ({ goto, page }) => {
  await seedParchi(page, goto, { stage: 'map', lines: [mline({ id: 'mline-1', text: '6 Amp Switch', size: '6A', qty: 2 })] });
  await page.locator('[data-choose-item]').click();
  const input = page.locator('[data-sheet-q]');
  await input.click();
  const before = await input.evaluate((e) => { e.dataset.mark = 'same-element'; return e.dataset.mark; });
  await input.fill('nishad');
  await page.waitForTimeout(400);
  const after = await page.locator('[data-sheet-q]').evaluate((e) => e.dataset.mark);
  expect(after).toBe(before);
  await expect.poll(async () => page.locator('[data-sheet-q]').evaluate((e) => document.activeElement === e)).toBe(true);
});

test('regression: B11 picker header stays put; close tappable after scrolling the list to the end', async ({ goto, page }) => {
  await seedParchi(page, goto, { stage: 'map', lines: [mline({ id: 'mline-1', text: '6 Amp Switch', size: '6A', qty: 2 })] });
  await page.locator('[data-choose-item]').click();
  const dialog = page.locator('dialog.cascade-sheet');
  await expect(dialog).toBeVisible();
  await dialog.locator('.picker-body').evaluate((e) => { e.scrollTop = e.scrollHeight; });
  await expectTappable(dialog.locator('[data-picker-close]'));
  await tapAt(dialog.locator('[data-picker-close]'));
  await expect(dialog).toBeHidden();
});

test('layout: sticky top + dock <= 150px, no horizontal scroll, exactly one visible primary', async ({ goto, page }) => {
  await seedParchi(page, goto, { stage: 'review' });
  await page.evaluate(() => window.scrollTo(0, 600));
  const stickyH = await page.locator('.scan-steps').evaluate((e) => {
    const hdr = document.querySelector('.hdr-scan')?.getBoundingClientRect();
    const hdrVisible = hdr ? Math.max(0, Math.min(hdr.bottom, window.innerHeight)) : 0;
    return e.getBoundingClientRect().height + hdrVisible;
  });
  const dockH = await page.locator('[data-scan-dock]').evaluate((e) => e.getBoundingClientRect().height);
  expect(stickyH + dockH).toBeLessThanOrEqual(150);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
  await expect(page.locator('.btn.primary:visible')).toHaveCount(1);
});

test('layout: long and Hindi names never clip on godown and bill steps', async ({ goto, page }) => {
  for (const stage of ['godown', 'final']) {
    await seedParchi(page, goto, {
      stage,
      lines: [
        mline({ id: 'mline-1', text: 'Modular Light Switch Plate With Socket Outlet And Neon Indicator', qty: 2, qtyAvailable: 2, productId: 'alp-sw-600' }),
        mline({ id: 'mline-2', text: 'मॉड्यूल लाइट स्विच प्लेट कबर्ड वाली', qty: 1, qtyAvailable: 1, freeText: 'मॉड्यूल लाइट स्विच प्लेट कबर्ड वाली' }),
      ],
    });
    const names = page.locator('[data-line] .godown-name, .final-list .nm, .final-card [data-line]');
    for (let i = 0; i < await names.count(); i++) await expectNoClip(names.nth(i));
    await expectNoOverlap(page.locator('[data-scan-dock]'), page.locator('.scan-steps'));
  }
});



test('layout: Agla item appears when the next unpicked row is off-screen', async ({ goto, page }) => {
  await page.setViewportSize({ width: 390, height: 320 });
  await seedParchi(page, goto, {
    stage: 'map',
    lines: [
      mline({ id: 'mline-1', text: '6 Amp Switch', size: '6A', qty: 2, productId: 'alp-sw-600' }),
      mline({ id: 'mline-2', text: '12 Module Light', size: '12 module', qty: 1 }),
      mline({ id: 'mline-3', text: 'Holder', qty: 3 }),
    ],
  });
  const btn = page.locator('[data-next-pending]');
  await expect(btn).toBeVisible();
  await tapAt(btn);
  const open = page.locator('.map-card[data-line="mline-3"]');
  await expect(open.locator('[data-choose-item]')).toBeVisible();
});

// ---------- Phase 6: tap-only journeys ----------

test('journey: photo -> read -> correct a name -> pick 3 rows -> godown -> bill -> print sheet (taps only)', async ({ goto, page }, testInfo) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  const shot = async (name) => {
    const path = `test-results/mobile-shots/${testInfo.project.name}-${name}.png`;
    await page.screenshot({ path });
    await testInfo.attach(name, { path, contentType: 'image/png' });
  };
  await goto('#/scan');
  await tapAt(page.getByRole('button', { name: /New customer list/ }));
  const JPEG = Buffer.from('/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////2wBDAf//////////////////////////////////////////////////////////////////////////////////////wAARCAABAAEDASIAAhEBAxEB/8QAFAABAAAAAAAAAAAAAAAAAAAAAP/aAAwDAQACEQMRAD8AvwH/2Q==', 'base64');
  await page.locator('#photos').setInputFiles([{ name: 'parchi.jpg', mimeType: 'image/jpeg', buffer: JPEG }]);
  await expect(page.locator('#thumbs img')).toHaveCount(1);
  await shot('1-photo');
  await tapAt(page.locator('#read'));
  await expect(page.locator('.review-line')).toHaveCount(3, { timeout: 15000 });
  await shot('2-check');
  // Correct the first item name by typing.
  const firstName = page.locator('.review-line textarea[data-f="text"]').first();
  await firstName.fill('6 Amp Switch');
  await tapAt(page.locator('#toMap'));
  await expect(page.locator('.map-card.is-next')).toHaveCount(1);
  await shot('3-item');
  for (let row = 0; row < 3; row++) {
    const card = page.locator('.map-card.is-next');
    await card.locator('[data-choose-item]').evaluate((el)=>el.scrollIntoView({block:'center'}));
    await tapAt(card.locator('[data-choose-item]'));
    await tapAt(page.locator('[data-hier-option="Alpha"]'));
    const dlg = page.locator('dialog.cascade-sheet');
    await expect(dlg.locator('[data-pick]').first()).toBeVisible();
    await dlg.locator('[data-pick]').first().evaluate((el)=>el.scrollIntoView({block:'center'}));
    await tapAt(dlg.locator('[data-pick]').first());
  }
  await shot('4-item-done');
  await tapAt(page.locator('#toGodown'));
  await expect(page.locator('.godown-line').first()).toBeVisible();
  await shot('5-godown');
  await tapAt(page.locator('#toFinal'));
  await expect(page.locator('.final-total')).toBeVisible();
  await shot('6-bill');
  await tapAt(page.locator('#printFinal'));
  await expect(page.getByRole('dialog', { name: 'Final customer list' })).toBeVisible();
  await shot('7-print');
  expect(errors.filter((e) => !/favicon|Failed to load resource/.test(e))).toEqual([]);
});

test('journey: ten items each open from a scrolled position with the card in view', async ({ goto, page }) => {
  await seedParchi(page, goto, { stage: 'map' });
  for (let idx = 0; idx < 10; idx++) {
    const card = page.locator(`.map-card[data-line="mline-${idx + 1}"]`);
    await card.evaluate((el) => window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY - 160));
    if (idx > 0) await tapAt(card.locator('[data-open-line]'));
    const open = page.locator(`.map-card[data-line="mline-${idx + 1}"]`);
    await expect(open.locator('[data-choose-item]')).toBeVisible();
    const box = await open.boundingBox();
    expect(box.y).toBeGreaterThanOrEqual(0);
    await expectTappable(open.locator('[data-choose-item]'));
  }
});

test('journey: speak -> strip -> X -> continue; speak again -> Undo', async ({ goto, page }) => {
  await stubMic(page);
  const p = await seedParchi(page, goto, { stage: 'review' });
  await voiceSend(page, doneRes([{ op: 'setQty', lineId: 'mline-1', qty: 4 }], '2 module light ko 4 piece kar do'));
  await expect(bar(page).locator('[data-v-bubble]')).toContainText('4');
  await tapAt(bar(page).locator('[data-v-close]'));
  await tapAt(page.locator('#toMap'));
  await expect(page.locator('.map-card').first()).toBeVisible();
  expect((await storedParchi(page, p.id)).lines.find((l) => l.id === 'mline-1').qty).toBe(4);
  await voiceSend(page, doneRes([{ op: 'setQty', lineId: 'mline-1', qty: 7 }], '2 module light 7 kar do'));
  await expect(bar(page).locator('[data-v-bubble]')).toContainText('7');
  await tapAt(bar(page).locator('[data-v-undo]'));
  expect((await storedParchi(page, p.id)).lines.find((l) => l.id === 'mline-1').qty).toBe(4);
});

test('journey: screenshot sentence through the real server sets quantity 4', async ({ page, server }) => {
  const res = await page.request.post(`${server.baseUrl}/api/voice/agent`, {
    data: {
      transcript: '2 module light को 4 piece कर दो।',
      context: {
        stage: 'review', tier: 'customer', customer: '', focusLineId: 'mline-1',
        lines: [{ id: 'mline-1', text: '2 Module Light', size: '2 module', qty: 5, productId: null, freeText: null }],
        history: [],
      },
    },
  });
  expect(res.status()).toBe(200);
  const body = await res.json();
  expect(body.ops).toEqual([{ op: 'setQty', lineId: 'mline-1', qty: 4 }]);
});

test('journey: double taps on Send act once', async ({ goto, page }) => {
  await stubMic(page);
  let calls = 0;
  await seedParchi(page, goto, { stage: 'review' });
  await page.route('**/api/voice/agent', async (route) => {
    calls++;
    await page.waitForTimeout(300);
    await fulfill(route, doneRes([{ op: 'setQty', lineId: 'mline-1', qty: 4 }]));
  });
  await bar(page).locator('[data-v-mic]').click();
  await expect(bar(page).locator('[data-v-send]')).toBeVisible();
  await tapAt(bar(page).locator('[data-v-send]'));
  await bar(page).locator('[data-v-send]').click({ force: true }).catch(() => {});
  await expect(bar(page).locator('[data-v-bubble]')).toContainText('✓✓');
  expect(calls).toBe(1);
});

test('journey: reload on every step keeps data and step', async ({ goto, page }) => {
  for (const stage of ['capture', 'review', 'map', 'godown', 'final']) {
    const p = await seedParchi(page, goto, {
      stage,
      lines: [mline({ id: 'mline-1', text: '2 Module Light', qty: 2, qtyAvailable: 2, productId: 'alp-sw-600' })],
    });
    await page.reload();
    await expect(page.locator(`[data-step="${stage}"]`)).toHaveAttribute('aria-current', 'page');
    const stored = await storedParchi(page, p.id);
    expect(stored.stage).toBe(stage);
    expect(stored.lines[0].text).toBe('2 Module Light');
    expect(stored.customer).toBe('Mukesh ji');
  }
});

test('compact suggestion: Accept/Reject/Choose tappable, no clip at 320px', async ({ goto, page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await seedParchi(page, goto, { stage: 'map', lines: [mline({ id: 'm1', text: 'Alpha Premium Switch', qty: 2 }), mline({ id: 'm2', text: 'Holder', qty: 1 })] });
  const card = page.locator('.map-card[data-line="m1"]');
  await expect(card.locator('[data-sugg-one]')).toBeVisible();
  await card.locator('[data-sugg-one]').scrollIntoViewIfNeeded();
  await expectTappable(card.locator('[data-accept]'));
  await expectTappable(card.locator('[data-reject]'));
  await expectNoClip(card.locator('[data-sugg-one]'));
  const card2 = page.locator('.map-card[data-line="m2"]');
  await card2.locator('[data-open-line]').scrollIntoViewIfNeeded();
  await tapAt(card2.locator('[data-open-line]'));
  await expect(card2.locator('[data-choose-item]')).toBeVisible();
  await expectTappable(card2.locator('[data-choose-item]'));
});
