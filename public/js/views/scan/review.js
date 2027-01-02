// Scan wizard — Check step: check every read-out line (text, size, qty) before picking models.
// Phone layout: row 1 = number · name (wrapping textarea) · remove,
// row 2 = photo · problem text · stepper. Remove offers a 6s dock undo strip.
import { esc } from '../../format.js';
import { blankLine } from '../../purchases.js';
import { extractSize } from '../../scanParse.js';
export function reviewLabel(l) {
  const text = l.text || '';
  if (l.size && !text.toLowerCase().includes(String(l.size).toLowerCase())) return `${text} · ${l.size}`.trim();
  return text;
}

function fitTextarea(t) {
  t.style.height = 'auto';
  t.style.height = `${t.scrollHeight}px`;
}

export function renderReviewStep(ctx) {
  let purchase = ctx.purchase;
  const save = (patch) => { purchase = ctx.save(patch); return purchase; };
  const { body, draw, setStage, bindFetchName, dock } = ctx;
  let removed = null; // {line, index} for the dock undo strip

  ctx.setPrimary({ id: 'toMap', label: 'Item chuno', onTap: () => setStage('map') });

  function drawReview(body) {
    const toCheck = purchase.lines.filter(l => l.warnings?.length || l.qty == null).length;
    body.innerHTML = `
      <div class="review-head">
        <input class="review-customer" id="revCustomer" maxlength="160" value="${esc(purchase.customer)}" placeholder="Customer name" aria-label="Customer name">
        <div class="review-summary-line">
          <span><b>${purchase.lines.length}</b> item · <span id="revToCheck">${toCheck} dekhna hai</span></span>
          ${purchase.pages.length ? '<button type="button" class="link-btn" data-view-photo>Photo dekho</button>' : ''}
        </div>
        ${!purchase.customer.trim() && purchase.pages.length && !purchase.nameChecked ? '<button type="button" class="link-btn" data-fetch-name>Get name from photo</button>' : ''}
      </div>
      <p class="muted" style="margin:0">Naam aur ginti dekh lo</p>
      <div class="review-list">${purchase.lines.map((l, i) => `
      <div class="card review-line${l.reviewed ? ' is-checked' : ''}" data-line="${l.id}">
        <span class="review-num${l.reviewed ? ' done' : ''}" data-num>${l.reviewed ? '✓' : i + 1}</span>
        <textarea class="review-input review-item" data-f="text" rows="1" maxlength="120" placeholder="Item — e.g. 6 Amp Switch" aria-label="Item ${i + 1}">${esc(reviewLabel(l))}</textarea>
        <button type="button" class="review-remove" data-remove aria-label="Remove line ${i + 1}">×</button>
        ${purchase.pages[l.pageIndex] ? `<button type="button" class="review-thumb" data-view-photo aria-label="View photo page ${l.pageIndex + 1}"><img src="${purchase.pages[l.pageIndex]}" alt=""></button>` : '<span class="review-thumb review-thumb-empty"></span>'}
        <span class="review-problem">${l.warnings?.length ? esc(l.warnings.join('; ')) : l.qty == null ? 'Kitne piece? Likho' : ''}</span>
        <div class="stepper review-qty"><button type="button" data-d="-1" aria-label="Decrease quantity">−</button>
          <input type="number" inputmode="numeric" min="0" data-f="qty" value="${l.qty ?? ''}" aria-label="Quantity for item ${i + 1}" placeholder="Qty">
          <button type="button" data-d="1" aria-label="Increase quantity">+</button></div>
      </div>`).join('')}</div>
      <div class="btn-row review-actions">
        <button type="button" class="btn" id="addLine">+ Add line</button>
      </div>
      <dialog class="photo-viewer" aria-label="Customer parchi photo">
        <div class="sheet-top"><h2>Customer's parchi</h2><button type="button" data-close-photo aria-label="Close">×</button></div>
        <div class="photo-pages">${purchase.pages.map((src, i) => `<figure><figcaption>Page ${i + 1}</figcaption><img src="${src}" alt="Parchi page ${i + 1}"></figure>`).join('')}</div>
      </dialog>`;
    body.querySelectorAll('textarea[data-f="text"]').forEach(fitTextarea);
    const viewer = body.querySelector('.photo-viewer');
    body.addEventListener('input', e => {
      const card = e.target.closest('[data-line]'); const f = e.target.dataset.f;
      if (!card || !f) return;
      const line = purchase.lines.find(l => l.id === card.dataset.line);
      if (!line) return;
      if (f === 'text') fitTextarea(e.target);
      if (f === 'qty') line.qty = e.target.value === '' ? null : Math.max(0, parseInt(e.target.value, 10) || 0);
      else line[f] = e.target.value || null;
      if (f === 'text') line.size = extractSize(line.text || '').size;
      if (f === 'qty') line.qtyRaw = e.target.value;
      if (!line.reviewed) {
        line.reviewed = true;
        card.classList.add('is-checked');
        const num = card.querySelector('[data-num]');
        if (num) { num.classList.add('done'); num.textContent = '✓'; }
      }
      save({ lines: purchase.lines });
      const tc = body.querySelector('#revToCheck');
      if (tc) tc.textContent = `${purchase.lines.filter((x) => x.warnings?.length || x.qty == null).length} dekhna hai`;
    });
    body.addEventListener('keydown', e => {
      // Enter in the name field closes the keyboard instead of adding a line.
      if (e.key === 'Enter' && e.target.matches('textarea[data-f="text"]')) {
        e.preventDefault();
        e.target.blur();
      }
    });
    body.addEventListener('click', e => {
      if (e.target.closest('[data-view-photo]')) { viewer.showModal(); return; }
      const card = e.target.closest('[data-line]');
      if (card && e.target.closest('[data-remove]')) {
        const idx = purchase.lines.findIndex(l => l.id === card.dataset.line);
        removed = { line: purchase.lines[idx], index: idx };
        save({ lines: purchase.lines.filter(l => l.id !== card.dataset.line) });
        draw({ keep: purchase.lines[Math.min(idx, purchase.lines.length - 1)]?.id });
        dock?.showNotice({
          text: `${removed.line.freeText || removed.line.text || 'Item'} hata diya`,
          actions: [{
            label: 'Wapas lo',
            onTap: () => {
              if (!removed) return;
              const lines = [...purchase.lines];
              lines.splice(Math.min(removed.index, lines.length), 0, removed.line);
              removed = null;
              save({ lines });
              dock.hideNotice();
              draw();
            },
          }],
          timeoutMs: 6000,
          onClose: () => { removed = null; },
        });
        return;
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
  }
  drawReview(body);
}
