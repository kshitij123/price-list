// Scan wizard — Final step: billable vs skipped breakdown, totals, save-to-Quotes, print/copy.
import { loadQuote } from '../../catalogStore.js';
import { esc, money } from '../../format.js';
import { toast, copyText } from '../../uiKit.js';
import { effectiveQty } from '../../purchases.js';
import { showFinalParchi } from '../../receipt.js';

export function renderFinalStep(ctx) {
  let purchase = ctx.purchase;
  const save = (patch) => { purchase = ctx.save(patch); return purchase; };
  const { body, draw, setStage, linePrice, lineName, receiptLines, total, bindFetchName, ensureFinalQuote } = ctx;
  function drawFinal(body) {
    const lines = receiptLines(true);
    // The preview mirrors the printed parchi: only lines with a quantity
    // to bill are listed; the rest collapse into one quiet details line.
    const billable = purchase.lines.filter(l => (effectiveQty(l) || 0) > 0);
    const skipped = purchase.lines.filter(l => !billable.includes(l));
    const skipReason = l => `${l.qtyAvailable === 0 ? '0 available' : 'no quantity yet'}${!l.productId && !l.freeText ? ' · model not picked' : ''}`;
    body.innerHTML = `
      <div class="review-summary map-summary final-summary">
        <span><b>${billable.length}</b> of ${purchase.lines.length} items billed</span>
        <span class="final-total final-total-big">${money(total())}</span>
      </div>
      <div class="card final-card">
        <label class="field">Customer<input id="cust" maxlength="160" value="${esc(purchase.customer)}" placeholder="Customer name"></label>
        ${!purchase.customer.trim() && purchase.pages.length && !purchase.nameChecked ? '<p style="margin:6px 0 0"><button type="button" class="link-btn" data-fetch-name>Get customer name from photo</button></p>' : ''}
        ${billable.length ? `<div class="final-list">${billable.map((l, j) => {
          const price = linePrice(l); const qty = effectiveQty(l);
          const shortAsked = l.qtyAvailable != null && l.qty != null && l.qtyAvailable < l.qty;
          return `<div class="q-line">
            <span class="final-num">${j + 1}</span>
            <div style="flex:1;min-width:0"><div class="nm">${esc(lineName(l))}</div>
              <div class="sb">${qty} × ${price == null ? 'on request' : money(price)}${shortAsked ? ` <span class="muted">(asked ${l.qty})</span>` : ''}</div></div>
            <div class="amt">${price == null ? '—' : money(price * qty)}</div></div>`;
        }).join('')}</div>
        <div class="q-total"><span style="font-weight:600">Total</span><b>${money(total())}</b></div>`
        : `<p class="muted final-empty">Nothing to bill yet — quantities are 0 or not entered. Set available quantities in Godown (and pick models in Models).</p>`}
        ${skipped.length ? `<details class="final-skipped"><summary>${skipped.length} nahi mila — item${skipped.length === 1 ? '' : 's'} not included</summary>
          <ul>${skipped.map(l => `<li><span>${esc(lineName(l))}</span><span class="muted">${esc(skipReason(l))}</span></li>`).join('')}</ul></details>` : ''}
      </div>
      <div class="godown-actions">
        <div class="btn-row">
          <button type="button" class="btn primary" id="printFinal" ${billable.length ? '' : 'disabled'}>🖨 Print / WhatsApp final parchi</button>
        </div>
        <div class="btn-row">
          <button type="button" class="btn" id="openQuotes">Open in Quotes</button>
          <button type="button" class="btn" id="copyText">Copy text</button>
        </div>
        <div class="btn-row">
          <button type="button" class="btn" id="backGodown">← Godown quantities</button>
          <a class="btn" href="#/scan">All parchis</a>
        </div>
      </div>
      <p class="muted" style="margin-top:8px">${purchase.quoteId ? 'This final parchi is in <a href="#/quotes/saved">Quotes → Saved</a>. ' : ''}Saved on this device. “Copy” a parchi from the list to reuse the same scan with different models.</p>`;
    body.querySelector('#cust').addEventListener('input', e => save({ customer: e.target.value }));
    body.querySelector('#cust').addEventListener('change', () => { try { ensureFinalQuote(); } catch { /* name sync is best-effort */ } });
    bindFetchName(body);
    body.querySelector('#printFinal').onclick = () => showFinalParchi(body, lines, purchase.customer);
    body.querySelector('#openQuotes').onclick = () => {
      try {
        const saved = ensureFinalQuote();
        if (!saved) return toast('No catalog models picked yet');
        loadQuote(saved);
        location.hash = '#/quotes';
      } catch (err) { toast(err.message); }
    };
    body.querySelector('#copyText').onclick = () => {
      if (!lines.length) return toast('Nothing to copy yet — no quantities to bill');
      copyText([
        `*Final parchi*${purchase.customer ? ` for ${purchase.customer}` : ''}`, '',
        ...lines.map((x, i) => `${i + 1}. ${x.p.name} — ${x.qty} × ${x.unit == null ? 'on request' : money(x.unit)}`),
        '', `*Total: ${money(total())}*`,
      ].join('\n'));
    };
    body.querySelector('#backGodown').onclick = () => setStage('godown');
  }
  drawFinal(body);
}
