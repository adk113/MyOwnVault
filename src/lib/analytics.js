import { ASSET_CLASSES, MODULES, assetGroupOf, resolveHolder } from '../data/schema.js';
import { convertAmount, toNum } from './format.js';
import { daysUntil } from './dates.js';

const sumConverted = (list, key, baseCurrency, rates) =>
  list.reduce((a, it) => a + convertAmount(it[key], it.currency, baseCurrency, rates), 0);

/** Return a filtered view of `vault` for a single family holder (or full vault when 'all'). */
export function filterVaultByHolder(vault, holderId) {
  if (!vault || !holderId || holderId === 'all') return vault;
  const holders = vault.settings?.holders;
  const items = {};
  for (const m of MODULES) {
    const list = vault.items?.[m.id] || [];
    items[m.id] = list.filter((it) => resolveHolder(it, holders).id === holderId);
  }
  return { ...vault, items };
}

/** Global Net Worth Engine: (all assets incl. pension/PF) − (all debts). */
export function computeNetWorth(vault) {
  const baseCurrency = vault?.settings?.currency || 'INR';
  const rates = vault?.settings?.exchangeRates;
  const byClass = Object.fromEntries(ASSET_CLASSES.map((c) => [c, 0]));
  const modules = {};
  const assetSplit = {
    fixed: 0,
    liquid: 0,
    fixedCount: 0,
    liquidCount: 0,
    totalLiquidWealth: 0,
    totalLongTermMoney: 0,
    totalFixedAssets: 0,
  };
  let assets = 0;
  let debt = 0;
  for (const m of MODULES) {
    const list = vault.items[m.id] || [];
    if (m.isNonFinancial) {
      modules[m.id] = { count: list.length, total: 0 };
      continue;
    }
    const total = sumConverted(list, m.valueKey, baseCurrency, rates);
    modules[m.id] = { count: list.length, total };
    if (m.isLiability) debt += total;
    else if (m.id === 'assets') {
      assets += total;
      for (const it of list) {
        const val = convertAmount(it[m.valueKey], it.currency, baseCurrency, rates);
        if (assetGroupOf(it) === 'liquid') {
          byClass['Liquid Assets'] += val;
          assetSplit.liquid += val;
          assetSplit.liquidCount += 1;
        } else {
          byClass['Fixed Assets'] += val;
          assetSplit.fixed += val;
          assetSplit.fixedCount += 1;
        }
      }
    } else {
      assets += total;
      byClass[m.assetClass] += total;
    }
  }
  assetSplit.totalLiquidWealth = byClass.Cash + byClass['Liquid Assets'] + byClass.Stocks + byClass['Mutual Funds'];
  assetSplit.totalLongTermMoney = byClass.Retirement + byClass['Precious Metals'] + byClass['Insurance & Protection'];
  assetSplit.totalFixedAssets = byClass['Fixed Assets'];
  return { assets, debt, net: assets - debt, byClass, modules, assetSplit };
}

export function diversification(vault) {
  const { byClass, assets } = computeNetWorth(vault);
  return ASSET_CLASSES.map((name) => ({
    name,
    value: byClass[name],
    pct: assets > 0 ? (byClass[name] / assets) * 100 : 0,
  }));
}

const WINDOW_DAYS = 7;

/** Client-side Insights & Alerts. Nothing leaves the device. */
export function generateInsights(vault, now = new Date()) {
  const baseCurrency = vault?.settings?.currency || 'INR';
  const rates = vault?.settings?.exchangeRates;
  const aprLimit = toNum(vault.settings?.aprThreshold ?? 12);
  const out = [];

  const due = (moduleId, key, label, recurring) => {
    for (const it of vault.items[moduleId] || []) {
      const d = daysUntil(it[key], now, recurring);
      if (d != null && d >= 0 && d <= WINDOW_DAYS) {
        const rawAmt = moduleId === 'credit' ? it.outstanding : moduleId === 'liabilities' ? it.emi : moduleId === 'assets' ? it.maturityValue : it.balance;
        out.push({
          kind: 'due',
          severity: d <= 2 ? 'danger' : 'warn',
          moduleId,
          id: it.id,
          days: d,
          title: it[MODULES.find((m) => m.id === moduleId).titleKey] || 'Untitled',
          label,
          amountKey: moduleId === 'credit' ? 'outstanding' : moduleId === 'liabilities' ? 'emi' : moduleId === 'assets' ? 'maturityValue' : 'balance',
          amount: convertAmount(rawAmt, it.currency, baseCurrency, rates),
        });
      }
    }
  };
  due('credit', 'dueDate', 'Card payment due', true);
  due('liabilities', 'paymentDeadline', 'EMI due', true);
  due('assets', 'maturityDate', 'Matures', false);
  due('retirement', 'lockIn', 'Lock-in ends', false);
  due('insurance', 'premiumDue', 'Insurance premium due', true);

  for (const it of vault.items.liabilities || []) {
    const apr = toNum(it.apr);
    if (apr > aprLimit && toNum(it.balance) > 0) {
      out.push({
        kind: 'apr',
        severity: 'danger',
        moduleId: 'liabilities',
        id: it.id,
        title: it.title || 'Untitled',
        apr,
        amount: convertAmount(it.balance, it.currency, baseCurrency, rates),
      });
    }
  }
  out.sort((a, b) => (a.kind === b.kind ? (a.days ?? 0) - (b.days ?? 0) || (b.apr ?? 0) - (a.apr ?? 0) : a.kind === 'due' ? -1 : 1));
  return out;
}

const BACKUP_WARN_DAYS = 14;

/** Evaluate backup health for local-first safety nudges. */
export function getBackupHealth(vault, now = Date.now()) {
  const totalEntries = MODULES.reduce((sumCount, m) => sumCount + (vault?.items?.[m.id]?.length || 0), 0);
  const lastBackupAt = vault?.settings?.lastBackupAt || null;
  if (!lastBackupAt) {
    return {
      totalEntries,
      lastBackupAt: null,
      daysSince: null,
      needsBackup: totalEntries > 0,
      status: totalEntries > 0 ? 'never' : 'empty',
    };
  }
  const daysSince = Math.max(0, Math.floor((now - lastBackupAt) / 86_400_000));
  const changedSince = (vault?.updatedAt || 0) - lastBackupAt > 5_000;
  const needsBackup = totalEntries > 0 && daysSince >= BACKUP_WARN_DAYS && changedSince;
  return {
    totalEntries,
    lastBackupAt,
    daysSince,
    changedSince,
    needsBackup,
    status: needsBackup ? 'stale' : 'ok',
  };
}
