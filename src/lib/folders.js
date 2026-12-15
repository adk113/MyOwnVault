import { itemInvestedValue, resolveHolder } from '../data/schema.js';
import { toNum } from './format.js';

const normFolder = (s) =>
  String(s || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');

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

/** Compute overall Invested, Current Value, and Net Profit/Loss for a set of holdings. */
export function computePortfolioSummary(moduleId, items = []) {
  let totalValue = 0;
  let sumInvested = 0;
  let investedCount = 0;
  let valueOfInvested = 0;

  for (const it of items) {
    const val = toNum(it.valuation);
    totalValue += val;
    const inv = itemInvestedValue(moduleId, it);
    if (inv !== null) {
      sumInvested += inv;
      valueOfInvested += val;
      investedCount += 1;
    }
  }

  const totalInvested = investedCount > 0 ? Math.round(sumInvested * 100) / 100 : null;
  // When all holdings have invested values, net P&L is totalValue - totalInvested;
  // when only some do, compute P&L strictly on holdings that have cost basis so P&L isn't distorted.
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

/** Group equity or mutual fund entries into Demat Account / Portfolio folders with per-folder Net P&L. */
export function groupHoldingsIntoFolders(moduleId, items = [], holders) {
  const map = new Map();
  for (const it of items) {
    const info = folderInfoOf(moduleId, it, holders);
    let bucket = map.get(info.key);
    if (!bucket) {
      bucket = {
        key: info.key,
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
      ...computePortfolioSummary(moduleId, b.items),
    }))
    .sort((a, b) => b.totalValue - a.totalValue);
}

/** Sort holdings for the compact table view without mutating the source array. */
export function sortHoldings(moduleId, items = [], sortBy = 'order') {
  if (sortBy === 'order') return items;
  const titleKey = moduleId === 'equities' ? 'ticker' : 'title';
  const pctOf = (it) => {
    const inv = itemInvestedValue(moduleId, it);
    if (inv === null || inv <= 0) return null;
    return ((toNum(it.valuation) - inv) / inv) * 100;
  };
  return [...items].sort((a, b) => {
    if (sortBy === 'value') return toNum(b.valuation) - toNum(a.valuation);
    if (sortBy === 'name') return String(a[titleKey] || '').localeCompare(String(b[titleKey] || ''));
    if (sortBy === 'gain') {
      const pa = pctOf(a);
      const pb = pctOf(b);
      if (pa === null && pb === null) return toNum(b.valuation) - toNum(a.valuation);
      if (pa === null) return 1;
      if (pb === null) return -1;
      return pb - pa;
    }
    if (sortBy === 'loss') {
      const pa = pctOf(a);
      const pb = pctOf(b);
      if (pa === null && pb === null) return toNum(b.valuation) - toNum(a.valuation);
      if (pa === null) return 1;
      if (pb === null) return -1;
      return pa - pb;
    }
    return 0;
  });
}
