// Scanned parchis ("purchases"), kept on this device only (localStorage),
// like saved quotes. A purchase is one scanned customer list plus the
// shopkeeper's model picks and the godown's available quantities per line.

import { normKey } from './scanParse.js';

const KEY = 'pl.purchases.v1';
const ALIAS_KEY = 'pl.scanAliases.v1';
const STAGES = ['capture', 'review', 'map', 'godown', 'final'];
export const stageLabel = { capture: 'Photo', review: 'Checking', map: 'Choosing models', godown: 'At warehouse', final: 'Done' };

function read() {
  try { const v = JSON.parse(localStorage.getItem(KEY)); return Array.isArray(v) ? v : []; } catch { return []; }
}
function write(list) {
  try { localStorage.setItem(KEY, JSON.stringify(list)); }
  catch { throw new Error('Could not save on this device: storage is full or blocked'); }
}
export function newId() {
  const b = new Uint8Array(8);
  crypto.getRandomValues(b);
  return Array.from(b, x => x.toString(16).padStart(2, '0')).join('');
}

export function blankLine(over = {}) {
  return {
    id: newId(), text: '', size: null, qty: null, qtyRaw: '',
    confidence: null, warnings: [], pageIndex: 0,
    productId: null, freeText: null, freePrice: null,
    hierarchy: {}, // cascade picks { brand, l0, l1, l2 } in the map step
    qtyAvailable: null, reviewed: false, ...over,
  };
}

function normalize(p) {
  return {
    id: p.id || newId(),
    customer: String(p.customer || '').slice(0, 160), // name + address words from the parchi
    nameChecked: p.nameChecked === true, // a photo read already looked for the name — don't read it twice
    tier: p.tier || 'customer',
    stage: STAGES.includes(p.stage) ? p.stage : 'capture',
    pages: Array.isArray(p.pages) ? p.pages.slice(0, 3) : [], // dataUrls, in-memory order
    lines: (p.lines || []).map(l => ({ ...blankLine(), ...l })),
    createdAt: p.createdAt || new Date().toISOString(),
    updatedAt: p.updatedAt || new Date().toISOString(),
    doneAt: p.doneAt || null,
    quoteId: p.quoteId || null, // saved quote created when this parchi reaches Final
  };
}

export const purchases = {
  list: () => read().map(normalize).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
  get(id) { const p = read().find(x => x.id === id); return p ? normalize(p) : null; },
  create(over = {}) {
    const p = normalize({ ...over, id: newId(), createdAt: new Date().toISOString() });
    p.updatedAt = p.createdAt;
    write([p, ...read()]);
    return p;
  },
  /** Save edits instantly (draft safety). Returns the saved purchase. */
  update(id, patch) {
    const list = read();
    const i = list.findIndex(x => x.id === id);
    if (i < 0) return null;
    list[i] = normalize({ ...list[i], ...patch, id, createdAt: list[i].createdAt, updatedAt: new Date().toISOString() });
    if (list[i].stage === 'final' && !list[i].doneAt) list[i].doneAt = list[i].updatedAt;
    write(list);
    return list[i];
  },
  delete(id) { write(read().filter(x => x.id !== id)); },
  /** Independent copy: same lines, fresh ids, back to model-choosing. */
  clone(id) {
    const src = this.get(id);
    if (!src) return null;
    const copy = normalize({
      ...src, id: newId(), createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
      stage: 'map', doneAt: null, quoteId: null,
      lines: src.lines.map(l => ({ ...l, id: newId() })),
    });
    write([copy, ...read()]);
    return copy;
  },
  inProgressCount() { return read().filter(p => p.stage !== 'final').length; },
};

// ---------- alias learning: "this handwriting = this model", remembered ----------

function readAliases() {
  try { return JSON.parse(localStorage.getItem(ALIAS_KEY)) || {}; } catch { return {}; }
}
export const aliases = {
  get(text, size) { return readAliases()[normKey(text, size)] || null; },
  learn(text, size, productId) {
    if (!productId) return;
    try {
      const a = readAliases();
      a[normKey(text, size)] = productId;
      localStorage.setItem(ALIAS_KEY, JSON.stringify(a));
    } catch { /* private mode: suggestions just won't stick */ }
  },
  all: readAliases,
};

/** Effective quantity for a final parchi line: godown available if recorded, else requested. */
export const effectiveQty = (l) => (l.qtyAvailable == null ? l.qty : l.qtyAvailable);
