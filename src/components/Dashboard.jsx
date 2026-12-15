import { Suspense, lazy, useState } from 'react';
import { motion } from 'framer-motion';
import { AlertTriangle, CalendarClock, CheckCircle2, DatabaseBackup, FileText, Flame, TrendingDown, TrendingUp, X } from 'lucide-react';
import Sensitive from './Sensitive.jsx';
import HolderFilterBar from './HolderFilterBar.jsx';
import { CountUp, DonutChart } from './ui.jsx';
import { ModuleIcon } from './Icons.jsx';
import { MODULES, MODULE_MAP } from '../data/schema.js';
import { computeNetWorth, diversification, filterVaultByHolder, generateInsights, getBackupHealth } from '../lib/analytics.js';
import { formatMoney, formatPct } from '../lib/format.js';
import { useVault } from '../state/VaultContext.jsx';
import { useUI } from '../state/UIContext.jsx';

const EmergencyReportDialog = lazy(() => import('./EmergencyReportDialog.jsx'));

export const CLASS_COLORS = [
  'hsl(188 90% 52%)',
  'hsl(198 92% 60%)',
  'hsl(32 95% 58%)',
  'hsl(152 70% 48%)',
  'hsl(222 90% 66%)',
  'hsl(48 95% 56%)',
  'hsl(12 85% 62%)',
  'hsl(165 85% 50%)',
];

const container = { hidden: {}, show: { transition: { staggerChildren: 0.07 } } };
const rise = { hidden: { opacity: 0, y: 22 }, show: { opacity: 1, y: 0, transition: { type: 'spring', stiffness: 220, damping: 24 } } };

function NetWorthCard({ nw, currency }) {
  const total = nw.assets + nw.debt;
  const assetPct = total > 0 ? (nw.assets / total) * 100 : 50;
  const positive = nw.net >= 0;
  return (
    <motion.section variants={rise} className="card hero-card" id="net-worth-card" aria-label="Net worth">
      <div className="hero-aurora" aria-hidden="true" />
      <div className="hero-top">
        <span className="eyebrow">Global Net Worth</span>
        <span className={`trend ${positive ? 'up' : 'down'}`}>{positive ? <TrendingUp size={14} /> : <TrendingDown size={14} />} {positive ? 'Positive equity' : 'Debt exceeds assets'}</span>
      </div>
      <div className="hero-number">
        <Sensitive mask="••••••••••" className="hero-sens">
          <CountUp value={nw.net} format={(n) => formatMoney(n, currency)} />
        </Sensitive>
      </div>
      <p className="hero-sub">Total Asset Base (incl. Pension/PF) − Total Debt Liabilities</p>
      <div className="split" role="img" aria-label="Assets versus debts">
        <motion.span className="split-assets" initial={{ width: 0 }} animate={{ width: `${assetPct}%` }} transition={{ duration: 0.9, ease: 'easeOut' }} />
        <motion.span className="split-debt" initial={{ width: 0 }} animate={{ width: `${100 - assetPct}%` }} transition={{ duration: 0.9, ease: 'easeOut' }} />
      </div>
      <div className="hero-stats">
        <div>
          <span className="dot dot-ok" /> Assets
          <b><Sensitive>{formatMoney(nw.assets, currency)}</Sensitive></b>
        </div>
        <div>
          <span className="dot dot-bad" /> Liabilities
          <b><Sensitive>{formatMoney(nw.debt, currency)}</Sensitive></b>
        </div>
        {nw.assets > 0 && (
          <div className="hero-liquidity">
            <span className="liq-pill liq-liquid" title="Banking, Liquid Assets (Cash/FDs/Bonds), Equities & Mutual Funds">
              Liquid Wealth:{' '}
              <b><Sensitive>{formatMoney(nw.assetSplit.totalLiquidWealth, currency)}</Sensitive></b>
              <small>({formatPct((nw.assetSplit.totalLiquidWealth / nw.assets) * 100)})</small>
            </span>
            <span className="liq-pill liq-longterm" title="Retirement / PF, Insurance Cash Value & Precious Metals">
              Long-Term Money:{' '}
              <b><Sensitive>{formatMoney(nw.assetSplit.totalLongTermMoney, currency)}</Sensitive></b>
              <small>({formatPct((nw.assetSplit.totalLongTermMoney / nw.assets) * 100)})</small>
            </span>
            <span className="liq-pill liq-fixed" title="Real Estate, Land & Motor Vehicles">
              Fixed Assets:{' '}
              <b><Sensitive>{formatMoney(nw.assetSplit.totalFixedAssets, currency)}</Sensitive></b>
              <small>({formatPct((nw.assetSplit.totalFixedAssets / nw.assets) * 100)})</small>
            </span>
          </div>
        )}
      </div>
    </motion.section>
  );
}

