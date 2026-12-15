export const CURRENCIES = [
  { code: 'INR', symbol: '₹', locale: 'en-IN', label: 'Indian Rupee (₹)' },
  { code: 'USD', symbol: '$', locale: 'en-US', label: 'US Dollar ($)' },
  { code: 'EUR', symbol: '€', locale: 'de-DE', label: 'Euro (€)' },
  { code: 'GBP', symbol: '£', locale: 'en-GB', label: 'British Pound (£)' },
  { code: 'AED', symbol: 'د.إ', locale: 'en-AE', label: 'UAE Dirham' },
  { code: 'SGD', symbol: 'S$', locale: 'en-SG', label: 'Singapore Dollar' },
  { code: 'CAD', symbol: 'C$', locale: 'en-CA', label: 'Canadian Dollar' },
  { code: 'AUD', symbol: 'A$', locale: 'en-AU', label: 'Australian Dollar' },
  { code: 'JPY', symbol: '¥', locale: 'ja-JP', label: 'Japanese Yen' },
];

export const CURRENCY_CODES = new Set(CURRENCIES.map((c) => c.code));

/** Approximate offline reference rates per 1 USD (used only as editable starting defaults). */
const UNITS_PER_USD = {
  USD: 1,
  INR: 85,
  EUR: 0.92,
  GBP: 0.79,
  AED: 3.67,
  SGD: 1.34,
  CAD: 1.39,
  AUD: 1.54,
  JPY: 152,
};

const roundRate = (n) => {
  if (!Number.isFinite(n) || n <= 0) return 1;
  return n >= 10 ? Math.round(n * 100) / 100 : Math.round(n * 10000) / 10000;
};

/** Default conversion rates expressed as: 1 <currency> = X <baseCode>. */
export function defaultRatesForBase(baseCode = 'INR') {
  const basePerUsd = UNITS_PER_USD[baseCode] || UNITS_PER_USD.INR;
  const out = {};
  for (const c of CURRENCIES) {
    out[c.code] = c.code === baseCode ? 1 : roundRate(basePerUsd / (UNITS_PER_USD[c.code] || 1));
  }
  return out;
}

/** Merge saved user rates with defaults so every supported currency always has a positive rate. */
export function effectiveRates(baseCode = 'INR', savedRates = null) {
  const base = defaultRatesForBase(baseCode);
  if (savedRates && typeof savedRates === 'object') {
    for (const c of CURRENCIES) {
      const v = Number(savedRates[c.code]);
      if (Number.isFinite(v) && v > 0) base[c.code] = v;
    }
  }
  base[baseCode] = 1;
  return base;
}

/** Rebase user-edited rates cleanly when switching the Base Display Currency. */
export function rebaseExchangeRates(oldBase, newBase, savedRates) {
  if (oldBase === newBase) return effectiveRates(newBase, savedRates);
  const current = effectiveRates(oldBase, savedRates);
  const pivot = current[newBase] || 1;
  const next = {};
  for (const c of CURRENCIES) {
    next[c.code] = c.code === newBase ? 1 : roundRate((current[c.code] || 1) / pivot);
  }
  return next;
}

/** Convert an amount from `fromCode` (defaults to `baseCode`) into `baseCode`. */
export function convertAmount(amount, fromCode, baseCode = 'INR', savedRates = null) {
  const n = toNum(amount);
  const src = fromCode && CURRENCY_CODES.has(fromCode) ? fromCode : baseCode;
  if (!n || src === baseCode) return n;
  const rates = effectiveRates(baseCode, savedRates);
  return Math.round(n * (rates[src] || 1) * 100) / 100;
}

export const itemCurrencyOf = (item, baseCode = 'INR') =>
  item?.currency && CURRENCY_CODES.has(item.currency) ? item.currency : baseCode;

export const currencyInfo = (code) => CURRENCIES.find((c) => c.code === code) || CURRENCIES[0];

export const toNum = (v) => {
  if (v === '' || v == null) return 0;
  const n = Number(String(v).replace(/,/g, ''));
  return Number.isFinite(n) ? n : 0;
};

export function formatMoney(value, code = 'INR', { decimals = 0 } = {}) {
  const { locale } = currencyInfo(code);
  return new Intl.NumberFormat(locale, {
    style: 'currency',
    currency: code,
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals || (Math.abs(toNum(value)) < 1000 && toNum(value) % 1 !== 0 ? 2 : 0),
  }).format(toNum(value));
}

export const formatPct = (n, digits = 1) => `${(Number.isFinite(n) ? n : 0).toFixed(digits)}%`;

export const groupDigits = (s = '') =>
  String(s)
    .replace(/\s+/g, '')
    .replace(/(.{4})/g, '$1 ')
    .trim();

export function safeUrl(input) {
  if (!input) return null;
  let u = String(input).trim();
  if (!u) return null;
  if (!/^[a-z][a-z0-9+.-]*:/i.test(u)) u = `https://${u}`;
  try {
    const url = new URL(u);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : null;
  } catch {
    return null;
  }
}

export const hostOf = (u) => {
  try {
    return new URL(u).host.replace(/^www\./, '');
  } catch {
    return u;
  }
};

export function formatBytes(n = 0) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}
