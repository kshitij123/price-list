// Scan wizard — Godown step: record available quantities against the printed picking slip.
import { esc } from '../../format.js';
import { toast } from '../../uiKit.js';
import { showPickingSlip } from '../../receipt.js';

export function renderGodownStep(ctx) {
  let purchase = ctx.purchase;
  const save = (patch) => { purchase = ctx.save(patch); return purchase; };
  const { body, draw, setStage, lineName, receiptLines, readPhotos, fileToDataUrl, reviewLabel } = ctx;
  function drawGodown(body) {
    const filledOf = () => purchase.lines.filter(l => l.qtyAvailable != null).length;
    const shortOf = () => purchase.lines.filter(l => l.qtyAvailable != null && l.qty != null && l.qtyAvailable < l.qty).length;
    const refreshSummary = () => {
      const f = body.querySelector('#godFilled'); if (f) f.textContent = filledOf();
      const s = body.querySelector('#godShort');
      if (s) { const n = shortOf(); s.hidden = !n; s.textContent = `⚠ ${n} short`; }
      const mf = body.querySelector('#markFull');
      if (mf && !purchase.lines.some(l => l.qtyAvailable == null && l.qty != null)) mf.remove();
    };
    body.innerHTML = `
      <div class="review-summary map-summary">
        <span><b id="godFilled">${filledOf()}</b> of ${purchase.lines.length} entered</span>
        <span class="warn-chip" id="godShort" ${shortOf() ? '' : 'hidden'}>⚠ ${shortOf()} short</span>
        ${purchase.lines.some(l => l.qtyAvailable == null && l.qty != null) ? '<button type="button" class="link-btn" id="markFull">All full</button>' : ''}
      </div>
      <div class="godown-list">${purchase.lines.map((l, i) => {
        const short = l.qtyAvailable != null && l.qty != null && l.qtyAvailable < l.qty;
        const filled = l.qtyAvailable != null;
        const asked = reviewLabel(l);
        const sub = l.productId && lineName(l) !== asked ? asked
          : !l.productId && !l.freeText ? 'No model selected yet' : '';
        return `<div class="card godown-line${short ? ' is-short' : filled ? ' is-filled' : ''}" data-line="${l.id}">
          <div class="godown-row1">
            <span class="review-num${filled ? ' done' : ''}${short ? ' short' : ''}" data-num>${filled ? '✓' : i + 1}</span>
            <span class="godown-main">
              <span class="godown-name">${esc(lineName(l))}</span>
              ${sub ? `<span class="godown-sub">${esc(sub)}</span>` : ''}
            </span>
          </div>
          <div class="godown-row2">
            <span class="godown-need">Required <b>${l.qty ?? '?'}</b>${l.qtyAvailable != null ? ` · Available <b>${l.qtyAvailable}</b>` : ''}</span>
            <div class="stepper"><button type="button" data-d="-1" aria-label="Decrease available">−</button>
              <input type="number" inputmode="numeric" min="0" data-f="avail" value="${l.qtyAvailable ?? ''}" placeholder="Avl" aria-label="Available quantity for ${esc(lineName(l))}">
              <button type="button" data-d="1" aria-label="Increase available">+</button></div>
            ${!filled && l.qty != null ? '<button type="button" class="btn godown-full-btn" data-full>Full qty</button>' : ''}
          </div>
        </div>`; }).join('')}</div>
      <input type="file" id="godownPhoto" accept="image/*" hidden>
      <input type="file" id="godownCamera" accept="image/*" capture="environment" hidden>
      <p class="muted" role="status" id="godownStatus"></p>
      <div class="godown-actions">
        <div class="btn-row">
          <button type="button" class="btn" id="godownSlipBtn">Warehouse slip</button>
        </div>
        <div class="btn-row">
          <button type="button" class="btn" id="backMap">← Item</button>
        </div>
      </div>
      <dialog class="godown-slip-sheet" aria-label="Warehouse slip">
        <div class="sheet-top"><h2>Warehouse slip</h2><button type="button" data-slip-close aria-label="Close">×</button></div>
        <div class="godown-slip-btns">
          <button type="button" class="btn" id="slip">🖨 Print warehouse slip</button>
          <button type="button" class="btn" id="photoSlip">📷 Take photo of slip</button>
          <button type="button" class="btn" id="uploadSlip">📁 Upload slip photo</button>
        </div>
      </dialog>`;
    // Bind delegated listeners ONCE per #body element. Never redraw on
    // blur/stepper: replacing the row between mousedown (blur) and click
    // swallows the tap — the next row's first tap would do nothing.
    // Rows update in place instead, and typing keeps focus.
    if (!body._godownBound) {
      body._godownBound = true;
      const updateRow = (card, line) => {
        const filled = line.qtyAvailable != null;
        const short = filled && line.qty != null && line.qtyAvailable < line.qty;
        card.classList.toggle('is-filled', filled && !short);
        card.classList.toggle('is-short', short);
        const num = card.querySelector('[data-num]');
        if (num) {
          num.classList.toggle('done', filled); num.classList.toggle('short', short);
          num.textContent = filled ? '✓' : purchase.lines.findIndex(l => l.id === line.id) + 1;
        }
        const fullBtn = card.querySelector('[data-full]');
        if (!filled && line.qty != null && !fullBtn) {
          const b = document.createElement('button');
          b.type = 'button'; b.className = 'btn godown-full-btn'; b.dataset.full = ''; b.textContent = 'Full qty';
          card.querySelector('.stepper').after(b);
        } else if (filled && fullBtn) fullBtn.remove();
      };
      body.addEventListener('input', e => {
        const card = e.target.closest('[data-line]');
        if (!card || e.target.dataset.f !== 'avail') return;
        const line = purchase.lines.find(l => l.id === card.dataset.line);
        if (!line) return;
        line.qtyAvailable = e.target.value === '' ? null : Math.max(0, parseInt(e.target.value, 10) || 0);
        save({ lines: purchase.lines });
        updateRow(card, line);
        refreshSummary();
      });
      body.addEventListener('click', e => {
        if (e.target.closest('#markFull')) {
          purchase.lines.forEach(l => { if (l.qtyAvailable == null && l.qty != null) l.qtyAvailable = l.qty; });
          save({ lines: purchase.lines }); draw(); return;
        }
        const card = e.target.closest('[data-line]');
        if (!card) return;
        const line = purchase.lines.find(l => l.id === card.dataset.line);
        const input = card.querySelector('[data-f=avail]');
        if (e.target.closest('[data-full]') && line && line.qty != null && input) {
          input.value = line.qty;
          input.dispatchEvent(new Event('input', { bubbles: true }));
          return;
        }
        const step = e.target.closest('[data-d]');
        if (step && input) {
          input.value = Math.max(0, (parseInt(input.value, 10) || 0) + Number(step.dataset.d));
          input.dispatchEvent(new Event('input', { bubbles: true }));
        }
      });
    }
    const markFullBtn = body.querySelector('#markFull');
    if (markFullBtn && !purchase.lines.some(l => l.qtyAvailable == null && l.qty != null)) markFullBtn.remove();
    const slipSheet = body.querySelector('.godown-slip-sheet');
    body.querySelector('#godownSlipBtn').onclick = () => slipSheet.showModal();
    slipSheet.querySelector('[data-slip-close]').onclick = () => slipSheet.close();
    body.querySelector('#slip').onclick = () => { slipSheet.close(); showPickingSlip(body, receiptLines(false), purchase.customer); };
    body.querySelector('#photoSlip').onclick = () => { slipSheet.close(); body.querySelector('#godownCamera').click(); };
    body.querySelector('#uploadSlip').onclick = () => { slipSheet.close(); body.querySelector('#godownPhoto').click(); };
    const onSlipPicked = async e => {
      const file = e.target.files[0]; if (!file) return;
      e.target.value = '';
      const status = body.querySelector('#godownStatus');
      status.textContent = 'Reading Rinku’s slip…';
      try {
        const lines = (await readPhotos([await fileToDataUrl(file)], 'godown')).lines;
        if (!lines.length) throw new Error('Could not read that slip.');
        // Match by order first, then by item text similarity.
        purchase.lines.forEach((l, i) => {
          const hit = lines[i] && Math.abs(lines.length - purchase.lines.length) <= 1 ? lines[i]
            : lines.find(x => x.text.toLowerCase().includes(l.text.toLowerCase().split(' ')[0]));
          if (hit && hit.qty != null) l.qtyAvailable = hit.qty;
        });
        save({ lines: purchase.lines }); draw();
        toast('Available quantities filled — please check them');
      } catch (err) { status.textContent = ''; toast(err.message || 'Could not read the slip'); }
    };
    body.querySelector('#godownPhoto').addEventListener('change', onSlipPicked);
    body.querySelector('#godownCamera').addEventListener('change', onSlipPicked);
    body.querySelector('#backMap').onclick = () => setStage('map');
    ctx.setPrimary({ id: 'toFinal', label: 'Bill banao', onTap: () => setStage('final') });
  }
  drawGodown(body);
}