function InsightsCard({ insights, currency, onOpen }) {
  return (
    <motion.section variants={rise} className="card panel" id="insights-card" aria-label="Insights and alerts">
      <header className="panel-head">
        <h2><Flame size={18} /> Insights &amp; Alerts</h2>
        <span className="count-badge">{insights.length}</span>
      </header>
      {insights.length === 0 ? (
        <div className="all-clear">
          <CheckCircle2 size={28} />
          <p><b>All clear.</b> No payments due in the next 7 days and no high-interest debt flagged.</p>
        </div>
      ) : (
        <ul className="insight-list">
          {insights.map((a, i) => (
            <motion.li key={`${a.kind}-${a.id}-${i}`} initial={{ opacity: 0, x: -14 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: 0.15 + i * 0.05 }}>
              <button className={`insight insight-${a.severity}`} onClick={() => onOpen(a.moduleId)}>
                <span className="insight-ico">{a.kind === 'due' ? <CalendarClock size={18} /> : <AlertTriangle size={18} />}</span>
                <span className="insight-text">
                  {a.kind === 'due' ? (
                    <>
                      <b>{a.title}</b>
                      <small>{a.label} · {a.days === 0 ? 'today' : a.days === 1 ? 'tomorrow' : `in ${a.days} days`}</small>
                    </>
                  ) : (
                    <>
                      <b>{a.title}</b>
                      <small>High interest · {a.apr}% APR – prioritise repayment</small>
                    </>
                  )}
                </span>
                {a.amount ? <span className="insight-amt"><Sensitive>{formatMoney(a.amount, currency)}</Sensitive></span> : null}
              </button>
            </motion.li>
          ))}
        </ul>
      )}
    </motion.section>
  );
}

function DiversificationCard({ data, currency }) {
  const total = data.reduce((a, d) => a + d.value, 0);
  const top = [...data].sort((a, b) => b.pct - a.pct)[0];
  return (
    <motion.section variants={rise} className="card panel" id="diversification-card" aria-label="Portfolio diversification">
      <header className="panel-head"><h2>Portfolio Diversification</h2></header>
      {total <= 0 ? (
        <p className="muted pad">Add assets to see how your wealth is distributed.</p>
      ) : (
        <div className="divers">
          <div className="donut-wrap">
            <DonutChart data={data} colors={CLASS_COLORS} />
            <div className="donut-center">
              <span>Largest</span>
              <b>{top.name}</b>
              <small>{formatPct(top.pct)}</small>
            </div>
          </div>
          <ul className="legend">
            {data.map((d, i) => (
              <li key={d.name}>
                <span className="swatch" style={{ background: CLASS_COLORS[i] }} />
                <span className="legend-name">{d.name}</span>
                <span className="legend-pct">{formatPct(d.pct)}</span>
                <small><Sensitive>{formatMoney(d.value, currency)}</Sensitive></small>
              </li>
            ))}
          </ul>
        </div>
      )}
    </motion.section>
  );
}

