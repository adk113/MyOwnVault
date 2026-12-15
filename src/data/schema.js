import { defaultRatesForBase } from '../lib/format.js';

/**
 * Declarative schema that drives forms, cards, analytics and guides for all modules.
 *
 * Field types
 *   text | tel | textarea | number | money | select | date | month
 *   secret (password)  userid  pin  totp  -> rendered as tap-to-copy secure pill badges
 *   institution (smart auto-fill)  url (smart portal link)  file (encrypted blob)  computed
 * Flags: required, copy (copy badge for plain text), sensitive (masked by privacy toggle), full (full row)
 */

export const DEFAULT_HOLDERS = [
  { id: 'self', name: 'Self', pan: '', hue: 188 },
  { id: 'spouse', name: 'Wife / Spouse', pan: '', hue: 315 },
  { id: 'joint', name: 'Joint', pan: '', hue: 152 },
];

export const HOLDER_HUES = [188, 315, 152, 38, 268, 215];

const normHolderStr = (s) => String(s || '').trim().toLowerCase();

/** Resolve an item's effective holder (name, PAN, color) from saved family profiles without mutating legacy data. */
export function resolveHolder(item, holders = DEFAULT_HOLDERS) {
  const list = Array.isArray(holders) && holders.length > 0 ? holders : DEFAULT_HOLDERS;
  const primary = list[0];
  if (!item) return { ...primary, inferred: true };

  if (item.holderId) {
    const byId = list.find((h) => h.id === item.holderId);
    if (byId) {
      return {
        id: byId.id,
        name: item.holderName || byId.name,
        pan: item.holderPan || byId.pan || '',
        hue: byId.hue ?? 188,
        inferred: false,
      };
    }
  }

  // Match custom name or PAN against saved family profiles if available
  if (item.holderPan) {
    const panQ = normHolderStr(item.holderPan);
    const byPan = list.find((h) => h.pan && normHolderStr(h.pan) === panQ);
    if (byPan) return { id: byPan.id, name: item.holderName || byPan.name, pan: item.holderPan || byPan.pan, hue: byPan.hue ?? 188, inferred: false };
  }
  if (item.holderName) {
    const nameQ = normHolderStr(item.holderName);
    const byName = list.find((h) => normHolderStr(h.name) === nameQ);
    if (byName) return { id: byName.id, name: byName.name, pan: item.holderPan || byName.pan || '', hue: byName.hue ?? 188, inferred: false };
    return { id: 'custom', name: item.holderName, pan: item.holderPan || '', hue: 220, inferred: false };
  }
  if (item.holderPan) {
    return { id: 'custom', name: 'Custom Holder', pan: item.holderPan, hue: 220, inferred: false };
  }

  return { id: primary.id, name: primary.name, pan: primary.pan || '', hue: primary.hue ?? 188, inferred: true };
}

const holderGroup = () => [
  { key: 'holderId', label: 'Holding Person', type: 'holder', group: 'holder', full: true },
  { key: 'holderName', label: 'Custom Holder Name', type: 'text', group: 'holder', when: (d) => d.holderId === 'custom' || (!d.holderId && !!d.holderName), hint: 'Optional one-off name if not in Family Holders' },
  { key: 'holderPan', label: 'PAN / Tax ID Override', type: 'idnum', group: 'holder', when: (d) => d.holderId === 'custom' || (!d.holderId && !!d.holderPan), hint: 'Optional override – profile PAN is used automatically when a family member is picked' },
];

const currencyField = () => ({
  key: 'currency',
  label: 'Currency',
  type: 'currency',
  hint: 'Optional – defaults to your Base Display Currency in Settings.',
});

const portalGroup = (urlLabel, nickHint = 'e.g. "Salary account login"') => [
  { key: 'portalNickname', label: 'Portal Nickname', type: 'text', hint: nickHint, group: 'portal' },
  {
    key: 'portalUrl',
    label: urlLabel,
    type: 'url',
    hint: 'Auto-filled from the offline institution dictionary – always double-check the address before logging in.',
    group: 'portal',
  },
];

const noteGroup = () => [
  {
    key: 'notes',
    label: 'Additional Notes',
    type: 'textarea',
    group: 'notes',
    full: true,
    placeholder: 'Add any extra notes, reminders, or comments…',
    hint: 'Optional free-form notes – stored encrypted inside your local vault.',
  },
];

export const FIXED_ASSET_CATEGORIES = ['Real Estate', 'Land / Plot', 'Motor Vehicles', 'Other Fixed Asset'];
export const LIQUID_ASSET_CATEGORIES = [
  'Cash in Hand',
  'Fixed Deposits',
  'Recurring Deposits',
  'Government Bonds',
  'Money Lent / Receivable',
  'Foreign Currency',
  'Other Liquid Asset',
];

