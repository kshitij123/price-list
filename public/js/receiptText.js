/**
 * Receipt layout builders: the canvas pages for a 58mm receipt (header,
 * items, totals, footer) shared by the quote, picking-slip and final-parchi
 * dialogs in receipt.js. Pure layout — no DOM dialogs, no printer I/O.
 */
import { date, money } from './format.js';
import { receiptHeading } from './thermal.js';

// Keep the entire wordmark and date inside one compact Bluetooth graphic.
export const headerTop = 32;
export const headerHeight = 24;
export const logo = new Image();
logo.src = '/images/rse-logo.png?v=2';

// Keep an item together across page breaks and use the full width for names.
export function receiptPages(items, width, summary, { picking = false } = {}) {
  const { issued, customer, total, note, contact, mobile, terms } = summary;
  const pages = [];
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = 4096;
  const ctx = canvas.getContext('2d');
  const space = width - 24;
  let y = 0;
  function start() {
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, width, canvas.height);
    ctx.fillStyle = '#000';
    y = 16;
  }
  function finish() {
    const page = document.createElement('canvas');
    page.width = width;
    page.height = y + 16;
    page.getContext('2d').drawImage(canvas, 0, 0);
    pages.push(page);
  }
  function wrap(name, available = space) {
    const lines = [];
    let line = '';
    // Keep complete words together, splitting only tokens wider than the roll.
    for (const word of name.trim().split(/\s+/)) {
      if (line && ctx.measureText(line + ' ' + word).width > available) {
        lines.push(line);
        line = '';
      }
      if (line) line += ' ';
      if (ctx.measureText(word).width <= available) {
        line += word;
        continue;
      }
      for (const char of word) {
        if (ctx.measureText(line + char).width > available) {
          lines.push(line);
          line = '';
        }
        line += char;
      }
    }
    if (line) lines.push(line);
    return lines;
  }
  const simple = summary.simple;
  start();
  function centered(value, font, height) {
    ctx.font = font;
    ctx.textAlign = 'center';
    for (const part of wrap(value)) {
      ctx.fillText(part, width / 2, y + height - 6);
      y += height;
    }
  }
  function pair(left, right, font, height) {
    ctx.font = font;
    const leftWidth = ctx.measureText(left).width;
    const rightWidth = ctx.measureText(right).width;
    const scale = Math.min(1, (space - 12) / (leftWidth + rightWidth));
    ctx.textAlign = 'left';
    ctx.fillText(left, 12, y + height - 6, leftWidth * scale);
    ctx.textAlign = 'right';
    ctx.fillText(right, width - 12, y + height - 6, rightWidth * scale);
    y += height;
  }
  if (simple) {
    // Just the customer's name, big. No logo/date/shop formalities.
    y = 18;
    if (customer) centered(customer, 'bold 30px sans-serif', 38);
    ctx.fillRect(12, y + 8, space, 2);
    y += 26;
  } else {
    y = headerTop;
    if (logo.naturalWidth) {
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(logo, 362, 124, 1256, 476, 12, y + 2, 53, 20);
    }
    ctx.textAlign = 'right';
    ctx.font = '22px sans-serif';
    ctx.fillText(issued, width - 12, y + 20, space - 72);
    y += headerHeight + 8;
    if (contact.length) y += 10;
    for (const value of contact) centered(value, '20px sans-serif', 30);
    y += 10;
    centered(receiptHeading(customer), '18px sans-serif', 26);
    centered(customer, 'bold 28px sans-serif', 35);
    if (mobile) centered('Tel ' + mobile, '20px sans-serif', 32);
    y += 20;
    pair('Items', picking ? 'Req qty · write avl qty' : 'Unit price', '20px sans-serif', 42);
    ctx.fillRect(12, y + 4, space, 2);
    y += 18;
  }

  // Reserve 18 mm of writing width at 8 dots/mm.
  const correctionHeight = 34;
  function quantityCorrection(baseline) {
    ctx.font = '19px sans-serif';
    ctx.fillText('New qty', 12, baseline);
    const start = Math.ceil(12 + ctx.measureText('New qty').width) + 7;
    for (let dot = 0; dot < 144; dot += 7) ctx.fillRect(start + dot, baseline, 3, 2);
  }
  function valueRun(value, size, label = '') {
    const labelFont = '600 20px sans-serif';
    const valueFont = 'bold ' + size + 'px sans-serif';
    ctx.font = labelFont;
    const offset = label ? ctx.measureText(label).width + 7 : 0;
    ctx.font = valueFont;
    const span = Math.min(space, offset + ctx.measureText(value).width);
    return {
      span,
      draw(x, baseline) {
        ctx.textAlign = 'left';
        ctx.font = labelFont;
        if (label) ctx.fillText(label, x, baseline);
        ctx.font = valueFont;
        ctx.fillText(value, x + offset, baseline, space - offset);
      },
    };
  }
  const grandTotal = valueRun(total, 34);
  const stackedTotal = ctx.measureText('Total   ').width + grandTotal.span > space;
  ctx.font = '20px sans-serif';
  const termLines = wrap(terms);
  const footer = simple ? (picking ? 24 : 76) : (stackedTotal ? 96 : 54) + (note ? 30 : 0)
    + (terms ? 36 + termLines.length * 26 : 0) + 59;
  for (const [index, { name, qty, price, amount, savings }] of items.entries()) {
    const reserve = index === items.length - 1 ? footer : 0;
    ctx.font = '500 23px sans-serif';
    const number = (index + 1) + '.';
    const indent = Math.ceil(ctx.measureText(number + ' ').width);
    const lines = wrap(name, space - indent);
    const quantity = simple ? null : valueRun(String(qty), 30, 'Qty');
    const unitPrice = simple ? null : valueRun(price, 30);
    const stack = !simple && quantity.span + 24 + unitPrice.span > space;
    const detailHeight = savings ? 27 : 0;
    const valuesHeight = simple ? 40 : (stack ? 84 : 46) + detailHeight + correctionHeight + 16;
    const height = lines.length * 30 + valuesHeight;
    if (y > 16 && y + height + reserve + 16 > canvas.height) { finish(); start(); }
    ctx.textAlign = 'left';
    ctx.font = '500 23px sans-serif';
    for (const [row, part] of lines.entries()) {
      if (y + 30 + valuesHeight + 16 + reserve > canvas.height) { finish(); start(); }
      if (row === 0) ctx.fillText(number, 12, y + 23);
      ctx.fillText(part, 12 + indent, y + 23);
      y += 30;
    }
    if (simple) {
      // One detail line: "2 × ₹66.69" left, line amount (or avl blank) right.
      ctx.textAlign = 'left';
      ctx.font = '20px sans-serif';
      ctx.fillText(picking ? `Req ${qty}` : `${qty} × ${price}`, 12 + indent, y + 24);
      ctx.textAlign = 'right';
      ctx.font = 'bold 26px sans-serif';
      ctx.fillText(picking ? 'Avl ______' : (amount ?? '—'), width - 12, y + 24);
      y += 40;
    } else {
      quantity.draw(12, y + 34);
      unitPrice.draw(width - 12 - unitPrice.span, y + (stack ? 72 : 34));
      y += stack ? 84 : 46;
      if (savings) pair('MRP ' + savings.mrp, 'Save ' + savings.discount, '19px sans-serif', 27);
      ctx.textAlign = 'left';
      quantityCorrection(y + correctionHeight - 10);
      y += correctionHeight + 16;
      ctx.fillRect(12, y - 12, space, 2);
    }
  }
  if (simple) {
    if (!picking) {
      ctx.fillRect(12, y, space, 2);
      y += 8;
      ctx.textAlign = 'left';
      ctx.font = 'bold 26px sans-serif';
      ctx.fillText('Total', 12, y + 30);
      ctx.textAlign = 'right';
      ctx.font = 'bold 34px sans-serif';
      ctx.fillText(total, width - 12, y + 30);
      y += 44;
      ctx.fillRect(12, y, space, 2);
      ctx.fillRect(12, y + 6, space, 2);
      y += 6;
    }
  } else {
    ctx.font = 'bold 34px sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(picking ? 'Write avl qty on dots above' : 'Total', 12, y + 36);
    grandTotal.draw(width - 12 - grandTotal.span, y + (stackedTotal ? 78 : 36));
    y += stackedTotal ? 96 : 54;
    ctx.fillRect(12, y, space, 2);
    ctx.fillRect(12, y + 6, space, 2);
    y += 6;
    if (note) centered(note, '20px sans-serif', 30);
    if (terms) {
      ctx.textAlign = 'left';
      ctx.font = 'bold 21px sans-serif';
      ctx.fillText('Terms & conditions', 12, y + 31);
      y += 36;
      ctx.font = '20px sans-serif';
      for (const line of termLines) {
        ctx.fillText(line, 12, y + 20);
        y += 26;
      }
    }
    centered('Thank you for your visit!', 'bold 22px sans-serif', 42);
    y += 11;
  }
  finish();
  canvas.height = 0;
  return pages;
}
