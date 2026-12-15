import { DEFAULT_HOLDERS, FIXED_ASSET_CATEGORIES, LIQUID_ASSET_CATEGORIES, SECRET_TYPES, assetGroupOf, newId, resolveHolder } from '../data/schema.js';
import { matchInstitution } from '../data/institutions.js';
import { parseDateInput } from './dates.js';
import { CURRENCY_CODES, safeUrl } from './format.js';
import { buildCsv } from './spreadsheet.js';

const normKey = (s) =>
  String(s || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

const TOTAL_LABELS = new Set(['total', 'grand total', 'sub total', 'subtotal', 'portfolio total', 'net total', 'summary']);

/** Parse human-formatted numbers (₹1,25,000.50, $4,200, (500), 11.5%). */
export function parseImportNumber(raw) {
  if (raw === null || raw === undefined) return null;
  let s = String(raw).trim();
  if (!s || s === '-' || s === '--' || s.toLowerCase() === 'n/a' || s.toLowerCase() === 'na') return null;
  let neg = false;
  if (/^\(.*\)$/.test(s)) {
    neg = true;
    s = s.slice(1, -1);
  }
  s = s.replace(/(?:rs\.?|inr|usd|eur|gbp|aed|sgd|cad|aud|[₹$€£%,\s])/gi, '');
  if (!s) return null;
  const n = Number(s);
  if (!Number.isFinite(n)) return null;
  return neg ? -n : n;
}

/** Fields allowed for spreadsheet upload (intentionally excludes passwords, PINs, CVVs, TOTP & card numbers). */
export function getImportableFields(module) {
  const base = module.fields
    .filter((f) => !f.virtual && f.type !== 'file' && f.type !== 'holder' && (!SECRET_TYPES.has(f.type) || f.key === 'holderPan'))
    .map((f) => ({
      ...f,
      label: f.key === 'holderName' ? 'Holding Person Name' : f.key === 'holderPan' ? 'Holder PAN Card' : f.label,
    }));

  // Add convenient broker-export helper columns where commonly found in Excel/CSV statements
  if (module.id === 'mutual') {
    const navIdx = base.findIndex((f) => f.key === 'nav');
    const investedHelper = {
      key: 'investedValue',
      label: 'Invested Amount (auto-derives Avg Cost)',
      type: 'money',
      importHelper: true,
    };
    if (navIdx >= 0) base.splice(navIdx, 0, investedHelper);
    else base.push(investedHelper);
  } else if (module.id === 'equities') {
    const valIdx = base.findIndex((f) => f.key === 'valuation');
    const ltpHelper = {
      key: 'ltp',
      label: 'Current Price / LTP (auto-derives Valuation)',
      type: 'money',
      importHelper: true,
    };
    if (valIdx >= 0) base.splice(valIdx, 0, ltpHelper);
    else base.push(ltpHelper);
  }
  return base;
}

/** Rich synonym table for auto-mapping Indian & global broker/CAS/bank/card spreadsheets. */
const FIELD_SYNONYMS = {
  title: [
    'scheme name', 'fund name', 'mutual fund', 'scheme', 'instrument title', 'plan name', 'fund',
    'debt account title', 'loan name', 'loan title', 'account title', 'title',
  ],
  nickname: ['account nickname', 'card name', 'account name', 'bank account', 'nickname', 'card', 'name'],
  ticker: ['symbol', 'ticker', 'stock', 'stock name', 'scrip', 'scrip name', 'security', 'company', 'equity', 'portfolio name', 'portfolio equity name', 'isin name'],
  institution: [
    'amc', 'fund house', 'amc fund house', 'amc name', 'bank', 'bank name', 'financial institution',
    'institution', 'issuer', 'issuing entity', 'broker', 'broker profile', 'depository', 'lender', 'financing institution', 'employer',
  ],
  provider: ['provider', 'insurance provider', 'insurer', 'company'],
  folio: ['folio', 'folio no', 'folio number', 'folio reference', 'folio id', 'folio num'],
  category: ['category', 'asset categorization', 'categorization', 'asset class', 'fund category', 'type', 'sub category', 'subcategory'],
  units: ['units', 'balance units', 'unit balance', 'units held', 'fractional units', 'fractional units held', 'qty', 'quantity', 'closing units'],
  quantity: ['qty', 'quantity', 'shares', 'volume', 'asset volume', 'asset volume quantity', 'units', 'holdings'],
  avgCost: [
    'avg cost', 'average cost', 'avg nav', 'buy nav', 'purchase nav', 'average cost of entry',
    'avg price', 'average price', 'buy avg', 'avg buy price', 'average buying price', 'average buying price per unit', 'cost price',
  ],
  investedValue: [
    'invested', 'invested value', 'invested amount', 'amount invested', 'total invested', 'total invested value',
    'investment', 'cost value', 'buy value', 'purchase value', 'invested capital', 'cost basis',
  ],
  nav: ['nav', 'current nav', 'latest nav', 'live nav', 'live net asset value', 'net asset value', 'closing nav', 'nav price'],
  ltp: ['ltp', 'last traded price', 'cmp', 'current price', 'market price', 'close price', 'closing price', 'price'],
  valuation: [
    'current value', 'market value', 'valuation', 'present value', 'current valuation', 'current valuation total',
    'net asset valuation', 'cur val', 'mkt value', 'value', 'total value', 'latest value',
  ],
  nominee: ['nominee', 'beneficiary', 'registered nominee', 'registered beneficiary nominee', 'primary registered beneficiary nominee'],
  accountNumber: ['account number', 'account no', 'a c no', 'ac no', 'acct no', 'bank account number'],
  routing: ['ifsc', 'ifsc code', 'routing', 'routing number', 'swift', 'swift code', 'routing ifsc swift code'],
  balance: ['balance', 'localized balance', 'closing balance', 'available balance', 'current balance', 'unpaid principal', 'unpaid principal balance', 'contributed balance', 'current contributed balance'],
  support: ['support', 'customer support', 'customer care', 'helpline', 'claims contact', 'phone'],
  creditLimit: ['credit limit', 'limit', 'maximum credit limit', 'total limit'],
  outstanding: ['outstanding', 'outstanding balance', 'real time outstanding balance', 'current due', 'amount due', 'bill amount'],
  dueDate: ['due date', 'payment due date', 'payment maturity date', 'bill due date'],
  expiry: ['expiry', 'expiry date', 'expiry horizon', 'valid thru'],
  debitCardVariant: ['debit card', 'card network', 'card variant', 'card network variant'],
  depository: ['depository', 'depository participant', 'dp'],
  trackingMode: ['tracking mode', 'cost tracking mode', 'mode'],
  name: ['name', 'asset name', 'nomenclature', 'portfolio name', 'scheme'],
  assetGroup: ['asset branch', 'branch', 'asset group', 'liquidity', 'group'],
  registrationId: ['registration id', 'registration no', 'receipt no', 'rc number', 'isin', 'reference id', 'legal registration'],
  acquisitionDate: ['acquisition date', 'purchase date', 'start date', 'buy date', 'opening date'],
  maturityDate: ['maturity date', 'maturity timestamp', 'due date'],
  maturityValue: ['maturity value', 'yield value', 'expected value'],
  currentValue: ['current value', 'current valuation', 'current valuation amount', 'appraised value', 'market value', 'amount', 'value'],
  location: ['location', 'storage location', 'physical location', 'vault coordinates', 'locker'],
  employerContribution: ['employer contribution', 'employer match'],
  lockIn: ['lock in', 'lock in date', 'maturity date'],
  reference: ['reference', 'loan account', 'loan number', 'reference id', 'reference identification'],
  principal: ['principal', 'borrowed', 'loan amount', 'aggregate principal borrowed'],
  apr: ['apr', 'interest rate', 'rate', 'roi', 'annualized percentage rate'],
  emi: ['emi', 'monthly installment', 'fixed monthly installment'],
  paymentDeadline: ['payment deadline', 'emi date', 'due date', 'monthly payment deadline'],
  policyName: ['policy name', 'plan name', 'insurance name', 'policy'],
  policyType: ['policy type', 'plan type', 'coverage type', 'type'],
  sumAssured: ['sum assured', 'coverage', 'cover', 'coverage amount', 'total sum assured'],
  premium: ['premium', 'premium amount', 'premium installment', 'annual premium'],
  premiumDue: ['premium due', 'premium due date', 'renewal date', 'due date'],
  cashSurrenderValue: ['surrender value', 'cash surrender value', 'fund value', 'current cash surrender value'],
  description: ['description', 'resource description', 'item', 'commodity', 'metal description'],
  metal: ['metal', 'metal specification', 'commodity type'],
  purity: ['purity', 'karat', 'carat', 'fineness'],
  weight: ['weight', 'mass', 'mass weight', 'grams', 'net weight'],
  weightUnit: ['unit', 'weight unit'],
  costBasis: ['cost basis', 'purchase price', 'buy value', 'invested', 'capital investment basis'],
  estValue: ['estimated value', 'realizable value', 'current value', 'market value', 'estimated realizable value'],
  portalNickname: ['portal nickname', 'portal name'],
  portalUrl: ['portal url', 'url', 'website', 'link', 'login url', 'amc portal link'],
  currency: ['currency', 'ccy', 'curr', 'fx'],
  portfolioGroup: ['folder', 'folder name', 'sub folder', 'subfolder', 'demat', 'demat account', 'demat account folder name', 'account folder name', 'portfolio group', 'broker account'],
  holderName: ['holder', 'holder name', 'holding person', 'investor', 'investor name', 'owner', 'account holder', 'member', 'first holder'],
  holderPan: ['pan', 'pan card', 'pan no', 'pan number', 'holder pan', 'investor pan', 'tax id'],
  notes: ['notes', 'additional notes', 'remarks', 'comments', 'comment', 'memo'],
};

function scoreHeaderForField(headerNorm, field) {
  if (!headerNorm) return 0;
  const labelNorm = normKey(field.label);
  const keyNorm = normKey(field.key);
  const syns = FIELD_SYNONYMS[field.key] || [];
  if (headerNorm === labelNorm || headerNorm === keyNorm) return 100;
  for (const s of syns) {
    if (headerNorm === s) return 95;
  }
  for (const s of syns) {
    if (s.length >= 4 && headerNorm.includes(s)) return 75;
    if (headerNorm.length >= 4 && s.includes(headerNorm)) return 65;
  }
  if (labelNorm.length >= 5 && headerNorm.includes(labelNorm)) return 70;
  return 0;
}

/** Auto-detect the header row index in a raw 2D sheet (skips top report title/metadata lines). */
export function detectHeaderRow(rows, module) {
  if (!Array.isArray(rows) || rows.length === 0) return 0;
  const fields = getImportableFields(module);
  const limit = Math.min(rows.length, 25);
  let bestIdx = 0;
  let bestScore = -1;

  for (let i = 0; i < limit; i++) {
    const row = rows[i] || [];
    const nonEmpty = row.filter((c) => String(c || '').trim() !== '');
    if (nonEmpty.length < 2) continue;
    let matchedCols = 0;
    let score = 0;
    for (const cell of nonEmpty) {
      const h = normKey(cell);
      if (!h || /^\d+(\.\d+)?$/.test(h)) continue;
      let cellBest = 0;
      for (const f of fields) {
        cellBest = Math.max(cellBest, scoreHeaderForField(h, f));
      }
      if (cellBest >= 65) {
        matchedCols++;
        score += cellBest;
      }
    }
    const totalScore = matchedCols * 120 + score + nonEmpty.length * 5;
    if (totalScore > bestScore) {
      bestScore = totalScore;
      bestIdx = i;
    }
  }
  return bestIdx;
}

/** Auto-map column indices -> module field keys (unique best match per field). */
export function autoMapColumns(headers, module) {
  const fields = getImportableFields(module);
  const candidates = [];
  for (let col = 0; col < headers.length; col++) {
    const h = normKey(headers[col]);
    if (!h) continue;
    for (const f of fields) {
      const s = scoreHeaderForField(h, f);
      if (s >= 65) candidates.push({ col, key: f.key, score: s });
    }
  }
  candidates.sort((a, b) => b.score - a.score);
  const mapping = {};
  const usedCols = new Set();
  const usedKeys = new Set();
  for (const c of candidates) {
    if (usedCols.has(c.col) || usedKeys.has(c.key)) continue;
    mapping[c.col] = c.key;
    usedCols.add(c.col);
    usedKeys.add(c.key);
  }
  return mapping;
}

function coerceOption(raw, options) {
  if (!raw || !Array.isArray(options)) return raw;
  const q = normKey(raw);
  for (const o of options) {
    const val = typeof o === 'string' ? o : o.value;
    const lbl = typeof o === 'string' ? o : o.label;
    if (normKey(val) === q || normKey(lbl) === q) return val;
  }
  for (const o of options) {
    const val = typeof o === 'string' ? o : o.value;
    const lbl = typeof o === 'string' ? o : o.label;
    if (normKey(lbl).includes(q) || q.includes(normKey(val))) return val;
  }
  return raw;
}

function matchExistingItem(module, patch, existingItems) {
  const norm = (v) => normKey(v);
  const idKeysByModule = {
    mutual: [
      (a, b) => a.folio && b.folio && norm(a.folio) === norm(b.folio) && norm(a.title) === norm(b.title),
      (a, b) => a.title && b.title && norm(a.title) === norm(b.title),
    ],
    equities: [
      (a, b) => a.ticker && b.ticker && a.institution && b.institution && norm(a.ticker) === norm(b.ticker) && norm(a.institution) === norm(b.institution),
      (a, b) => a.ticker && b.ticker && norm(a.ticker) === norm(b.ticker),
    ],
    banking: [
      (a, b) => a.accountNumber && b.accountNumber && norm(a.accountNumber) === norm(b.accountNumber),
      (a, b) => a.nickname && b.nickname && a.institution && b.institution && norm(a.nickname) === norm(b.nickname) && norm(a.institution) === norm(b.institution),
      (a, b) => a.nickname && b.nickname && norm(a.nickname) === norm(b.nickname),
    ],
    credit: [
      (a, b) => a.nickname && b.nickname && a.institution && b.institution && norm(a.nickname) === norm(b.nickname) && norm(a.institution) === norm(b.institution),
      (a, b) => a.nickname && b.nickname && norm(a.nickname) === norm(b.nickname),
    ],
    retirement: [
      (a, b) => a.name && b.name && a.institution && b.institution && norm(a.name) === norm(b.name) && norm(a.institution) === norm(b.institution),
      (a, b) => a.name && b.name && norm(a.name) === norm(b.name),
    ],
    assets: [
      (a, b) => a.registrationId && b.registrationId && norm(a.registrationId) === norm(b.registrationId),
      (a, b) => a.name && b.name && norm(a.name) === norm(b.name),
    ],
    liabilities: [
      (a, b) => a.reference && b.reference && norm(a.reference) === norm(b.reference),
      (a, b) => a.title && b.title && norm(a.title) === norm(b.title),
    ],
    insurance: [
      (a, b) => a.policyName && b.policyName && norm(a.policyName) === norm(b.policyName),
    ],
    commodities: [
      (a, b) => a.description && b.description && norm(a.description) === norm(b.description),
    ],
  };

  const rules = idKeysByModule[module.id] || [
    (a, b) => a[module.titleKey] && b[module.titleKey] && norm(a[module.titleKey]) === norm(b[module.titleKey]),
  ];
  for (const rule of rules) {
    const found = existingItems.find((ex) => rule(ex, patch));
    if (found) return found;
  }
  return null;
}

/** Convert a raw spreadsheet row into a sanitized partial patch for `module`. */
export function parseRowToPatch(rowValues, mapping, module, holders = DEFAULT_HOLDERS) {
  const fields = getImportableFields(module);
  const fieldMap = Object.fromEntries(fields.map((f) => [f.key, f]));
  const rawPatch = {};

  for (const [colStr, key] of Object.entries(mapping || {})) {
    if (!key) continue;
    const f = fieldMap[key];
    if (!f) continue;
    const raw = rowValues[Number(colStr)];
    if (raw === undefined || raw === null) continue;
    const str = String(raw).trim();
    if (!str) continue;

    if (f.type === 'money' || f.type === 'number' || f.type === 'computed') {
      const n = parseImportNumber(str);
      if (n !== null) rawPatch[key] = n;
    } else if (f.type === 'date') {
      const d = parseDateInput(str, { monthOnly: false });
      if (d) rawPatch[key] = d;
    } else if (f.type === 'month') {
      const d = parseDateInput(str, { monthOnly: true }) || parseDateInput(str, { monthOnly: false });
      if (d) rawPatch[key] = d;
    } else if (f.type === 'url') {
      const u = safeUrl(str);
      if (u) rawPatch[key] = u;
    } else if (f.type === 'currency') {
      const code = str.toUpperCase().replace(/[^A-Z]/g, '');
      if (CURRENCY_CODES.has(code)) rawPatch[key] = code;
    } else if (f.type === 'select' || f.type === 'segmented') {
      const opts = typeof f.options === 'function' ? [...FIXED_ASSET_CATEGORIES, ...LIQUID_ASSET_CATEGORIES] : f.options;
      rawPatch[key] = coerceOption(str, opts);
    } else {
      rawPatch[key] = key === 'holderPan' ? str.toUpperCase().replace(/[^A-Z0-9-]/g, '') : str;
    }
  }

  // Link imported holderName / holderPan to an existing family holder profile if it matches
  if (rawPatch.holderName || rawPatch.holderPan) {
    const resolved = resolveHolder(rawPatch, holders);
    if (!resolved.inferred && resolved.id !== 'custom') {
      rawPatch.holderId = resolved.id;
      if (normKey(rawPatch.holderName) === normKey(resolved.name)) delete rawPatch.holderName;
      if (resolved.pan && normKey(rawPatch.holderPan) === normKey(resolved.pan)) delete rawPatch.holderPan;
    } else if (resolved.id === 'custom') {
      rawPatch.holderId = 'custom';
    }
  }

  // Module-specific smart derivations (makes real broker/AMC exports work effortlessly)
  if (module.id === 'mutual') {
    const { investedValue, ...rest } = rawPatch;
    const out = { ...rest };
    if (out.units > 0 && out.nav > 0) {
      out.valuation = Math.round(out.units * out.nav * 100) / 100;
    } else if (out.units > 0 && out.valuation > 0 && !(out.nav > 0)) {
      out.nav = Math.round((out.valuation / out.units) * 10000) / 10000;
    } else if (out.valuation > 0 && !(out.units > 0) && !(out.nav > 0)) {
      out.units = 1;
      out.nav = out.valuation;
    }
    if (investedValue > 0 && out.units > 0 && !(out.avgCost > 0)) {
      out.avgCost = Math.round((investedValue / out.units) * 10000) / 10000;
    }
    if (out.category) {
      const c = normKey(out.category);
      if (c.includes('equity') || c.includes('elss') || c.includes('cap') || c.includes('index')) out.category = 'Equity';
      else if (c.includes('debt') || c.includes('liquid') || c.includes('gilt') || c.includes('bond') || c.includes('overnight')) out.category = 'Debt';
      else if (c.includes('hybrid') || c.includes('balanced') || c.includes('arbitrage')) out.category = 'Hybrid';
    }
    return out;
  }

  if (module.id === 'equities') {
    const { ltp, ...rest } = rawPatch;
    const out = { ...rest };
    if (ltp > 0 && out.quantity > 0 && !(out.valuation > 0)) {
      out.valuation = Math.round(out.quantity * ltp * 100) / 100;
    }
    if (!out.trackingMode) {
      if (out.quantity > 0 || out.avgCost > 0) out.trackingMode = 'holding';
      else if (out.investedValue > 0) out.trackingMode = 'portfolio';
    }
    return out;
  }

  if (module.id === 'assets' && !rawPatch.assetGroup && rawPatch.category) {
    rawPatch.assetGroup = assetGroupOf(rawPatch);
  }

  // Auto-fill official portal URL if institution matched and portalUrl wasn't supplied
  if (rawPatch.institution && !rawPatch.portalUrl && module.fields.some((f) => f.key === 'portalUrl')) {
    const inst = matchInstitution(rawPatch.institution);
    if (inst) {
      rawPatch.portalUrl = inst.url;
      if (!rawPatch.portalNickname) rawPatch.portalNickname = `${inst.name} Portal`;
    }
  }

  return rawPatch;
}

/**
 * Build a non-destructive preview plan comparing parsed rows against existing module items.
 * Returns rows with status: 'new' | 'update' | 'same' | 'skip'.
 */
export function buildImportPlan(rows, headerRowIndex, mapping, module, existingItems = [], holders = DEFAULT_HOLDERS, defaultPatch = null) {
  const dataRows = rows.slice(headerRowIndex + 1);
  const fieldByKey = Object.fromEntries(module.fields.map((f) => [f.key, f]));
  const plan = [];

  for (let i = 0; i < dataRows.length; i++) {
    const values = dataRows[i] || [];
    if (!values.some((v) => String(v || '').trim() !== '')) continue;
    const rawParsed = parseRowToPatch(values, mapping, module, holders);
    const patch = defaultPatch ? { ...defaultPatch, ...rawParsed } : rawParsed;
    const titleVal = patch[module.titleKey];

    // Skip footer summary rows like "Total" / "Grand Total"
    if (titleVal && TOTAL_LABELS.has(normKey(titleVal))) {
      plan.push({ rowIndex: headerRowIndex + 2 + i, status: 'skip', reason: 'Summary / Total row', title: String(titleVal), patch, selected: false });
      continue;
    }

    if (!titleVal || !String(titleVal).trim()) {
      plan.push({
        rowIndex: headerRowIndex + 2 + i,
        status: 'skip',
        reason: `Missing ${fieldByKey[module.titleKey]?.label || 'title'}`,
        title: values.find((v) => String(v || '').trim()) || `Row ${headerRowIndex + 2 + i}`,
        patch,
        selected: false,
      });
      continue;
    }

    const existing = matchExistingItem(module, patch, existingItems);
    if (existing) {
      const diffs = [];
      for (const [k, val] of Object.entries(patch)) {
        const cur = existing[k];
        if (JSON.stringify(cur ?? '') !== JSON.stringify(val ?? '')) {
          diffs.push({ key: k, label: fieldByKey[k]?.label || k, field: fieldByKey[k], from: cur, to: val });
        }
      }
      if (diffs.length === 0) {
        plan.push({ rowIndex: headerRowIndex + 2 + i, status: 'same', title: String(titleVal), existing, patch, diffs: [], selected: false });
      } else {
        plan.push({ rowIndex: headerRowIndex + 2 + i, status: 'update', title: String(titleVal), existing, patch, diffs, selected: true });
      }
    } else {
      // Check other required fields for brand-new items (e.g., institution for banking/credit/equities)
      const missingReq = module.fields
        .filter((f) => f.required && f.key !== module.titleKey && (!f.when || f.when(patch)))
        .filter((f) => patch[f.key] === undefined || patch[f.key] === '' || patch[f.key] === null);
      if (missingReq.length > 0) {
        // Fill sensible default for non-blocking optional-in-CSV required fields like sumAssured/institution?
        // Only warn/skip if truly missing so data stays valid.
        plan.push({
          rowIndex: headerRowIndex + 2 + i,
          status: 'skip',
          reason: `Missing ${missingReq.map((f) => f.label).join(', ')}`,
          title: String(titleVal),
          patch,
          selected: false,
        });
      } else {
        plan.push({ rowIndex: headerRowIndex + 2 + i, status: 'new', title: String(titleVal), patch, diffs: [], selected: true });
      }
    }
  }
  return plan;
}

/**
 * Apply selected rows from a preview plan non-destructively.
 * - Existing entries matched by 'update' keep their id, createdAt, position, secrets, PINs, attachments & untouched notes.
 * - Unmatched existing entries are never touched or deleted.
 */
export function applyImportPlan(existingItems, planRows, now = Date.now()) {
  const next = existingItems.map((it) => ({ ...it }));
  const added = [];

  for (const r of planRows) {
    if (!r.selected) continue;
    if (r.status === 'update' && r.existing) {
      const idx = next.findIndex((it) => it.id === r.existing.id);
      if (idx >= 0) {
        next[idx] = { ...next[idx], ...r.patch, id: next[idx].id, createdAt: next[idx].createdAt, updatedAt: now };
      }
    } else if (r.status === 'new') {
      added.push({ ...r.patch, id: newId(), createdAt: now, updatedAt: now });
    }
  }
  return [...added, ...next];
}

/** Sample values used for downloadable category CSV templates (zero secrets included). */
const TEMPLATE_SAMPLES = {
  mutual: {
    headers: ['Scheme Name', 'AMC / Fund House', 'Folio Reference', 'Category', 'Units', 'Average Cost', 'Current NAV', 'Current Value', 'Nominee', 'Additional Notes'],
    sample: ['Parag Parikh Flexi Cap – Direct Growth', 'PPFAS Mutual Fund', '1234567/89', 'Equity', '250.500', '58.40', '78.25', '19601.63', 'Spouse', 'SIP on 5th of every month'],
  },
  equities: {
    headers: ['Portfolio / Equity Name', 'Broker Profile', 'Depository', 'Tracking Mode', 'Asset Volume (Quantity)', 'Average Buying Price', 'Total Invested Value', 'Current Valuation', 'Additional Notes'],
    sample: ['Zerodha Demat Portfolio', 'Zerodha', 'CDSL', 'Complete Demat Portfolio', '', '', '350000', '425000', 'Long-term core equity portfolio'],
  },
  banking: {
    headers: ['Account Nickname', 'Financial Institution', 'Account Number', 'IFSC / Routing Code', 'Balance', 'Customer Support Line', 'Card Network / Variant', 'Additional Notes'],
    sample: ['Primary Salary', 'HDFC Bank', '50100234567891', 'HDFC0000123', '145000', '1800-1600', 'Visa Platinum', 'Add login password & PIN securely inside the app'],
  },
  credit: {
    headers: ['Card Name', 'Issuing Entity', 'Expiry', 'Credit Limit', 'Outstanding Balance', 'Payment Due Date', 'Additional Notes'],
    sample: ['Amazon Pay ICICI', 'ICICI Bank', '08/29', '250000', '14200', '2026-12-25', 'Auto-debit enabled · add card number & CVV inside app'],
  },
  retirement: {
    headers: ['Portfolio Name', 'Issuing Body / Employer', 'Nominee', 'Current Balance', 'Employer Contribution', 'Lock-in / Maturity Date', 'Additional Notes'],
    sample: ['EPF', "EPFO (Employees' Provident Fund)", 'Spouse', '480000', '12% of basic', '2045-03-31', 'Linked UAN stored inside app'],
  },
  assets: {
    headers: ['Asset Branch', 'Asset Name', 'Category', 'Registration / Receipt ID', 'Acquisition Date', 'Maturity Date', 'Maturity Value', 'Current Valuation', 'Storage Location', 'Additional Notes'],
    sample: ['Liquid Asset (Cash / Money)', 'HDFC FD #1', 'Fixed Deposits', 'FD-998877', '2025-04-01', '2027-04-01', '575000', '530000', 'HDFC NetBanking', 'Auto-renewal off'],
  },
  liabilities: {
    headers: ['Debt Account Title', 'Financing Institution', 'Reference ID', 'Principal Borrowed', 'Unpaid Balance', 'APR %', 'EMI', 'Payment Deadline', 'Additional Notes'],
    sample: ['Home Loan – SBI', 'State Bank of India', 'HL-445566', '4500000', '3850000', '8.5', '39500', '2026-12-10', 'Floating rate'],
  },
  insurance: {
    headers: ['Policy Name', 'Insurance Provider', 'Policy Type', 'Sum Assured', 'Premium', 'Premium Due Date', 'Cash Surrender Value', 'Nominee', 'Claims Contact Line', 'Additional Notes'],
    sample: ['Term Life Cover 1Cr', 'HDFC Life', 'Term Life', '10000000', '14500', '2027-01-15', '0', 'Spouse', '1800-266-9777', 'Annual auto-pay'],
  },
  commodities: {
    headers: ['Resource Description', 'Metal', 'Purity', 'Mass Weight', 'Weight Unit', 'Cost Basis', 'Estimated Value', 'Storage Location', 'Additional Notes'],
    sample: ['10 g Gold Coin', 'Gold', '24K', '10', 'Grams', '68000', '78500', 'Bank Locker #12', 'Hallmarked BIS 999'],
  },
};

export function buildTemplateCsv(module) {
  const preset = TEMPLATE_SAMPLES[module.id];
  if (preset) return buildCsv([preset.headers, preset.sample]);
  const fields = getImportableFields(module).filter((f) => !f.importHelper);
  return buildCsv([fields.map((f) => f.label)]);
}