export function assetGroupOf(item) {
  if (item?.assetGroup === 'fixed' || item?.assetGroup === 'liquid') return item.assetGroup;
  if (item?.category && LIQUID_ASSET_CATEGORIES.includes(item.category)) return 'liquid';
  return 'fixed';
}

export const CREDENTIAL_GROUPS = new Set(['email', 'govt', 'apps', 'pins']);
export function credentialGroupOf(item) {
  if (item?.credGroup && CREDENTIAL_GROUPS.has(item.credGroup)) return item.credGroup;
  return 'apps';
}

export function equityTrackingMode(item) {
  if (item?.trackingMode === 'portfolio' || item?.trackingMode === 'holding') return item.trackingMode;
  if (item && ((item.quantity != null && item.quantity !== '') || (item.avgCost != null && item.avgCost !== ''))) return 'holding';
  return 'portfolio';
}

export function equityInvestedValue(item) {
  if (!item) return null;
  if (equityTrackingMode(item) === 'holding') {
    const qty = Number(item.quantity);
    const avg = Number(item.avgCost);
    if (qty > 0 && avg > 0) return Math.round(qty * avg * 100) / 100;
  }
  if (item.investedValue !== undefined && item.investedValue !== '' && item.investedValue !== null) {
    const inv = Number(item.investedValue);
    if (Number.isFinite(inv) && inv > 0) return inv;
  }
  return null;
}

export function mutualInvestedValue(item) {
  if (!item) return null;
  const units = Number(item.units);
  const avg = Number(item.avgCost);
  if (units > 0 && avg > 0) return Math.round(units * avg * 100) / 100;
  return null;
}

export function itemInvestedValue(moduleId, item) {
  if (moduleId === 'equities') return equityInvestedValue(item);
  if (moduleId === 'mutual') return mutualInvestedValue(item);
  return null;
}

