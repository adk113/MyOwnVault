import { itemInvestedValue, resolveHolder } from '../data/schema.js';
import { convertAmount, toNum } from './format.js';

const normFolder = (s) =>
  String(s || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');

/** Stable storage key for folder-level login profiles inside `vault.settings.folderProfiles`. */
export const folderProfileKey = (moduleId, folderKey) => `${moduleId}::${folderKey}`;

/**
 * Resolve the Demat / Mutual Fund folder an item belongs to.
 * Existing entries without `portfolioGroup` auto-group cleanly by Institution + Holder.
 */
export function folderInfoOf(moduleId, item, holders) {
  const holder = resolveHolder(item, holders);
  const explicit = String(item?.portfolioGroup || '').trim();
  const inst = String(item?.institution || '').trim();
  const fallback = moduleId === 'equities' ? 'General Demat' : 'General Mutual Funds';
  const label = explicit || inst || fallback;
  const key = `${holder.id}::${normFolder(label)}`;
  return { key, label, explicit, institution: inst, holder };
}

/** Compute overall Invested, Current Value, and Net Profit/Loss in `baseCurrency`. */
export function computePortfolioSummary(moduleId, items = [], baseCurrency = 'INR', rates = null) {
  let totalValue = 0;
  let sumInvested = 0;
  let investedCount = 0;
  let valueOfInvested = 0;

  for (const it of items) {
    const val = convertAmount(it.valuation, it.currency, baseCurrency, rates);
    totalValue += val;
    const invRaw = itemInvestedValue(moduleId, it);
    if (invRaw !== null) {
      const inv = convertAmount(invRaw, it.currency, baseCurrency, rates);
      sumInvested += inv;
      valueOfInvested += val;
      investedCount += 1;
    }
  }

  const totalInvested = investedCount > 0 ? Math.round(sumInvested * 100) / 100 : null;
  const pnl = totalInvested !== null ? Math.round((valueOfInvested - totalInvested) * 100) / 100 : null;
  const pnlPct = pnl !== null && totalInvested > 0 ? (pnl / totalInvested) * 100 : null;

  return {
    count: items.length,
    totalValue: Math.round(totalValue * 100) / 100,
    totalInvested,
    investedCount,
    pnl,
    pnlPct,
  };
}

/** Group equity or mutual fund entries into Demat Account / Portfolio folders with per-folder Net P&L & Login profile. */
export function groupHoldingsIntoFolders(moduleId, items = [], holders, baseCurrency = 'INR', rates = null, folderProfiles = null) {
  const map = new Map();
  for (const it of items) {
    const info = folderInfoOf(moduleId, it, holders);
    let bucket = map.get(info.key);
    if (!bucket) {
      const pKey = folderProfileKey(moduleId, info.key);
      bucket = {
        key: info.key,
        profileKey: pKey,
        profile: folderProfiles?.[pKey] || null,
        label: info.label,
        institution: info.institution,
        explicitGroup: info.explicit,
        holder: info.holder,
        items: [],
        portalItem: null,
      };
      map.set(info.key, bucket);
    }
    bucket.items.push(it);
    if (!bucket.portalItem && (it.portalUrl || it.userId || it.password || it.totpSecret)) {
      bucket.portalItem = it;
    }
    if (!bucket.institution && info.institution) bucket.institution = info.institution;
  }

  return Array.from(map.values())
    .map((b) => ({
      ...b,
      ...computePortfolioSummary(moduleId, b.items, baseCurrency, rates),
    }))
    .sort((a, b) => b.totalValue - a.totalValue);
}

/** Sort holdings for the compact table view (converting values to `baseCurrency` when sorting by value). */
export function sortHoldings(moduleId, items = [], sortBy = 'order', baseCurrency = 'INR', rates = null) {
  if (sortBy === 'order') return items;
  const titleKey = moduleId === 'equities' ? 'ticker' : 'title';
  const valOf = (it) => convertAmount(it.valuation, it.currency, baseCurrency, rates);
  const pctOf = (it) => {
    const inv = itemInvestedValue(moduleId, it);
    if (inv === null || inv <= 0) return null;
    return ((toNum(it.valuation) - inv) / inv) * 100;
  };
  return [...items].sort((a, b) => {
    if (sortBy === 'value') return valOf(b) - valOf(a);
    if (sortBy === 'name') return String(a[titleKey] || '').localeCompare(String(b[titleKey] || ''));
    if (sortBy === 'gain') {
      const pa = pctOf(a);
      const pb = pctOf(b);
      if (pa === null && pb === null) return valOf(b) - valOf(a);
      if (pa === null) return 1;
      if (pb === null) return -1;
      return pb - pa;
    }
    if (sortBy === 'loss') {
      const pa = pctOf(a);
      const pb = pctOf(b);
      if (pa === null && pb === null) return valOf(b) - valOf(a);
      if (pa === null) return 1;
      if (pb === null) return -1;
      return pa - pb;
    }
    return 0;
  });
}
