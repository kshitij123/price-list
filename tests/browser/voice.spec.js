import { test, expect } from './fixtures.js';

// WhatsApp-style voice bar: docked on every scan step, tap mic -> record ->
// Send (➤) -> ticks -> applied at once with big Wapas lo (Undo).
// Fake MediaRecorder + intercepted POST /api/voice/agent.
let seq = 0;
const line = (over = {}) => ({
  id: `vline-${++seq}`, text: '', size: null, qty: null, qtyRaw: '', confidence: null,
  warnings: [], pageIndex: 0, productId: null, freeText: null, freePrice: null,
  qtyAvailable: null, reviewed: false, ...over,
});
const purchase = (over = {}) => ({
  id: 'parchi-voice-1', customer: 'Voice Customer', tier: 'customer', stage: 'review', pages: [],
  lines: [line({ id: 'vline-1', text: 'Wire 2.5mm Red', qty: 6 }), line({ id: 'vline-2', text: '12 module plate', qty: 1 })],
  createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), doneAt: null,
  ...over,
});
async function seed(page, goto, p) {
  await goto('#/');
  await page.evaluate((pur) => {
    const list = JSON.parse(localStorage.getItem('pl.purchases.v1') || '[]').filter((x) => x.id !== pur.id);
    list.unshift(pur);
    localStorage.setItem('pl.purchases.v1', JSON.stringify(list));
  }, p);
  await goto(`#/scan/${p.id}`);
}
async function stubMic(page, { silent = false, denied = false } = {}) {
  await page.addInitScript(({ silent, denied }) => {
    Object.defineProperty(navigator, 'mediaDevices', {
      value: {
        getUserMedia: async () => {
          if (denied) { const e = new Error('denied'); e.name = 'NotAllowedError'; throw e; }
          return { getTracks: () => [{ stop() {} }] };
        },
      },
    });
    window.MediaRecorder = class {
      static isTypeSupported() { return true; }
      constructor(_s, opts = {}) { this.mimeType = opts.mimeType || 'audio/webm'; this.state = 'inactive'; }
      start() { this.state = 'recording'; queueMicrotask(() => this.ondataavailable?.({ data: new Blob(['x'], { type: this.mimeType }) })); }
      stop() { if (this.state === 'inactive') return; this.state = 'inactive'; queueMicrotask(() => this.onstop?.()); }
    };
    if (silent) {
      window.AudioContext = class {
        async decodeAudioData() { return { duration: 2 }; }
        async close() {}
      };
      window.OfflineAudioContext = class {
        createBiquadFilter() { return { connect() {}, type: '', frequency: { value: 0 } }; }
        createBufferSource() { return { buffer: null, connect() {}, start() {} }; }
        async startRendering() { return { getChannelData: () => new Float32Array(32000) }; }
        get destination() { return {}; }
      };
    }
  }, { silent, denied });
}
const stored = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('pl.purchases.v1') || '[]').find((p) => p.id === 'parchi-voice-1'));
const bar = (page) => page.locator('[data-voice-bar]');
const fulfill = (route, body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
const doneRes = (ops, transcript = 'wire 4 kar do') => ({ transcript, status: 'done', ops, reply: 'Ho gaya', unmatched: [], source: 'agent' });

async function recordAndSend(page) {
  await bar(page).locator('[data-v-mic]').click();
  await expect(bar(page).locator('[data-v-send]')).toBeVisible();
  await bar(page).locator('[data-v-send]').click();
}

test('voice bar: record -> send -> ticks -> applied at once -> Wapas lo restores', async ({ goto, page }) => {
  await stubMic(page);
  let sentBody = null;
  await page.route('**/api/voice/agent', async (route) => {
    sentBody = route.request().postDataJSON();
    await fulfill(route, doneRes([
      { op: 'setQty', lineId: 'vline-1', qty: 4 },
      { op: 'removeLine', lineId: 'vline-2' },
      { op: 'addLine', text: '16A switch', size: '16A', qty: 2 },
    ], 'wire 6 se 4 kar do, plate hata do, 16A switch aur add karo'));
  });
  await seed(page, goto, purchase());
  await expect(bar(page).locator('[data-v-mic]')).toBeVisible();
  await expect(bar(page)).toContainText('Bol kar badlo');
  await recordAndSend(page);
  await expect(bar(page).locator('[data-v-bubble]')).toContainText('✓✓');
  await expect(bar(page).locator('[data-v-undo]')).toBeVisible();
  expect(sentBody.audio.dataUrl).toMatch(/^data:audio\/webm;base64,/);
  expect(sentBody.context.lines.map((l) => l.id)).toEqual(['vline-1', 'vline-2']);
  const applied = await stored(page);
  expect(applied.lines.map((l) => [l.text, l.qty])).toEqual([['Wire 2.5mm Red', 4], ['16A switch', 2]]);
  await bar(page).locator('[data-v-undo]').click();
  const restored = await stored(page);
  expect(restored.lines.map((l) => [l.text, l.qty])).toEqual([['Wire 2.5mm Red', 6], ['12 module plate', 1]]);
});

test('voice bar: delete discards the clip free (no request)', async ({ goto, page }) => {
  await stubMic(page);
  let calls = 0;
  await page.route('**/api/voice/agent', async (route) => { calls++; await fulfill(route, doneRes([])); });
  await seed(page, goto, purchase());
  await bar(page).locator('[data-v-mic]').click();
  await expect(bar(page).locator('[data-v-delete]')).toBeVisible();
  await bar(page).locator('[data-v-delete]').click();
  await page.waitForTimeout(300);
  expect(calls).toBe(0);
  expect((await stored(page)).lines[0].qty).toBe(6);
});

test('voice bar: silent clip sends nothing and asks again', async ({ goto, page }) => {
  await stubMic(page, { silent: true });
  let calls = 0;
  await page.route('**/api/voice/agent', async (route) => { calls++; await fulfill(route, doneRes([])); });
  await seed(page, goto, purchase());
  await recordAndSend(page);
  await expect(bar(page).locator('[data-v-bubble]')).toContainText('Awaaz nahi aayi');
  await page.waitForTimeout(200);
  expect(calls).toBe(0);
});

test('voice bar: ask options apply locally with no second API call', async ({ goto, page }) => {
  await stubMic(page);
  let calls = 0;
  await page.route('**/api/voice/agent', async (route) => {
    calls++;
    await fulfill(route, {
      transcript: 'sab hata do', status: 'ask', ops: [], reply: '', question: '2 items hata doon?',
      options: [{ label: 'Haan, hata do', ops: [{ op: 'removeLine', lineId: 'vline-1' }, { op: 'removeLine', lineId: 'vline-2' }] }, { label: 'Nahi', ops: [] }],
      unmatched: [], source: 'agent',
    });
  });
  await seed(page, goto, purchase());
  await recordAndSend(page);
  await expect(bar(page).locator('[data-v-opt="0"]')).toBeVisible();
  await bar(page).locator('[data-v-opt="0"]').click();
  await page.waitForTimeout(300);
  expect(calls).toBe(1);
  expect((await stored(page)).lines).toEqual([]);
  await bar(page).locator('[data-v-undo]').click();
  expect((await stored(page)).lines).toHaveLength(2);
});

test('voice bar: failed send -> Phir bhejo reuses the saved clip', async ({ goto, page }) => {
  await stubMic(page);
  let calls = 0;
  const audios = [];
  await page.route('**/api/voice/agent', async (route) => {
    calls++;
    audios.push(route.request().postDataJSON()?.audio?.dataUrl);
    if (calls === 1) await fulfill(route, { error: 'Network gadbad' }, 502);
    else await fulfill(route, doneRes([{ op: 'setQty', lineId: 'vline-1', qty: 4 }]));
  });
  await seed(page, goto, purchase());
  await recordAndSend(page);
  await expect(bar(page).locator('[data-v-retry]')).toBeVisible();
  await bar(page).locator('[data-v-retry]').click();
  await expect(bar(page).locator('[data-v-bubble]')).toContainText('✓✓');
  expect(calls).toBe(2);
  expect(audios[1]).toBe(audios[0]);
  expect((await stored(page)).lines[0].qty).toBe(4);
});

test('voice bar: double-tap Send sends once', async ({ goto, page }) => {
  await stubMic(page);
  let calls = 0;
  await page.route('**/api/voice/agent', async (route) => { calls++; await fulfill(route, doneRes([{ op: 'setQty', lineId: 'vline-1', qty: 4 }])); });
  await seed(page, goto, purchase());
  await bar(page).locator('[data-v-mic]').click();
  await expect(bar(page).locator('[data-v-send]')).toBeVisible();
  await bar(page).locator('[data-v-send]').click();
  await bar(page).locator('[data-v-send]').click({ force: true }).catch(() => {});
  await expect(bar(page).locator('[data-v-bubble]')).toContainText('✓✓');
  expect(calls).toBe(1);
});

test('voice bar: transcript correction resends as text without audio', async ({ goto, page }) => {
  await stubMic(page);
  const bodies = [];
  await page.route('**/api/voice/agent', async (route) => {
    const b = route.request().postDataJSON();
    bodies.push(b);
    if (b.audio) await fulfill(route, doneRes([{ op: 'setQty', lineId: 'vline-1', qty: 9 }], 'wire 9 kar do galat suna'));
    else await fulfill(route, doneRes([{ op: 'setQty', lineId: 'vline-1', qty: 4 }], b.transcript));
  });
  await seed(page, goto, purchase());
  await recordAndSend(page);
  await expect(bar(page).locator('[data-v-bubble]')).toContainText('✓✓');
  await bar(page).locator('[data-v-fix]').click();
  await bar(page).locator('[data-v-transcript]').fill('wire 4 kar do');
  await bar(page).locator('[data-v-resend]').click();
  await expect(bar(page).locator('[data-v-bubble]')).toContainText('✓✓');
  expect(bodies).toHaveLength(2);
  expect(bodies[1].transcript).toBe('wire 4 kar do');
  expect(bodies[1].audio).toBeUndefined();
  expect((await stored(page)).lines[0].qty).toBe(4);
});

test('voice bar: works on an empty parchi and on Final', async ({ goto, page }) => {
  await stubMic(page);
  await page.route('**/api/voice/agent', async (route) => {
    await fulfill(route, doneRes([{ op: 'addLine', text: 'Holder', qty: 3 }], 'holder add karo'));
  });
  await seed(page, goto, purchase({ lines: [] }));
  await recordAndSend(page);
  await expect(bar(page).locator('[data-v-bubble]')).toContainText('✓✓');
  expect((await stored(page)).lines.map((l) => [l.text, l.qty])).toEqual([['Holder', 3]]);

  await page.route('**/api/voice/agent', async (route) => {
    await fulfill(route, doneRes([{ op: 'setQty', lineId: 'f1', qty: 5 }], 'qty 5 kar do'));
  });
  await seed(page, goto, purchase({ stage: 'final', lines: [line({ id: 'f1', text: 'Nishad switch', qty: 2, productId: 'alp-sw-6a' })] }));
  await recordAndSend(page);
  await expect(bar(page).locator('[data-v-bubble]')).toContainText('✓✓');
  expect((await stored(page)).lines[0].qty).toBe(5);
});

test('voice bar: leaving the page mid-request changes nothing', async ({ goto, page }) => {
  await stubMic(page);
  await page.route('**/api/voice/agent', async (route) => {
    await page.waitForTimeout(600);
    await fulfill(route, doneRes([{ op: 'setQty', lineId: 'vline-1', qty: 4 }]));
  });
  await seed(page, goto, purchase());
  await bar(page).locator('[data-v-mic]').click();
  await expect(bar(page).locator('[data-v-send]')).toBeVisible();
  await bar(page).locator('[data-v-send]').click();
  await page.evaluate(() => { location.hash = '#/'; });
  await page.waitForTimeout(1000);
  expect((await stored(page)).lines[0].qty).toBe(6);
});

test('voice bar: mic denied shows reason, nothing sent', async ({ goto, page }) => {
  await stubMic(page, { denied: true });
  let calls = 0;
  await page.route('**/api/voice/agent', async (route) => { calls++; await fulfill(route, doneRes([])); });
  await seed(page, goto, purchase());
  await bar(page).locator('[data-v-mic]').click();
  await expect(bar(page)).toContainText(/Mic khul nahi raha/);
  expect(calls).toBe(0);
});

test('voice bar: disabled when /api/voice/config says not enabled', async ({ goto, page }) => {
  await page.route('**/api/voice/config', async (route) => {
    await fulfill(route, { enabled: false });
  });
  await seed(page, goto, purchase());
  await expect(bar(page).locator('[data-v-mic]')).toBeDisabled();
  await expect(bar(page)).toContainText(/Voice band hai/);
});
