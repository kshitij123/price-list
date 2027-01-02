// Scan wizard — Review step: check every read-out line (text, size, qty) before picking models.
import { esc } from '../../format.js';
import { blankLine } from '../../purchases.js';
import { extractSize } from '../../scanParse.js';
export function reviewLabel(l) {
  const text = l.text || '';
  if (l.size && !text.toLowerCase().includes(String(l.size).toLowerCase())) return `${text} · ${l.size}`.trim();
  return text;
}

export function renderReviewStep(ctx) {
  let purchase = ctx.purchase;
  const save = (patch) => { purchase = ctx.save(patch); return purchase; };
  const { body, draw, setStage, bindFetchName, voiceButton, openVoice, voicePanel } = ctx;
  function drawReview(body) {
    const checked = purchase.lines.filter(l => l.reviewed).length;
    const warned = purchase.lines.filter(l => l.warnings?.length || l.qty == null).length;
    body.innerHTML = `
      <div class="review-summary">
        <input class="review-customer" id="revCustomer" maxlength="160" value="${esc(purchase.customer)}" placeholder="Customer name" aria-label="Customer name">
        ${!purchase.customer.trim() && purchase.pages.length ? '<button type="button" class="link-btn" data-fetch-name>Get name from photo</button>' : ''}
        <span><b>${purchase.lines.length}</b> lines</span>
        <span id="revChecked">✓ ${checked} checked</span>
        ${warned ? `<span class="warn-chip">⚠ ${warned} to verify</span>` : ''}
        ${purchase.pages.length ? `<button type="button" class="link-btn" data-view-photo>View photo</button>` : ''}
      </div>
      <p class="muted" style="margin:0">One row per item: photo · item (with size) · qty. Tap the photo to see it big.</p>
      <div class="review-list">${purchase.lines.map((l, i) => `
      <div class="card review-line${l.reviewed ? ' is-checked' : ''}" data-line="${l.id}">
        <span class="review-num${l.reviewed ? ' done' : ''}" data-num>${l.reviewed ? '✓' : i + 1}</span>
        ${purchase.pages[l.pageIndex] ? `<button type="button" class="review-thumb" data-view-photo aria-label="View photo page ${l.pageIndex + 1}"><img src="${purchase.pages[l.pageIndex]}" alt=""></button>` : '<span class="review-thumb review-thumb-empty"></span>'}
        <input class="review-input review-item" data-f="text" value="${esc(reviewLabel(l))}" maxlength="120" placeholder="Item — e.g. 6 Amp Switch" aria-label="Item ${i + 1}">
        <div class="stepper sm review-qty"><button type="button" data-d="-1" aria-label="Decrease quantity">−</button>
          <input type="number" inputmode="numeric" min="0" data-f="qty" value="${l.qty ?? ''}" aria-label="Quantity for item ${i + 1}" placeholder="Qty">
          <button type="button" data-d="1" aria-label="Increase quantity">+</button></div>
        <button type="button" class="review-remove" data-remove aria-label="Remove line ${i + 1}">×</button>
        ${l.warnings?.length ? `<p class="warn-chip review-warn">⚠ ${esc(l.warnings.join('; '))}</p>` : ''}
        ${l.qty == null ? `<p class="warn-chip review-warn">⚠ quantity unclear — type it</p>` : ''}
      </div>`).join('')}</div>
      <div class="btn-row review-actions">
        <button type="button" class="btn" id="addLine">+ Add line</button>
        ${voiceButton}
        <button type="button" class="btn primary" id="toMap">Looks right — choose models</button>
      </div>
      <dialog class="photo-viewer" aria-label="Customer parchi photo">
        <div class="sheet-top"><h2>Customer's parchi</h2><button type="button" data-close-photo aria-label="Close">×</button></div>
        <div class="photo-pages">${purchase.pages.map((src, i) => `<figure><figcaption>Page ${i + 1}</figcaption><img src="${src}" alt="Parchi page ${i + 1}"></figure>`).join('')}</div>
      </dialog>`;
    const viewer = body.querySelector('.photo-viewer');
    body.addEventListener('input', e => {
      const card = e.target.closest('[data-line]'); const f = e.target.dataset.f;
      if (!card || !f) return;
      const line = purchase.lines.find(l => l.id === card.dataset.line);
      if (!line) return;
      if (f === 'qty') line.qty = e.target.value === '' ? null : Math.max(0, parseInt(e.target.value, 10) || 0);
      else line[f] = e.target.value || null;
      if (f === 'text') line.size = extractSize(line.text || '').size; // keep size in sync for model matching
      if (f === 'qty') line.qtyRaw = e.target.value;
      if (!line.reviewed) {
        line.reviewed = true;
        card.classList.add('is-checked');
        const num = card.querySelector('[data-num]');
        if (num) { num.classList.add('done'); num.textContent = '✓'; }
        const span = body.querySelector('#revChecked');
        if (span) span.textContent = `✓ ${purchase.lines.filter(x => x.reviewed).length} checked`;
      }
      save({ lines: purchase.lines });
    });
    body.addEventListener('click', e => {
      if (e.target.closest('[data-voice]')) { openVoice(); return; }
      if (e.target.closest('[data-view-photo]')) { viewer.showModal(); return; }
      const card = e.target.closest('[data-line]');
      if (card && e.target.closest('[data-remove]')) {
        save({ lines: purchase.lines.filter(l => l.id !== card.dataset.line) }); draw(); return;
      }
      const step = e.target.closest('[data-d]');
      if (card && step) {
        const input = card.querySelector('[data-f=qty]');
        input.value = Math.max(0, (parseInt(input.value, 10) || 0) + Number(step.dataset.d));
        input.dispatchEvent(new Event('input', { bubbles: true }));
      }
    });
    body.querySelector('#revCustomer').addEventListener('input', e => save({ customer: e.target.value }));
    bindFetchName(body);
    viewer.querySelector('[data-close-photo]').onclick = () => viewer.close();
    body.querySelector('#addLine').onclick = () => { save({ lines: [...purchase.lines, blankLine()] }); draw(); };
    body.querySelector('#toMap').onclick = () => setStage('map');
    body.append(voicePanel.element);
  }
  drawReview(body);
}
