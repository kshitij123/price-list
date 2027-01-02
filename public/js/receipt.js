// Receipt dialogs (quote preview, godown slip, final parchi): modal, shop details, print/share flow.
// Canvas layout itself lives in receiptText.js; printer/PDF transports in thermal.js/receiptPdf.js.
import { connectPrinter, disconnectPrinter, printerName, printReceipt, receiptHeading, receiptText } from './thermal.js';
import { date, money } from './format.js';
import { receiptPdf } from './receiptPdf.js';
import { headerTop, headerHeight, logo, receiptPages } from './receiptText.js';


const canPrint = () => !!navigator.bluetooth?.requestDevice && window.isSecureContext;
export const receiptLabel = 'Preview receipt';

export function showReceipt(body, lines, customer = '', opts = {}) {
  // opts.mode: 'quote' (default) | 'picking' (godown slip: no prices, dotted "New qty" line
  // to write available qty in pen) | 'final' (final parchi with actual quantities)
  const picking = opts.mode === 'picking';
  const title = opts.title || (picking ? 'Warehouse slip' : opts.mode === 'final' ? 'Final customer list' : receiptLabel);
  const now = new Date();
  // Scan customer lists (picking/final) get the simple layout: customer name only,
  // each line's amount, total. Quotes keep the formal shop receipt.
  const simple = picking || opts.mode === 'final';
  const summary = {
    issued: date(now.toISOString()),
    customer: customer.trim(),
    // Lines here carry unit (scan) or amount (Quotes) — support both.
    total: picking ? '' : money(lines.reduce((s, l) => s + (l.amount ?? (l.unit ?? 0) * l.qty), 0)),
    note: picking ? '' : lines.some(line => line.unit == null) ? 'Unpriced items excluded' : '',
    simple, picking,
  };
  const content = lines.map(({ p, qty, unit }) => ({
    name: p.name, qty,
    amount: unit == null ? null : money(unit * qty),
    price: picking ? 'Avl ______' : unit == null ? 'On request' : money(unit),
    savings: !picking && unit != null && p.mrp > unit
      ? { mrp: money(p.mrp), discount: money((p.mrp - unit) * qty) } : null,
  }));
  let text, header;
  const dialog = document.createElement('dialog');
  dialog.className = 'receipt';
  dialog.setAttribute('aria-labelledby', 'receipt-title');
  dialog.innerHTML = `
    <div class="sheet-top">
      <h2 id="receipt-title">${title}</h2>
      <button type="button" data-options aria-label="Edit receipt details" aria-expanded="false">
        <svg aria-hidden="true" viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round">
          <path d="M3 7h4m6 0h8M3 17h8m6 0h4"/><circle cx="10" cy="7" r="3"/><circle cx="14" cy="17" r="3"/>
        </svg>
        <span>Cancel</span>
      </button>
      <button type="button" data-close aria-label="Close">×</button>
    </div>
    <form class="receipt-options" hidden>
      <label class="field">Customer phone · this print only<input type="tel" name="mobile" maxlength="24" autocomplete="off"></label>
      <b>Shop details</b>
      <p class="muted">Saved in this browser. Blank fields are omitted.</p>
      <label class="field">Full shop name<input name="shop" maxlength="70" placeholder="Optional"></label>
      <label class="field">Address<input name="address" maxlength="120"></label>
      <label class="field">Shop phone<input type="tel" name="phone" maxlength="24"></label>
      <label class="field">Terms &amp; conditions<textarea name="terms" rows="3" maxlength="240"></textarea></label>
      <button class="btn primary" type="submit">Apply details</button>
    </form>
    <div class="receipt-preview" aria-label="Receipt with quantities, unit prices and total"></div>
    <p class="muted" role="status"></p>
    <div class="btn-row">
      <button type="button" class="btn primary" data-print>Connect printer</button>
      <button type="button" class="btn wa" data-share>WhatsApp PDF</button>
    </div>
    <div class="receipt-printer">
      <label class="link-btn">Paper size · <span data-size>58 mm</span>
        <select aria-label="Change paper size"><option value="384" selected>58 mm</option><option value="576">80 mm</option></select>
      </label>
      <button type="button" class="link-btn" data-change>Change printer</button>
    </div>`;
  body.append(dialog);

  const form = dialog.querySelector('form');
  const options = dialog.querySelector('[data-options]');
  const width = dialog.querySelector('select');
  const preview = dialog.querySelector('.receipt-preview');
  const status = dialog.querySelector('[role=status]');
  const print = dialog.querySelector('[data-print]');
  const change = dialog.querySelector('[data-change]');
  const shareButton = dialog.querySelector('[data-share]');
  const close = dialog.querySelector('[data-close]');
  close.onclick = () => dialog.close();
  dialog.onclose = () => { if (!working && !dialog.open) dialog.remove(); };
  const supported = canPrint();
  print.hidden = !supported;
  let working = false;
  dialog.oncancel = event => { if (working) event.preventDefault(); };

  function update(message) {
    const printer = printerName();
    change.hidden = !printer;
    print.textContent = printer ? 'Print via Bluetooth' : 'Connect printer';
    status.textContent = message || (printer ? 'Connected to ' + printer :
      !window.isSecureContext ? 'Open the HTTPS site to connect a Bluetooth printer.' :
      !supported ? 'This browser can’t print over Bluetooth. Chrome on iPhone uses AirPrint, which the Everycom EC58B doesn’t support.' :
      'Turn on your Everycom EC-58 and select it in the Bluetooth list. Requires Bluetooth Low Energy.');
  }
  change.onclick = () => { disconnectPrinter(); update(); };
  print.onclick = async () => {
    const printing = !!printerName();
    if (!printing && !change.hidden) return update('Printer disconnected. Connect again to print.');
    working = shareButton.disabled = options.disabled = print.disabled = width.disabled = change.disabled = close.disabled = true;
    status.textContent = printing ? 'Sending receipt…' : 'Waiting for Bluetooth selection…';
    const notice = document.createElement('p');
    try {
      if (printing) {
        await printReceipt({ text, pages, header }, percent => {
          status.textContent = 'Sending receipt… ' + percent + '%';
        });
        update('Receipt sent to ' + printerName() + '. Check the paper before printing again.');
      } else {
        // A modal dialog makes in-page device pickers outside it inert.
        // Leave the top layer before requesting a device, within this tap.
        dialog.close();
        notice.className = 'muted';
        notice.setAttribute('role', 'status');
        notice.textContent = 'Select your printer in the Bluetooth list. If no list appears, check Bluetooth access for your browser.';
        const trigger = body.querySelector('#receipt');
        if (trigger) {
          trigger.disabled = true;
          trigger.textContent = 'Waiting for Bluetooth…';
          trigger.after(notice);
        }
        await connectPrinter(message => { notice.textContent = message; });
        update();
      }
    } catch (err) {
      if (printing) {
        disconnectPrinter();
        update('Printing interrupted. Check the paper and restart the printer before retrying.');
      } else if (err?.name === 'NotAllowedError' || err?.name === 'SecurityError') {
        update('Bluetooth blocked. Allow your browser in Settings → Privacy & Security → Bluetooth, then reload.');
      } else if (err?.name === 'NotFoundError' || err?.name === 'AbortError') {
        update('No printer selected. Disconnect the EC58B from Thermer and try again.');
      } else update(err?.message || String(err || 'Bluetooth request failed. Check permissions and retry.'));
    } finally {
      if (!printing) {
        notice.remove();
        const trigger = body.querySelector('#receipt');
        if (trigger) {
          trigger.disabled = false;
          trigger.textContent = title;
        }
        if (dialog.isConnected && !dialog.open) dialog.showModal();
      }
      working = shareButton.disabled = options.disabled = print.disabled = width.disabled = change.disabled = close.disabled = false;
    }
  };
  update();


  const settingsKey = 'receipt.shop.v1';
  let settings = {};
  try { settings = JSON.parse(localStorage.getItem(settingsKey)) || {}; } catch {}
  for (const key of ['shop', 'address', 'phone', 'terms']) {
    form.elements[key].value = String(settings[key] || '').slice(0, form.elements[key].maxLength);
  }
  function editDetails(editing) {
    form.hidden = !editing;
    dialog.classList.toggle('editing', editing);
    options.setAttribute('aria-expanded', String(editing));
    options.setAttribute('aria-label', editing ? 'Cancel' : 'Edit receipt details');
    width.disabled = editing;
  }
  options.onclick = () => {
    if (form.hidden) {
      for (const field of form.querySelectorAll('[name]')) {
        field.defaultValue = field.value;
      }
      editDetails(true);
    } else {
      form.reset();
      editDetails(false);
    }
  };
  form.onsubmit = event => {
    event.preventDefault();
    editDetails(false);
    const { mobile, ...shop } = Object.fromEntries(new FormData(form));
    try { localStorage.setItem(settingsKey, JSON.stringify(shop)); }
    catch { update('Shop details applied for this print only. Browser storage unavailable.'); }
    draw();
  };
  let pages;
  const pdfName = () => width.value === '384' ? `${picking ? 'godown-slip' : 'quotation'}-58mm.pdf` : `${picking ? 'godown-slip' : 'quotation'}-80mm.pdf`;
  // Web Share needs a user gesture. Pass only the file, with no text or URL.
  shareButton.onclick = async () => {
    const fallback = 'File sharing is unavailable here. Try WhatsApp PDF in a browser that supports sharing files.';
    try {
      if (!navigator.share || !navigator.canShare) return update(fallback);
      const file = new File([receiptPdf(pages)], pdfName(), { type: 'application/pdf' });
      const payload = { files: [file] };
      if (!navigator.canShare(payload)) return update(fallback);
      shareButton.disabled = true;
      status.textContent = 'Choose WhatsApp to share the PDF.';
      await navigator.share(payload);
      update();
    } catch (err) {
      update(err?.name === 'AbortError' ? '' : fallback);
    } finally {
      shareButton.disabled = false;
    }
  };
  function draw() {
    const fields = form.elements;
    summary.contact = [fields.shop.value.trim(), fields.address.value.trim(), fields.phone.value.trim()]
      .filter(value => value && value !== 'RSE');
    summary.mobile = fields.mobile.value.trim();
    summary.terms = fields.terms.value.trim();
    dialog.querySelector('[data-size]').textContent = width.selectedOptions[0].textContent;
    const dots = Number(width.value);
    header = null;
    text = supported && logo.naturalWidth ? receiptText(content, dots, summary) : null;
    pages = receiptPages(content, dots, summary, { picking });
    if (text && logo.naturalWidth && !summary.simple) {
      header = pages[0].getContext('2d').getImageData(0, headerTop, dots, headerHeight);
    }
    preview.replaceChildren(...pages);
    preview.scrollTop = 0;
  }
  width.onchange = draw;
  dialog.showModal();
  if (logo.complete && logo.naturalWidth) {
    draw();
  } else {
    options.disabled = width.disabled = print.disabled = shareButton.disabled = true;
    status.textContent = 'Loading logo…';
    logo.decode().catch(() => {}).then(() => {
      if (!dialog.isConnected) return;
      options.disabled = width.disabled = print.disabled = shareButton.disabled = false;
      draw();
      if (!logo.naturalWidth) update('Logo unavailable. The receipt will print without it.');
      else update();
    });
  }
}

/** Godown picking slip: item + requested qty, no prices, dotted line for available qty. */
export function showPickingSlip(body, lines, customer = '') {
  return showReceipt(body, lines, customer, { mode: 'picking' });
}

/** Final parchi: real model, actual qty, rate, amount and total. */
export function showFinalParchi(body, lines, customer = '') {
  return showReceipt(body, lines, customer, { mode: 'final' });
}
