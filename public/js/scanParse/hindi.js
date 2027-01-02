// Hindi (Devanagari / Roman Hinglish) -> Latin helpers shared by scan matching
// and the voice local parser. Pure, no DOM.

const DEV_DIGITS = { '०': '0', '१': '1', '२': '2', '३': '3', '४': '4', '५': '5', '६': '6', '७': '7', '८': '8', '९': '9' };

const WORDS = {
  'स्विच': 'switch', 'सॉकेट': 'socket', 'साकेट': 'socket', 'प्लेट': 'plate',
  'तार': 'wire', 'वायर': 'wire', 'होल्डर': 'holder', 'पंखा': 'fan', 'फैन': 'fan',
  'बल्ब': 'bulb', 'लाइट': 'light', 'बोर्ड': 'board', 'बॉक्स': 'box', 'बक्सा': 'box',
  'पाइप': 'pipe', 'टेप': 'tape', 'केबल': 'cable', 'एमसीबी': 'mcb',
  'एम्पियर': 'amp', 'एम्प': 'amp', 'ऐम्पियर': 'amp', 'एम्पीयर': 'amp',
  'मॉड्यूल': 'module', 'मोड्यूल': 'module', 'बटन': 'button', 'घंटी': 'bell', 'बेल': 'bell',
  'प्लग': 'plug', 'रेगुलेटर': 'regulator', 'रीगुलेटर': 'regulator',
};

const NUMBER_WORDS = {
  'शून्य': 0, 'एक': 1, 'दो': 2, 'तीन': 3, 'चार': 4, 'पांच': 5, 'पाँच': 5, 'छह': 6, 'छः': 6,
  'सात': 7, 'आठ': 8, 'नौ': 9, 'दस': 10, 'ग्यारह': 11, 'बारह': 12, 'तेरह': 13, 'चौदह': 14,
  'पंद्रह': 15, 'पन्द्रह': 15, 'सोलह': 16, 'सत्रह': 17, 'अठारह': 18, 'उन्नीस': 19, 'बीस': 20,
  'पच्चीस': 25, 'तीस': 30, 'चालीस': 40, 'पचास': 50, 'सौ': 100,
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9,
  ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16,
  seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20, twentyfive: 25, thirty: 30,
  forty: 40, fifty: 50, hundred: 100,
  ek: 1, do: 2, teen: 3, chaar: 4, char: 4, paanch: 5, panch: 5, chhah: 6, chheh: 6, chhe: 6,
  saat: 7, sath: 7, aath: 8, nau: 9, dus: 10, das: 10, gyarah: 11, barah: 12, terah: 13,
  chaudah: 14, pandrah: 15, solah: 16, satrah: 17, atharah: 18, unnis: 19, bees: 20,
  pachees: 25, paccis: 25, pachis: 25, tees: 30, chalis: 40, pachaas: 50, sau: 100, shau: 100,
  dozen: 12, darjan: 12, darzen: 12,
};

/** Numeric value of a number-word token, or the token unchanged if unknown. */
export function numberWord(token) {
  const t = String(token ?? '').trim();
  if (/^[0-9]+$/.test(t)) return Number(t);
  const hit = NUMBER_WORDS[t.toLowerCase()];
  return hit === undefined ? t : hit;
}

export function hindiToLatin(text) {
  let s = String(text ?? '');
  s = s.replace(/[०-९]/g, (c) => DEV_DIGITS[c]);
  // Longest keys first so multi-char words win.
  for (const [k, v] of Object.entries(WORDS).sort((a, b) => b[0].length - a[0].length)) {
    s = s.split(k).join(v);
  }
  return s;
}
