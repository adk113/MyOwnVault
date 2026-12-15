import { MODULES, SECRET_TYPES, resolveHolder } from '../data/schema.js';
import { computeNetWorth, filterVaultByHolder } from './analytics.js';
import { convertAmount, formatMoney, itemCurrencyOf } from './format.js';
import { prettyDate } from './dates.js';

/** Keys that must NEVER appear in an emergency family summary report. */
export const REDACTED_KEYS = new Set([
  'password',
  'txnPassword',
  'netPassword',
  'atmPin',
  'txnPin',
  'cvv',
  'debitCardCvv',
  'pin',
  'totpSecret',
  'userId',
  'netUserId',
  'cardNumber',
  'debitCardNumber',
  'statement',
]);

const MASKABLE_ID_KEYS = new Set(['accountNumber', 'folio', 'registrationId', 'reference', 'accountRef']);

const maskId = (val) => {
  const s = String(val || '').trim();
  if (s.length <= 4) return s;
  return `••••${s.slice(-4)}`;
};

const escHtml = (s) =>
  String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

/**
 * Build a structured, strictly redacted Family & Nominee Emergency Summary.
 * Strips all passwords, PINs, CVVs, card numbers, TOTP secrets, and Logins & PINs entries.
 */
export function buildEmergencyReport(vault, options = {}) {
  const {
    holderId = 'all',
    includeAmounts = true,
    maskAccountIds = true,
    includeNotes = true,
    generatedAt = Date.now(),
  } = options;

  const currency = vault?.settings?.currency || 'INR';
  const rates = vault?.settings?.exchangeRates;
  const holders = vault?.settings?.holders || [];
  const scopedVault = filterVaultByHolder(vault, holderId);
  const nw = computeNetWorth(scopedVault);
  const activeHolder = holderId === 'all' ? null : holders.find((h) => h.id === holderId) || null;

  const sections = [];
  for (const mod of MODULES) {
    if (mod.isNonFinancial) continue; // never include Personal Vault (Logins & PINs)
    const list = scopedVault.items?.[mod.id] || [];
    if (list.length === 0) continue;

    const rows = list.map((item) => {
      const holder = resolveHolder(item, holders);
      const idKey = ['policyNumber', 'accountNumber', 'folio', 'accountRef', 'registrationId', 'reference'].find((k) => item[k]);
      const rawId = idKey ? String(item[idKey]) : '';
      const displayId =
        idKey && maskAccountIds && MASKABLE_ID_KEYS.has(idKey) ? maskId(rawId) : rawId;

      const details = [];
      for (const f of mod.fields) {
        if (f.virtual || f.type === 'file' || f.group === 'holder') continue;
        if (REDACTED_KEYS.has(f.key)) continue;
        if (SECRET_TYPES.has(f.key) || (SECRET_TYPES.has(f.type) && f.key !== 'policyNumber' && f.key !== 'accountRef')) continue;
        if ([mod.titleKey, mod.subtitleKey, 'institution', 'portalNickname', 'portalUrl', 'notes', idKey].includes(f.key)) continue;
        if (!includeAmounts && (f.type === 'money' || f.type === 'computed')) continue;

        const val = item[f.key];
        if (val === undefined || val === '' || val === null) continue;
        let text;
        if (f.type === 'money' || f.type === 'computed') text = formatMoney(val, currency, { decimals: Number(val) % 1 ? 2 : 0 });
        else if (f.type === 'date') text = prettyDate(val);
        else if (f.type === 'segmented') {
          const opt = f.options?.find((o) => (typeof o === 'string' ? o : o.value) === val);
          text = opt ? (typeof opt === 'string' ? opt : opt.label) : String(val);
        } else text = f.suffix ? `${val}${f.suffix}` : String(val);

        details.push({ label: f.label.replace(/ \(.*\)/, ''), value: text });
      }

      const rowCur = itemCurrencyOf(item, currency);
      const rawHeadVal = mod.headline ? item[mod.headline.key] ?? 0 : 0;
      const headText =
        includeAmounts && mod.headline
          ? rowCur !== currency
            ? `${formatMoney(rawHeadVal, rowCur, { decimals: Number(rawHeadVal) % 1 ? 2 : 0 })} (≈ ${formatMoney(convertAmount(rawHeadVal, rowCur, currency, rates), currency)})`
            : formatMoney(rawHeadVal, currency, { decimals: Number(rawHeadVal) % 1 ? 2 : 0 })
          : '';

      return {
        id: item.id,
        title: item[mod.titleKey] || 'Untitled',
        subtitle: item[mod.subtitleKey] || item.institution || '',
        holderName: holder.name,
        holderPan: holder.pan || '',
        reference: displayId,
        nominee: item.nominee || '',
        support: item.support || '',
        location: item.location || '',
        portalUrl: item.portalUrl || '',
        headlineLabel: mod.headline?.label || '',
        headlineValue: headText,
        notes: includeNotes && item.notes ? item.notes : '',
        details,
      };
    });

    sections.push({
      id: mod.id,
      label: mod.label,
      count: rows.length,
      total: includeAmounts ? formatMoney(nw.modules[mod.id]?.total || 0, currency) : '',
      isLiability: !!mod.isLiability,
      rows,
    });
  }

  return {
    generatedAt,
    scopeLabel: activeHolder ? activeHolder.name : 'All Family Members',
    currency,
    includeAmounts,
    maskAccountIds,
    holders: activeHolder ? [activeHolder] : holders,
    summary: includeAmounts
      ? {
          netWorth: formatMoney(nw.net, currency),
          assets: formatMoney(nw.assets, currency),
          debt: formatMoney(nw.debt, currency),
          liquidWealth: formatMoney(nw.assetSplit.totalLiquidWealth, currency),
          longTermMoney: formatMoney(nw.assetSplit.totalLongTermMoney, currency),
          fixedAssets: formatMoney(nw.assetSplit.totalFixedAssets, currency),
        }
      : null,
    sections,
  };
}

