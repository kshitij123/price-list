// Pure helpers for turning Sarvam read-outs of handwritten parchis into
// clean lines. Shared by the server (scanService), the browser wizard
// (views/scan/index.js) and the tests — no DOM, no storage, no network here.
// Implementation split into scanParse/{normalize,qty,match}.js; this barrel
// keeps the public import path (public/js/scanParse.js) stable.
export { extractSize, normalizeLines, parseMarkdownText, linesFromExtract, customerFromExtract, customerFromMarkdown, textFromSarvamResult, scanResultDone } from './scanParse/normalize.js';
export { normKey, rankMatches, scoreLines } from './scanParse/match.js';

export { hindiToLatin, numberWord } from './scanParse/hindi.js';
