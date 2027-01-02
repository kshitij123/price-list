// Real-tap helpers for phone projects: they never scroll-into-view first,
// so a control covered or off-screen fails loudly (Playwright click() would
// scroll it into view and hide B3/B4-style layout bugs).
import { expect } from '@playwright/test';

let seq = 0;
export const mline = (over = {}) => ({
  id: `mline-${++seq}-${Math.random().toString(16).slice(2, 8)}`,
  text: '', size: null, qty: 1, qtyRaw: '1', confidence: null, warnings: [],
  pageIndex: 0, productId: null, freeText: null, freePrice: null,
  hierarchy: {}, qtyAvailable: null, reviewed: false, ...over,
});

// Long, Hindi and numbered names that broke the old one-row layout.
export const LONG_NAME = 'Modular Light Switch Plate With Socket Outlet And Neon Indicator';
export const HINDI_NAME = 'मॉड्यूल लाइट स्विच प्लेट कबर्ड वाली';
export function defaultLines(n = 10) {
  const names = [
    '2 Module Light', '12 Module Light', LONG_NAME, HINDI_NAME, '6 Amp Switch',
    '16 Amp Socket', 'Wire 2.5mm Red', 'Holder Batten', 'LED Bulb 9W', 'Tape 5 Meter',
  ];
  return Array.from({ length: n }, (_, i) => mline({
    id: `mline-${i + 1}`,
    text: names[i % names.length],
    size: names[i % names.length].match(/^\d+/)?.[0] || null,
    qty: (i % 5) + 1,
  }));
}

export function baseParchi(over = {}) {
  return {
    id: `parchi-mobile-${Math.random().toString(16).slice(2, 10)}`,
    customer: 'Mukesh ji', tier: 'customer', stage: 'review', pages: [],
    lines: defaultLines(10),
    createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), doneAt: null,
    ...over,
  };
}

export async function seedParchi(page, goto, over = {}) {
  const purchase = baseParchi(over);
  if (Array.isArray(over.lines)) purchase.lines = over.lines;
  await goto('#/');
  await page.evaluate((p) => {
    const list = JSON.parse(localStorage.getItem('pl.purchases.v1') || '[]').filter((x) => x.id !== p.id);
    list.unshift(p);
    localStorage.setItem('pl.purchases.v1', JSON.stringify(list));
  }, purchase);
  await goto(`#/scan/${purchase.id}`);
  return purchase;
}

export async function expectTappable(locator) {
  const box = await locator.boundingBox();
  expect(box, 'element must have a bounding box (visible)').not.toBeNull();
  const vp = locator.page().viewportSize();
  expect(box.x + box.width / 2, 'centre x inside viewport').toBeGreaterThanOrEqual(0);
  expect(box.x + box.width / 2, 'centre x inside viewport').toBeLessThanOrEqual(vp.width);
  expect(box.y + box.height / 2, 'centre y inside viewport').toBeGreaterThanOrEqual(0);
  expect(box.y + box.height / 2, 'centre y inside viewport').toBeLessThanOrEqual(vp.height);
  const hit = await locator.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const at = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return at === el || el.contains(at);
  });
  expect(hit, 'elementFromPoint at centre must be the element or its child').toBe(true);
  return box;
}

export async function tapAt(locator) {
  const box = await expectTappable(locator);
  await locator.page().touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
}

export async function expectNoClip(locator) {
  const dims = await locator.evaluate((el) => ({
    sw: el.scrollWidth, cw: el.clientWidth, sh: el.scrollHeight, ch: el.clientHeight,
  }));
  expect(dims.sw, `horizontal clip: scrollWidth ${dims.sw} > clientWidth ${dims.cw}`).toBeLessThanOrEqual(dims.cw + 1);
  // Textareas grow to fit; inputs report scrollHeight correctly too.
  expect(dims.sh, `vertical clip: scrollHeight ${dims.sh} > clientHeight ${dims.ch}`).toBeLessThanOrEqual(dims.ch + 1);
}

export async function expectNoOverlap(a, b) {
  const [ba, bb] = await Promise.all([a.boundingBox(), b.boundingBox()]);
  expect(ba && bb, 'both elements must be visible').toBeTruthy();
  const overlapX = Math.min(ba.x + ba.width, bb.x + bb.width) - Math.max(ba.x, bb.x);
  const overlapY = Math.min(ba.y + ba.height, bb.y + bb.height) - Math.max(ba.y, bb.y);
  expect(overlapX > 0 && overlapY > 0, `elements overlap by ${overlapX}x${overlapY}`).toBe(false);
}

export const storedParchi = (page, id) => page.evaluate(
  (pid) => JSON.parse(localStorage.getItem('pl.purchases.v1') || '[]').find((p) => p.id === pid), id);