export default function Dashboard({ onNavigate }) {
  const { vault, isDecoy } = useVault();
  const { holderFilter } = useUI();
  const [dismissBackup, setDismissBackup] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const currency = vault.settings.currency;
  const holders = vault.settings?.holders || [];
  const activeHolder = holderFilter === 'all' || holders.some((h) => h.id === holderFilter) ? holderFilter : 'all';
  const scopedVault = filterVaultByHolder(vault, activeHolder);
  const nw = computeNetWorth(scopedVault);
  const insights = generateInsights(scopedVault);
  const div = diversification(scopedVault);
  const backupHealth = getBackupHealth(vault);

  return (
    <motion.div className="dashboard" variants={container} initial="hidden" animate="show">
      <div className="page-title page-title-row">
        <div>
          <h1>Dashboard</h1>
          <p>Your complete wealth picture – computed locally, never uploaded.</p>
        </div>
        {!isDecoy && (
          <button type="button" className="btn btn-soft btn-sm" onClick={() => setReportOpen(true)} id="open-emergency-summary">
            <FileText size={15} /> Family Summary
          </button>
        )}
      </div>
      <HolderFilterBar onManage={() => onNavigate('settings')} />
      {!isDecoy && !dismissBackup && backupHealth.needsBackup && (
        <div className="backup-banner" role="status">
          <DatabaseBackup size={17} />
          <div className="backup-banner-text">
            {backupHealth.status === 'never' ? (
              <>
                <b>Protect your offline vault:</b> You have {backupHealth.totalEntries} {backupHealth.totalEntries === 1 ? 'entry' : 'entries'} saved only on this device. Export an encrypted backup to guard against device loss.
              </>
            ) : (
              <>
                <b>Backup reminder:</b> Last encrypted backup was {backupHealth.daysSince} days ago and you have newer changes.
              </>
            )}
          </div>
          <button type="button" className="btn btn-primary btn-sm" onClick={() => onNavigate('settings')}>
            Export Backup
          </button>
          <button type="button" className="mini-btn" onClick={() => setDismissBackup(true)} aria-label="Dismiss reminder">
            <X size={15} />
          </button>
        </div>
      )}
      <div className="dash-grid">
        <NetWorthCard nw={nw} currency={currency} />
        <InsightsCard insights={insights} currency={currency} onOpen={onNavigate} />
        <DiversificationCard data={div} currency={currency} />
      </div>
      <motion.h2 variants={rise} className="section-h">Vault Modules</motion.h2>
      <div className="tiles">
        {MODULES.filter((m) => !m.isNonFinancial).map((m) => {
          const s = nw.modules[m.id];
          return (
            <motion.button key={m.id} variants={rise} whileHover={{ y: -5, scale: 1.02 }} whileTap={{ scale: 0.97 }} className="tile card" style={{ '--hue': m.hue }} onClick={() => onNavigate(m.id)} id={`tile-${m.id}`}>
              <span className="chip"><ModuleIcon name={m.icon} size={20} /></span>
              <span className="tile-name">{m.short}</span>
              <span className="tile-count">{s.count} {s.count === 1 ? 'entry' : 'entries'}</span>
              <b className={`tile-total ${MODULE_MAP[m.id].isLiability ? 'is-debt' : ''}`}><Sensitive>{formatMoney(s.total, currency)}</Sensitive></b>
              {m.id === 'assets' && (nw.assetSplit.fixedCount > 0 || nw.assetSplit.liquidCount > 0) && (
                <span className="tile-split">
                  <span>Fixed: <Sensitive>{formatMoney(nw.assetSplit.fixed, currency)}</Sensitive></span>
                  <span>Liquid: <Sensitive>{formatMoney(nw.assetSplit.liquid, currency)}</Sensitive></span>
                </span>
              )}
            </motion.button>
          );
        })}
      </div>

      <motion.h2 variants={rise} className="section-h">Personal Vault · Separate from Portfolio</motion.h2>
      <div className="personal-vault-row">
        {MODULES.filter((m) => m.isNonFinancial).map((m) => {
          const count = (scopedVault.items[m.id] || []).length;
          return (
            <motion.button key={m.id} variants={rise} whileHover={{ y: -4, scale: 1.01 }} whileTap={{ scale: 0.98 }} className="vault-shortcut card" style={{ '--hue': m.hue }} onClick={() => onNavigate(m.id)} id={`tile-${m.id}`}>
              <span className="chip"><ModuleIcon name={m.icon} size={20} /></span>
              <div className="vault-shortcut-body">
                <b>{m.label}</b>
                <small>Gmail, DigiLocker, Site IDs, Passwords, PINs &amp; 2FA · Not included in Net Worth</small>
              </div>
              <span className="vault-shortcut-count">{count} {count === 1 ? 'saved' : 'saved'}</span>
            </motion.button>
          );
        })}
      </div>
      {reportOpen && (
        <Suspense fallback={null}>
          <EmergencyReportDialog open onClose={() => setReportOpen(false)} />
        </Suspense>
      )}
    </motion.div>
  );
}