/** Render a clean, self-contained, printable offline HTML document from a built report. */
export function renderEmergencyReportHtml(report) {
  const dt = new Date(report.generatedAt).toLocaleString(undefined, { dateStyle: 'long', timeStyle: 'short' });
  const holderRows = report.holders
    .map((h) => `<span class="chip"><b>${escHtml(h.name)}</b>${h.pan ? ` · PAN: <code>${escHtml(h.pan)}</code>` : ''}</span>`)
    .join('');

  const summaryHtml = report.summary
    ? `<section class="summary">
        <div><span>Net Worth</span><strong>${escHtml(report.summary.netWorth)}</strong></div>
        <div><span>Total Assets</span><strong>${escHtml(report.summary.assets)}</strong></div>
        <div><span>Liabilities</span><strong class="debt">${escHtml(report.summary.debt)}</strong></div>
        <div><span>Liquid Wealth</span><strong>${escHtml(report.summary.liquidWealth)}</strong></div>
        <div><span>Long-Term Money</span><strong>${escHtml(report.summary.longTermMoney)}</strong></div>
        <div><span>Fixed Assets</span><strong>${escHtml(report.summary.fixedAssets)}</strong></div>
      </section>`
    : '';

  const sectionsHtml = report.sections
    .map(
      (sec) => `
      <section class="mod">
        <div class="mod-head">
          <h2>${escHtml(sec.label)} <small>(${sec.count})</small></h2>
          ${sec.total ? `<strong class="${sec.isLiability ? 'debt' : ''}">${escHtml(sec.total)}</strong>` : ''}
        </div>
        <table>
          <thead>
            <tr>
              <th>Account / Asset</th>
              <th>Holder</th>
              <th>Reference / ID</th>
              <th>Key Contact, Nominee &amp; Details</th>
              ${report.includeAmounts ? '<th class="num">Value</th>' : ''}
            </tr>
          </thead>
          <tbody>
            ${sec.rows
              .map(
                (r) => `<tr>
                  <td>
                    <b>${escHtml(r.title)}</b>
                    ${r.subtitle ? `<div class="sub">${escHtml(r.subtitle)}</div>` : ''}
                    ${r.portalUrl ? `<div class="url">${escHtml(r.portalUrl)}</div>` : ''}
                  </td>
                  <td>${escHtml(r.holderName)}</td>
                  <td><code>${escHtml(r.reference || '—')}</code></td>
                  <td>
                    ${r.nominee ? `<div><b>Nominee:</b> ${escHtml(r.nominee)}</div>` : ''}
                    ${r.support ? `<div><b>Helpline:</b> ${escHtml(r.support)}</div>` : ''}
                    ${r.location ? `<div><b>Location:</b> ${escHtml(r.location)}</div>` : ''}
                    ${r.details.map((d) => `<span class="kv"><b>${escHtml(d.label)}:</b> ${escHtml(d.value)}</span>`).join(' · ')}
                    ${r.notes ? `<div class="notes"><b>Notes:</b> ${escHtml(r.notes)}</div>` : ''}
                  </td>
                  ${report.includeAmounts ? `<td class="num"><b>${escHtml(r.headlineValue)}</b></td>` : ''}
                </tr>`,
              )
              .join('')}
          </tbody>
        </table>
      </section>`,
    )
    .join('');

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>MyOwnVault · Family Emergency Summary (${escHtml(report.scopeLabel)})</title>
<style>
  body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; color: #0f172a; background: #fff; margin: 0; padding: 28px; line-height: 1.45; }
  header { border-bottom: 2px solid #0f172a; padding-bottom: 14px; margin-bottom: 18px; display: flex; justify-content: space-between; align-items: flex-end; flex-wrap: wrap; gap: 10px; }
  h1 { margin: 0; font-size: 1.45rem; }
  .meta { font-size: 0.84rem; color: #475569; }
  .notice { background: #ecfdf5; border: 1px solid #6ee7b7; color: #065f46; padding: 10px 14px; border-radius: 10px; font-size: 0.84rem; margin-bottom: 16px; }
  .holders { display: flex; gap: 8px; flex-wrap: wrap; margin-bottom: 16px; }
  .chip { background: #f1f5f9; border: 1px solid #cbd5e1; padding: 4px 10px; border-radius: 99px; font-size: 0.82rem; }
  .summary { display: grid; grid-template-columns: repeat(auto-fit, minmax(140px, 1fr)); gap: 10px; margin-bottom: 22px; }
  .summary div { border: 1px solid #cbd5e1; border-radius: 10px; padding: 10px 12px; background: #f8fafc; }
  .summary span { display: block; font-size: 0.72rem; text-transform: uppercase; letter-spacing: 0.06em; color: #64748b; font-weight: 700; }
  .summary strong { font-size: 1.05rem; }
  .debt { color: #be123c; }
  .mod { margin-bottom: 22px; page-break-inside: avoid; }
  .mod-head { display: flex; justify-content: space-between; align-items: baseline; border-bottom: 1px solid #cbd5e1; padding-bottom: 4px; margin-bottom: 8px; }
  .mod-head h2 { margin: 0; font-size: 1.05rem; }
  .mod-head small { color: #64748b; font-weight: 500; }
  table { width: 100%; border-collapse: collapse; font-size: 0.82rem; }
  th, td { text-align: left; padding: 7px 8px; border-bottom: 1px solid #e2e8f0; vertical-align: top; }
  th { font-size: 0.72rem; text-transform: uppercase; letter-spacing: 0.05em; color: #475569; background: #f8fafc; }
  .num { text-align: right; white-space: nowrap; }
  .sub { color: #64748b; font-size: 0.78rem; }
  .url { color: #0369a1; font-size: 0.74rem; word-break: break-all; }
  .kv { display: inline; }
  .notes { margin-top: 4px; white-space: pre-wrap; color: #334155; background: #f8fafc; padding: 4px 6px; border-radius: 6px; }
  code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 0.8rem; }
  @media print { body { padding: 10px; } .notice { border-color: #94a3b8; } }
</style>
</head>
<body>
  <header>
    <div>
      <h1>MyOwnVault · Family &amp; Nominee Emergency Summary</h1>
      <div class="meta">Scope: <b>${escHtml(report.scopeLabel)}</b> · Generated ${escHtml(dt)}</div>
    </div>
  </header>
  <div class="notice">
    <b>Redacted Security Report:</b> Passwords, ATM/Debit PINs, CVVs, card numbers, TOTP 2FA secrets, and Personal Vault (Logins &amp; PINs) are strictly excluded from this document.
  </div>
  ${holderRows ? `<div class="holders">${holderRows}</div>` : ''}
  ${summaryHtml}
  ${sectionsHtml || '<p>No financial entries recorded for this selection.</p>'}
</body>
</html>`;
}
