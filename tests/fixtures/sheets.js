// CSV fixture strings for import/export tests.
import { relDate } from './catalog.js';

const HDR = 'brand,sub_brand,category,sku,name,spec,unit,customer_price,effective_from,mrp,image_url,tags,note,active';
const row = (o) => HDR.split(',').map(k => {
  const v = o[k] ?? '';
  return /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : v;
}).join(',');

/** One updated product (price change) + one unchanged row. Minimal columns:
 * absent optional columns preserve fields, so the unchanged row stays unchanged. */
export const updateSheet = () => [
  'brand,sub_brand,sku,name,customer_price,effective_from',
  `Alpha,Switches,ALP-SW-600,Alpha Basic Switch,650,${relDate(-30)}`,
  `Beta,Modular Plates,BET-SHEET-8,8 modular sheet,200,${relDate(-60)}`,
].join('\n') + '\n';

/** New brand + new line + new product (generated SKU path also covered separately). */
export const newBrandSheet = () => [
  HDR,
  row({ brand: 'Zeta', sub_brand: 'Fans', sku: 'ZET-FAN-1', name: 'Zeta Ceiling Fan', customer_price: '1800', effective_from: relDate(-30), tags: 'fan;new', 'spec': '1200mm' }),
].join('\n') + '\n';

/** Per-row errors: bad price on line 3, missing name on line 4. */
export const errorSheet = () => [
  HDR,
  row({ brand: 'Alpha', sub_brand: 'Switches', sku: 'ALP-SW-600', name: 'Alpha Basic Switch', customer_price: '650', effective_from: relDate(-30) }),
  row({ brand: 'Alpha', sub_brand: 'Switches', sku: 'ALP-SW-1000', name: 'Alpha Premium Switch', customer_price: 'abc', effective_from: relDate(-30) }),
  row({ brand: 'Alpha', sub_brand: 'Switches', sku: 'ALP-SW-924', name: '', customer_price: '900', effective_from: relDate(-30) }),
].join('\n') + '\n';

export const missingColumnSheet = () => 'brand,name,customer_price\nAlpha,Thing,100\n';

/** BOM + quoted fields (comma/newline/escaped quote) + CRLF + trailing blank rows. */
export const fancySheet = () => {
  const lines = [
    HDR,
    row({ brand: 'Alpha', sub_brand: 'Switches', sku: 'ALP-SW-600', name: 'Alpha Basic Switch', customer_price: '₹650/-', effective_from: relDate(-30), note: 'comma, here "quoted"\nsecond line' }),
  ];
  return '﻿' + lines.join('\r\n') + '\r\n\r\n';
};

export const dupSkuSheet = () => [
  HDR,
  row({ brand: 'Alpha', sub_brand: 'Switches', sku: 'ALP-SW-600', name: 'Alpha Basic Switch', customer_price: '650', effective_from: relDate(-30) }),
  row({ brand: 'Alpha', sub_brand: 'Switches', sku: 'ALP-SW-600', name: 'Alpha Basic Switch Again', customer_price: '700', effective_from: relDate(-30) }),
].join('\n') + '\n';

/** Headers with spaces/case ("Customer Price"), absent optional columns preserve fields. */
export const spacedHeaderSheet = () => [
  'Brand, Sub Brand, Name, Customer Price, SKU',
  'Alpha,Switches,Alpha Basic Switch,660,ALP-SW-600',
].join('\n') + '\n';