export const MODULES = [
  {
    id: 'banking',
    label: 'Banking Hub',
    short: 'Banking',
    singular: 'Bank Account',
    icon: 'Landmark',
    hue: 188,
    titleKey: 'nickname',
    subtitleKey: 'institution',
    headline: { key: 'balance', label: 'Balance' },
    assetClass: 'Cash',
    valueKey: 'balance',
    badges: ['userId', 'password', 'txnPassword', 'debitCardNumber', 'debitCardCvv', 'atmPin'],
    assist: ['userId', 'password', 'txnPassword', 'debitCardNumber', 'debitCardCvv', 'atmPin', 'totpSecret'],
    guide: {
      intro:
        'Add every savings, current or salary account. Only the nickname and institution are required – fill in credentials or optional debit card details if you want one-tap copy while logging in or paying.',
      terms: [
        { t: 'Routing / IFSC / SWIFT', d: 'Identifies your bank branch. IFSC (India, 11 chars e.g. HDFC0001234) is printed on your cheque book; US banks use a 9-digit ABA routing number; SWIFT/BIC (8–11 chars) is for international transfers.' },
        { t: 'Transaction password', d: 'A second password some banks ask for before moving money (separate from your login password).' },
        { t: 'Debit card details', d: 'Optional. Store your linked debit card number, expiry (MM/YY), CVV and 4–6 digit ATM PIN – all encrypted locally and masked until revealed.' },
        { t: 'TOTP secret', d: 'Optional. The base32 key (or otpauth:// link) shown when you set up an authenticator app. The vault then generates live 6-digit codes.' },
      ],
    },
    fields: [
      ...holderGroup(),
      { key: 'nickname', label: 'Account Nickname', type: 'text', required: true, hint: 'e.g. "Primary Salary"' },
      { key: 'institution', label: 'Financial Institution', type: 'institution', kind: 'b', required: true },
      { key: 'accountNumber', label: 'Account Number', type: 'text', copy: true, sensitive: true },
      { key: 'routing', label: 'Routing / IFSC / SWIFT Code', type: 'text', copy: true },
      { key: 'userId', label: 'User Identification', type: 'userid' },
      { key: 'password', label: 'Login Credential', type: 'secret' },
      { key: 'txnPassword', label: 'Transaction Password', type: 'secret' },
      { key: 'totpSecret', label: 'TOTP 2FA Secret (optional)', type: 'totp' },
      { key: 'debitCardNumber', label: 'Debit Card Number', type: 'cardnumber', group: 'debitCard' },
      { key: 'debitCardExpiry', label: 'Debit Card Expiry', type: 'month', group: 'debitCard', hint: 'MM/YY or pick from calendar' },
      { key: 'debitCardCvv', label: 'Debit Card CVV', type: 'pin', group: 'debitCard' },
      { key: 'atmPin', label: 'ATM / Debit Card PIN', type: 'pin', group: 'debitCard' },
      { key: 'debitCardVariant', label: 'Card Network / Variant', type: 'text', group: 'debitCard', hint: 'e.g. Visa Platinum, RuPay Select', suggestions: ['Visa', 'Mastercard', 'RuPay', 'Maestro'] },
      { key: 'balance', label: 'Localized Balance', type: 'money' },
      currencyField(),
      { key: 'support', label: 'Customer Support Line', type: 'tel', copy: true },
      ...portalGroup('Official Web Portal URL'),
      ...noteGroup(),
    ],
  },
  {
    id: 'credit',
    label: 'Credit Portfolios',
    short: 'Credit Cards',
    singular: 'Credit Card',
    icon: 'CreditCard',
    hue: 268,
    titleKey: 'nickname',
    subtitleKey: 'institution',
    headline: { key: 'outstanding', label: 'Outstanding', debt: true },
    isLiability: true,
    valueKey: 'outstanding',
    badges: ['cardNumber', 'cvv', 'netUserId', 'netPassword', 'txnPin'],
    assist: ['netUserId', 'netPassword', 'txnPin', 'cardNumber', 'cvv'],
    guide: {
      intro:
        'Track each card with its limit, current dues and payment date. Cards with a due date inside 7 days are flagged on the dashboard.',
      terms: [
        { t: 'CVV', d: 'The 3-digit (4 for Amex) code on the back of the card. Card networks forbid storing it in plain text – it stays encrypted here.' },
        { t: 'Payment Maturity Date', d: 'The date your bill must be paid by. If the date is in the past it is treated as recurring monthly.' },
        { t: 'Net Banking credentials', d: 'The login you use on the issuer’s website/app, not the card PIN.' },
        { t: 'Transaction PIN', d: 'The PIN used for ATM withdrawals or chip-and-PIN payments.' },
        { t: 'Expiry', d: 'Type MM/YY exactly as printed on the card, or pick from the calendar.' },
      ],
    },
    fields: [
      ...holderGroup(),
      { key: 'nickname', label: 'Card Name', type: 'text', required: true, hint: 'e.g. "Amazon Pay ICICI"' },
      { key: 'institution', label: 'Issuing Entity', type: 'institution', kind: 'c', required: true },
      { key: 'cardNumber', label: 'Complete Card Number', type: 'cardnumber' },
      { key: 'expiry', label: 'Expiry Horizon', type: 'month', hint: 'MM/YY or pick from calendar' },
      { key: 'cvv', label: 'Card Verification Value (CVV)', type: 'pin' },
      { key: 'netUserId', label: 'Net Banking User ID', type: 'userid' },
      { key: 'netPassword', label: 'Net Banking Password', type: 'secret' },
      { key: 'txnPin', label: 'Transaction PIN', type: 'pin' },
      { key: 'creditLimit', label: 'Maximum Credit Limit', type: 'money' },
      { key: 'outstanding', label: 'Real-time Outstanding Balance', type: 'money' },
      currencyField(),
      { key: 'dueDate', label: 'Payment Maturity Date', type: 'date' },
      ...portalGroup('Official Card Portal URL'),
      ...noteGroup(),
    ],
  },
  {
    id: 'mutual',
    label: 'Mutual Funds',
    short: 'Mutual Funds',
    singular: 'Mutual Fund',
    icon: 'PieChart',
    hue: 152,
    titleKey: 'title',
    subtitleKey: 'institution',
    headline: { key: 'valuation', label: 'Net Asset Valuation' },
    assetClass: 'Mutual Funds',
    valueKey: 'valuation',
    badges: ['folio', 'userId', 'password', 'totpSecret'],
    assist: ['userId', 'password', 'totpSecret', 'folio'],
    guide: {
      intro:
        'One entry per scheme/folio. Net Asset Valuation is calculated for you from Units × NAV – just refresh the NAV whenever you review.',
      terms: [
        { t: 'Folio number', d: 'Your account number with the fund house (AMC). Find it on the CAS statement, SMS/e-mail confirmation or the AMC portal under “Portfolio”.' },
        { t: 'Units held', d: 'Fractional units you own – usually 3 decimals (e.g. 128.456).' },
        { t: 'Average cost of entry', d: 'Average price you paid per unit (total invested ÷ units).' },
        { t: 'NAV', d: 'Net Asset Value – the per-unit price published by the AMC at the end of each business day.' },
        { t: 'Statement attachment', d: 'Attach a PDF/image (max 3 MB). It is encrypted inside the vault together with everything else.' },
      ],
    },
    compute: (d) => ({ ...d, valuation: Math.round((Number(d.units) || 0) * (Number(d.nav) || 0) * 100) / 100 }),
    fields: [
      ...holderGroup(),
      { key: 'title', label: 'Instrument Title', type: 'text', required: true, hint: 'e.g. "Parag Parikh Flexi Cap – Direct Growth"' },
      { key: 'institution', label: 'AMC / Fund House', type: 'institution', kind: 'm' },
      { key: 'portfolioGroup', label: 'Account / Folder Name (optional)', type: 'text', hint: 'Group funds into a folder (e.g. "Zerodha Coin", "Groww SIPs"). Defaults to AMC / Fund House.' },
      { key: 'folio', label: 'Folio Reference', type: 'text', copy: true, sensitive: true },
      { key: 'category', label: 'Asset Categorization', type: 'select', options: ['Equity', 'Debt', 'Hybrid'] },
      { key: 'units', label: 'Fractional Units Held', type: 'number', step: '0.001' },
      { key: 'avgCost', label: 'Average Cost of Entry (per unit)', type: 'money' },
      { key: 'nav', label: 'Live Net Asset Value (NAV)', type: 'money' },
      { key: 'valuation', label: 'Net Asset Valuation', type: 'computed', hint: 'Auto = Units × NAV' },
      currencyField(),
      { key: 'userId', label: 'AMC / Fund Portal User ID', type: 'userid' },
      { key: 'password', label: 'AMC / Fund Portal Password', type: 'secret' },
      { key: 'totpSecret', label: 'TOTP 2FA Secret (optional)', type: 'totp' },
      { key: 'nominee', label: 'Registered Beneficiary / Nominee', type: 'text', sensitive: true },
      { key: 'statement', label: 'Statement Attachment (Encrypted Blob)', type: 'file', full: true },
      { key: 'portalNickname', label: 'Portal Nickname', type: 'text', group: 'portal' },
      { key: 'portalUrl', label: 'AMC Portal Link', type: 'url', group: 'portal', hint: 'Auto-filled from the offline institution dictionary.' },
      ...noteGroup(),
    ],
  },
  {
    id: 'equities',
    label: 'Direct Equities',
    short: 'Equities',
    singular: 'Equity Holding',
    icon: 'TrendingUp',
    hue: 32,
    titleKey: 'ticker',
    subtitleKey: 'institution',
    headline: { key: 'valuation', label: 'Valuation' },
    assetClass: 'Stocks',
    valueKey: 'valuation',
    badges: ['userId', 'password', 'totpSecret'],
    assist: ['userId', 'password', 'totpSecret'],
    guide: {
      intro:
        'Log each holding individually OR track an entire broker/demat portfolio in one tile using Total Invested Value. Paste your authenticator secret to get an offline 2FA code generator.',
      terms: [
        { t: 'Cost tracking mode', d: 'Choose "Complete Demat Portfolio" to enter your total invested value directly, or "Single Stock / Holding" to enter volume × average buying price.' },
        { t: 'Depository Participant', d: 'The depository holding your shares in electronic form: NSDL or CDSL (India), DTCC (US). It appears on your demat statement.' },
        { t: 'Trading account identity', d: 'Your client ID / UCC / account number with the broker.' },
        { t: 'TOTP secret', d: 'The base32 text (or otpauth:// link) displayed under the QR code when enabling 2FA at your broker. Never share it.' },
        { t: 'Current valuation', d: 'Current total market value of this holding or demat portfolio. When invested value is also entered, unrealized gain/loss is calculated automatically.' },
      ],
    },
    compute: (d) => {
      const qty = Number(d.quantity) || 0;
      const avg = Number(d.avgCost) || 0;
      const computedInvested = qty > 0 && avg > 0 ? Math.round(qty * avg * 100) / 100 : '';
      return { ...d, computedInvested };
    },
    fields: [
      ...holderGroup(),
      { key: 'ticker', label: 'Portfolio / Equity Name', type: 'text', required: true, hint: 'e.g. "Zerodha Demat Portfolio" or "RELIANCE, AAPL"' },
      { key: 'depository', label: 'Depository Participant', type: 'select', options: ['NSDL', 'CDSL', 'DTCC', 'Other'] },
      { key: 'institution', label: 'Broker Profile', type: 'institution', kind: 'k', required: true },
      { key: 'portfolioGroup', label: 'Demat Account / Folder Name (optional)', type: 'text', hint: 'Group stocks into a folder (e.g. "Zerodha – Core", "ICICI Direct"). Defaults to Broker name.' },
      {
        key: 'trackingMode',
        label: 'Cost Tracking Mode',
        type: 'segmented',
        full: true,
        options: [
          { value: 'portfolio', label: 'Complete Demat Portfolio' },
          { value: 'holding', label: 'Single Stock / Holding' },
        ],
        defaultValue: (d) => equityTrackingMode(d),
        hint: 'Switch between entering Total Invested Value directly or Volume × Buying Price.',
      },
      { key: 'userId', label: 'Trading Account Identity', type: 'userid' },
      { key: 'password', label: 'Authentication Password', type: 'secret' },
      { key: 'totpSecret', label: 'Integrated TOTP Secret', type: 'totp' },
      { key: 'quantity', label: 'Asset Volume (Quantity)', type: 'number', step: 'any', when: (d) => equityTrackingMode(d) === 'holding' },
      { key: 'avgCost', label: 'Average Buying Price (per unit)', type: 'money', when: (d) => equityTrackingMode(d) === 'holding' },
      { key: 'computedInvested', label: 'Total Invested Value', type: 'computed', virtual: true, when: (d) => equityTrackingMode(d) === 'holding', hint: 'Auto = Volume × Buying Price' },
      { key: 'investedValue', label: 'Total Invested Value', type: 'money', when: (d) => equityTrackingMode(d) === 'portfolio', hint: 'Total capital invested across this demat portfolio' },
      { key: 'valuation', label: 'Current Valuation (total)', type: 'money' },
      currencyField(),
      ...portalGroup('Broker Smart Link').map((f) => (f.key === 'portalUrl' ? { ...f, label: 'Broker Smart Link' } : f)),
      ...noteGroup(),
    ],
  },
  {
    id: 'retirement',
    label: 'Retirement, Pension & PF',
    short: 'Retirement',
    singular: 'Retirement Portfolio',
    icon: 'Hourglass',
    hue: 222,
    titleKey: 'name',
    subtitleKey: 'institution',
    headline: { key: 'balance', label: 'Contributed Balance' },
    assetClass: 'Retirement',
    valueKey: 'balance',
    badges: ['accountRef', 'userId', 'password'],
    assist: ['userId', 'password', 'accountRef', 'totpSecret'],
    guide: {
      intro:
        'Cover EPF, PPF, NPS, 401(k), IRA, superannuation and similar. Maturity/lock-in dates inside 7 days are surfaced on the dashboard.',
      terms: [
        { t: 'UAN', d: 'Universal Account Number – the 12-digit EPFO ID that stays with you across employers (on your payslip).' },
        { t: 'PRAN', d: 'Permanent Retirement Account Number for NPS (12 digits).' },
        { t: 'SSN / reference', d: 'For US plans, store only a reference you recognise (e.g. last 4 digits) if you prefer not to keep the full number.' },
        { t: 'Employer contribution', d: 'Describe the match, e.g. “12% of basic” or “50% up to 6%”.' },
        { t: 'Lock-in / maturity date', d: 'The date funds become fully withdrawable (e.g. PPF 15-year maturity).' },
      ],
    },
    fields: [
      ...holderGroup(),
      { key: 'name', label: 'Portfolio Name', type: 'text', required: true, hint: 'EPF, PPF, NPS, 401k, IRA, Superannuation…', suggestions: ['EPF', 'PPF', 'NPS', '401(k)', 'IRA', 'Superannuation'] },
      { key: 'institution', label: 'Issuing Government Body / Employer', type: 'institution', kind: 'r', required: true },
      { key: 'accountRef', label: 'PAN / UAN / SSN Reference', type: 'idnum' },
      { key: 'userId', label: 'Member / Login User ID', type: 'userid' },
      { key: 'password', label: 'Account Password', type: 'secret' },
      { key: 'totpSecret', label: 'TOTP 2FA Secret (optional)', type: 'totp' },
      { key: 'nominee', label: 'Registered Nominee', type: 'text', sensitive: true },
      { key: 'balance', label: 'Current Contributed Balance', type: 'money' },
      currencyField(),
      { key: 'employerContribution', label: 'Employer Contribution Details', type: 'text', hint: 'if applicable' },
      { key: 'lockIn', label: 'Lock-in Period / Maturity Date', type: 'date' },
      ...portalGroup('Government / Corporate Portal Link'),
      ...noteGroup(),
    ],
  },
  {
    id: 'assets',
    label: 'Assets (Fixed & Liquid)',
    short: 'Assets',
    singular: 'Asset',
    icon: 'Building2',
    hue: 12,
    titleKey: 'name',
    subtitleKey: 'category',
    headline: { key: 'currentValue', label: 'Current Value' },
    assetClass: 'Fixed Assets',
    valueKey: 'currentValue',
    badges: ['registrationId'],
    assist: ['registrationId'],
    branches: [
      { id: 'fixed', label: 'Fixed Assets', short: 'Fixed', hue: 12 },
      { id: 'liquid', label: 'Liquid Assets', short: 'Liquid (Cash / Money)', hue: 188 },
    ],
    branchOf: assetGroupOf,
    guide: {
      intro:
        'Organize your wealth into two branches: Fixed Assets (real estate, land, vehicles) and Liquid Assets (cash in hand, FDs, bonds, receivables). Maturity dates within 7 days appear in Insights & Alerts.',
      terms: [
        { t: 'Fixed Assets', d: 'Physical or illiquid holdings such as real estate, plots/land, and motor vehicles.' },
        { t: 'Liquid Assets (Cash / Money)', d: 'Cash in hand, emergency funds, fixed/recurring deposits, government bonds, foreign currency, or money lent/receivable.' },
        { t: 'Registration / Receipt / Reference ID', d: 'Property registration or survey number, vehicle RC number, FD receipt number, bond ISIN, or loan reference.' },
        { t: 'Maturity / Expected Value', d: 'Optional. Total amount you will receive when a deposit, bond, or receivable matures.' },
        { t: 'Physical / Storage Location', d: 'Where the original documents, cash, or asset are kept – locker, home safe, bank branch, borrower name, etc.' },
      ],
    },
    fields: [
      ...holderGroup(),
      {
        key: 'assetGroup',
        label: 'Asset Branch',
        type: 'segmented',
        full: true,
        options: [
          { value: 'fixed', label: 'Fixed Asset' },
          { value: 'liquid', label: 'Liquid Asset (Cash / Money)' },
        ],
        defaultValue: (d) => assetGroupOf(d),
        hint: 'Fixed Assets cover real estate & vehicles; Liquid Assets cover cash, FDs, bonds & receivables.',
      },
      { key: 'name', label: 'Asset Name', type: 'text', required: true, hint: 'e.g. "2BHK – Pune", "Emergency Cash", or "HDFC FD #2"' },
      {
        key: 'category',
        label: 'Category',
        type: 'select',
        options: (d) => (assetGroupOf(d) === 'liquid' ? LIQUID_ASSET_CATEGORIES : FIXED_ASSET_CATEGORIES),
      },
      { key: 'registrationId', label: 'Registration / Receipt / Reference ID', type: 'text', copy: true, sensitive: true },
      { key: 'acquisitionDate', label: 'Acquisition / Start Date', type: 'date' },
      { key: 'maturityDate', label: 'Maturity / Due Date (optional)', type: 'date' },
      { key: 'maturityValue', label: 'Maturity / Expected Value (optional)', type: 'money' },
      { key: 'currentValue', label: 'Current Valuation / Amount', type: 'money' },
      currencyField(),
      { key: 'location', label: 'Physical / Storage Location', type: 'text', sensitive: true, full: true, hint: 'Locker, home safe, bank branch, borrower name, etc.' },
      ...noteGroup(),
    ],
  },
  {
    id: 'liabilities',
    label: 'Liabilities & Debt',
    short: 'Liabilities',
    singular: 'Debt Account',
    icon: 'Receipt',
    hue: 350,
    titleKey: 'title',
    subtitleKey: 'institution',
    headline: { key: 'balance', label: 'Unpaid Principal', debt: true },
    isLiability: true,
    valueKey: 'balance',
    badges: ['reference'],
    assist: ['reference'],
    guide: {
      intro:
        'Home, auto, education and personal loans. Liabilities above your APR threshold (Settings) are highlighted so you know what to repay first.',
      terms: [
        { t: 'APR', d: 'Annualized Percentage Rate – the yearly interest cost of the loan, including fees. Enter as a number, e.g. 11.5.' },
        { t: 'EMI', d: 'Equated Monthly Installment – the fixed amount debited every month.' },
        { t: 'Unpaid principal', d: 'What you still owe, excluding future interest.' },
        { t: 'Payment deadline', d: 'Monthly due date. Past dates roll forward monthly for alerts.' },
      ],
    },
    fields: [
      ...holderGroup(),
      { key: 'title', label: 'Debt Account Title', type: 'text', required: true, hint: 'e.g. "Home Loan – SBI"' },
      { key: 'institution', label: 'Financing Institution', type: 'institution', kind: 'l', required: true },
      { key: 'reference', label: 'Reference Identification', type: 'text', copy: true, sensitive: true },
      { key: 'principal', label: 'Aggregate Principal Borrowed', type: 'money' },
      { key: 'balance', label: 'Unpaid Principal Balance', type: 'money' },
      { key: 'apr', label: 'Annualized Percentage Rate (APR %)', type: 'number', step: '0.01', suffix: '%' },
      { key: 'emi', label: 'Fixed Monthly Installment (EMI)', type: 'money' },
      currencyField(),
      { key: 'paymentDeadline', label: 'Monthly Payment Deadline', type: 'date' },
      ...portalGroup('Lender Payment Portal Link'),
      ...noteGroup(),
    ],
  },
  {
    id: 'insurance',
    label: 'Insurance & Risk Portfolios',
    short: 'Insurance',
    singular: 'Insurance Policy',
    icon: 'Shield',
    hue: 165,
    titleKey: 'policyName',
    subtitleKey: 'provider',
    headline: { key: 'sumAssured', label: 'Sum Assured' },
    assetClass: 'Insurance & Protection',
    valueKey: 'cashSurrenderValue',
    badges: ['policyNumber', 'support'],
    assist: ['policyNumber', 'support'],
    guide: {
      intro:
        'Track all term, health, motor, and investment policies. Premium due dates within 7 days are flagged in Insights & Alerts.',
      terms: [
        { t: 'Sum Assured / Coverage', d: 'The maximum coverage benefit payable upon a claim or insured event.' },
        { t: 'Cash Surrender Value', d: 'Current payout value if surrendering a ULIP or Endowment plan. Defaults to 0 for pure protection plans (Term / Health / Motor).' },
        { t: 'Policy Number', d: 'Unique identifier issued by your insurer; needed for claims and premium payments.' },
        { t: 'Claims Contact Line', d: 'Dedicated 24/7 cashless or claim assistance contact number.' },
      ],
    },
    fields: [
      ...holderGroup(),
      { key: 'policyName', label: 'Policy Name', type: 'text', required: true, hint: 'e.g. "Term Cover 1Cr" or "Family Floater Health"' },
      { key: 'provider', label: 'Insurance Provider', type: 'institution', kind: 'i', required: true, hint: 'e.g. LIC, Max Life, Geico, Allianz' },
      { key: 'policyNumber', label: 'Policy Number', type: 'cardnumber', copy: true, sensitive: true },
      { key: 'policyType', label: 'Policy Type', type: 'select', options: ['Term Life', 'Health', 'Motor', 'Endowment / ULIP', 'Home / Property', 'Travel'] },
      { key: 'sumAssured', label: 'Total Sum Assured / Coverage Amount', type: 'money', required: true },
      { key: 'premium', label: 'Premium Installment Value', type: 'money' },
      { key: 'premiumDue', label: 'Premium Due Date', type: 'date' },
      { key: 'cashSurrenderValue', label: 'Current Cash Surrender Value', type: 'money', hint: 'ULIPs/Endowments only; 0 for Term/Health' },
      currencyField(),
      { key: 'nominee', label: 'Primary Registered Beneficiary / Nominee', type: 'text', sensitive: true },
      { key: 'support', label: 'Secure Support / Claims Contact Line', type: 'tel', copy: true },
      { key: 'statement', label: 'Digital Policy Attachment (Encrypted Blob)', type: 'file', full: true },
      ...portalGroup('Claims Portal Smart Link'),
      ...noteGroup(),
    ],
  },
  {
    id: 'commodities',
    label: 'Precious Commodities',
    short: 'Commodities',
    singular: 'Commodity',
    icon: 'Gem',
    hue: 48,
    titleKey: 'description',
    subtitleKey: 'metal',
    headline: { key: 'estValue', label: 'Realizable Value' },
    assetClass: 'Precious Metals',
    valueKey: 'estValue',
    badges: [],
    assist: [],
    guide: {
      intro: 'Gold, silver and platinum – coins, bars, jewellery or sovereign gold bonds held physically.',
      terms: [
        { t: 'Purity', d: 'Gold: 24K = 99.9% (“999”), 22K = 91.6% (“916”). Silver is often 925 (sterling) or 999 (fine).' },
        { t: 'Mass weight', d: 'Net weight of the metal. 1 troy ounce ≈ 31.1035 grams.' },
        { t: 'Capital investment basis', d: 'Total amount you paid including making charges and taxes.' },
        { t: 'Estimated realizable value', d: 'What you could sell it for today (spot price × weight × purity, less dealer margin).' },
      ],
    },
    fields: [
      ...holderGroup(),
      { key: 'description', label: 'Resource Description', type: 'text', required: true, hint: 'e.g. "10 g gold coin"' },
      { key: 'metal', label: 'Metal Specification', type: 'select', options: ['Gold', 'Silver', 'Platinum'] },
      { key: 'purity', label: 'Material Purity Designation', type: 'text', hint: 'e.g. 24K / 999' },
      { key: 'weight', label: 'Mass Weight', type: 'number', step: 'any' },
      { key: 'weightUnit', label: 'Weight Unit', type: 'select', options: ['Grams', 'Ounces'] },
      { key: 'costBasis', label: 'Capital Investment Basis', type: 'money' },
      { key: 'estValue', label: 'Estimated Realizable Value', type: 'money' },
      currencyField(),
      { key: 'location', label: 'Vault / Physical Coordinates', type: 'text', sensitive: true, full: true },
      ...noteGroup(),
    ],
  },
  {
    id: 'credentials',
    label: 'Logins & PINs',
    short: 'Logins & PINs',
    singular: 'Login / PIN',
    icon: 'KeyRound',
    hue: 292,
    section: 'vault',
    isNonFinancial: true,
    titleKey: 'title',
    subtitleKey: 'service',
    badges: ['userId', 'password', 'pin', 'totpSecret'],
    assist: ['userId', 'password', 'pin', 'totpSecret', 'recovery'],
    branches: [
      { id: 'email', label: 'Email & Cloud', short: 'Email & Cloud', hue: 205 },
      { id: 'govt', label: 'Govt & ID', short: 'Govt & ID', hue: 158 },
      { id: 'apps', label: 'Apps & Web', short: 'Apps & Web', hue: 292 },
      { id: 'pins', label: 'PINs & Codes', short: 'PINs & Codes', hue: 38 },
    ],
    branchOf: credentialGroupOf,
    guide: {
      intro:
        'Keep your everyday site IDs, emails (Gmail, Outlook, iCloud), government portals (DigiLocker, Aadhaar, Income Tax), app logins and PINs in one encrypted offline vault — completely separate from your financial portfolio.',
      terms: [
        { t: 'Login ID / Site ID', d: 'Your email address, username, mobile number, Aadhaar/portal ID, or account handle used to sign in.' },
        { t: 'PIN / Security Code', d: 'Optional. Ideal for DigiLocker 6-digit security PINs, device passcodes, app lock PINs, or locker codes.' },
        { t: 'TOTP 2FA Secret', d: 'Optional. Paste your authenticator base32 key (or otpauth:// link) to generate live offline 6-digit codes.' },
        { t: 'Separate from Portfolio', d: 'Entries saved here never affect your Net Worth, Assets, or Portfolio Diversification.' },
      ],
    },
    fields: [
      ...holderGroup(),
      {
        key: 'credGroup',
        label: 'Account Category',
        type: 'segmented',
        full: true,
        options: [
          { value: 'email', label: 'Email & Cloud' },
          { value: 'govt', label: 'Govt & ID' },
          { value: 'apps', label: 'Apps & Web' },
          { value: 'pins', label: 'PINs & Codes' },
        ],
        defaultValue: (d) => credentialGroupOf(d),
        hint: 'Group accounts for fast lookup – e.g. Gmail under Email & Cloud, DigiLocker under Govt & ID.',
      },
      { key: 'title', label: 'Account / Entry Title', type: 'text', required: true, hint: 'e.g. "Personal Gmail", "DigiLocker", "iPhone Passcode"' },
      { key: 'service', label: 'Site / App / Service', type: 'institution', kind: 'p', hint: 'Type Gmail, DigiLocker, Apple, Amazon… to auto-fill the official login link.' },
      { key: 'userId', label: 'Login ID / Email / Site ID', type: 'userid' },
      { key: 'password', label: 'Password', type: 'secret' },
      { key: 'pin', label: 'PIN / Security Code', type: 'pin' },
      { key: 'totpSecret', label: 'TOTP 2FA Secret (optional)', type: 'totp' },
      { key: 'recovery', label: 'Recovery Email / Phone / Backup ID', type: 'text', copy: true, sensitive: true, full: true },
      ...portalGroup('Official Login / Portal URL', 'e.g. "Gmail Inbox" or "DigiLocker Login"'),
      ...noteGroup(),
    ],
  },
];

export const MODULE_MAP = Object.fromEntries(MODULES.map((m) => [m.id, m]));

export const SECRET_TYPES = new Set(['secret', 'userid', 'pin', 'totp', 'cardnumber', 'idnum']);
export const isBadgeType = (f) => SECRET_TYPES.has(f.type);

export const ASSET_CLASSES = ['Cash', 'Liquid Assets', 'Stocks', 'Mutual Funds', 'Retirement', 'Precious Metals', 'Fixed Assets', 'Insurance & Protection'];

export const emptyVault = () => ({
  v: 1,
  items: Object.fromEntries(MODULES.map((m) => [m.id, []])),
  settings: {
    currency: 'INR',
    aprThreshold: 12,
    holders: DEFAULT_HOLDERS.map((h) => ({ ...h })),
    exchangeRates: defaultRatesForBase('INR'),
    folderProfiles: {},
  },
  updatedAt: Date.now(),
});

export const newId = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(9)), (b) => b.toString(16).padStart(2, '0')).join('');
