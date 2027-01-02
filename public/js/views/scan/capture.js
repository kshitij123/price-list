// Scan wizard — Capture step: customer name, page photos (camera or upload), and reading them.
import { esc } from '../../format.js';
import { toast } from '../../uiKit.js';
import { blankLine } from '../../purchases.js';
import { normalizeLines } from '../../scanParse.js';

export function renderCaptureStep(ctx) {
  let purchase = ctx.purchase;
  const save = (patch) => { purchase = ctx.save(patch); return purchase; };
  const { body, draw, setStage, readPhotos, bindFetchName, fileToDataUrl } = ctx;
  function drawCapture(body) {
    body.innerHTML = `<div class="card" style="display:flex;flex-direction:column;gap:12px">
      <label class="field">Customer (optional — auto-filled from photo)<input id="cust" maxlength="160" placeholder="Name on the parchi" value="${esc(purchase.customer)}"></label>
      <p class="muted" style="margin:0">Take photos with your camera, or upload photos already on this device — 1 to 3 pages, in order.</p>
      <input type="file" id="photos" accept="image/*" multiple hidden>
      <input type="file" id="photosCamera" accept="image/*" capture="environment" hidden>
      <div class="btn-row">
        <button type="button" class="btn primary" id="snap">📷 Take photo</button>
        <button type="button" class="btn" id="uploadPhotos">📁 Upload from device</button>
      </div>
      <div id="thumbs" style="display:flex;gap:8px;flex-wrap:wrap">${purchase.pages.map((p, i) =>
        `<span style="position:relative"><img src="${p}" alt="Page ${i + 1}" style="width:84px;height:110px;object-fit:cover;border-radius:8px">
         <button type="button" class="btn danger" data-delpage="${i}" style="min-height:28px;padding:0 8px;position:absolute;top:2px;right:2px" aria-label="Remove page ${i + 1}">×</button></span>`).join('')}</div>
      <p class="muted" role="status" id="readStatus">${purchase.pages.length ? purchase.pages.length + ' page(s) ready.' : ''}</p>
      <button type="button" class="btn primary" id="read" ${purchase.pages.length ? '' : 'disabled'}>Read parchi</button>
      ${purchase.pages.length && !purchase.customer.trim() ? '<button type="button" class="btn" data-fetch-name>Get customer name from photo</button>' : ''}
      <div class="btn-row"><button type="button" class="btn" id="manual">Type it myself instead</button>
      <a class="btn" href="#/scan">All parchis</a></div></div>`;
    const status = body.querySelector('#readStatus');
    bindFetchName(body);
    body.querySelector('#cust').addEventListener('input', e => save({ customer: e.target.value }));
    // Two inputs, same on mobile and desktop: #photosCamera has capture=
    // (opens the camera app directly; on a desktop without a camera the
    // browser falls back to its file picker), #photos has no capture
    // (opens the device file picker / photo gallery, 1–3 at a time).
    body.querySelector('#snap').onclick = () => body.querySelector('#photosCamera').click();
    body.querySelector('#uploadPhotos').onclick = () => body.querySelector('#photos').click();
    const onPhotosPicked = async e => {
      const files = [...e.target.files].slice(0, 3 - purchase.pages.length);
      e.target.value = ''; // allow picking the same file again later
      if (!files.length) return;
      status.textContent = 'Preparing photos…';
      const urls = [];
      for (const f of files) urls.push(await fileToDataUrl(f));
      save({ pages: [...purchase.pages, ...urls].slice(0, 3) });
      draw();
    };
    body.querySelector('#photos').addEventListener('change', onPhotosPicked);
    body.querySelector('#photosCamera').addEventListener('change', onPhotosPicked);
    body.addEventListener('click', e => {
      const del = e.target.closest('[data-delpage]');
      if (!del) return;
      save({ pages: purchase.pages.filter((_, i) => i !== Number(del.dataset.delpage)) });
      draw();
    });
    body.querySelector('#manual').onclick = () => { save({ lines: purchase.lines.length ? purchase.lines : [blankLine()], stage: 'review' }); draw(); };
    body.querySelector('#read').onclick = async () => {
      const btn = body.querySelector('#read');
      btn.disabled = true; status.textContent = 'Reading handwriting… this can take up to a minute.';
      try {
        const read = await readPhotos(purchase.pages, null);
        const lines = normalizeLines(read.lines);
        if (!lines.length) throw new Error('Nothing readable on those photos. Try clearer, closer photos.');
        // Name from the parchi fills the customer automatically — unless
        // the shopkeeper already typed one themselves.
        const customer = purchase.customer.trim() ? purchase.customer : read.customer;
        save({ customer, lines: lines.map(l => ({ ...blankLine(), ...l })), stage: 'review' });
        draw();
      } catch (err) {
        status.textContent = '';
        toast(err.message || 'Could not read the photos');
        btn.disabled = false;
      }
    };
  }
  drawCapture(body);
}
