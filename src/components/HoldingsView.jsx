import { useState } from 'react';
import { motion } from 'framer-motion';
import {
  ArrowLeft,
  ChevronRight,
  ExternalLink,
  FolderOpen,
  KeyRound,
  LayoutGrid,
  List,
  Pencil,
  Plus,
  Rocket,
  StickyNote,
  Trash2,
  Upload,
  User,
} from 'lucide-react';
import Sensitive from './Sensitive.jsx';
import SecretBadge from './SecretBadge.jsx';
import { itemInvestedValue, resolveHolder } from '../data/schema.js';
import { convertAmount, formatMoney, itemCurrencyOf, safeUrl, toNum } from '../lib/format.js';
import { computePortfolioSummary, sortHoldings } from '../lib/folders.js';

export function PortfolioSummaryBar({ label, summary, folderCount, module, currency }) {
  const isGain = (summary.pnl ?? 0) >= 0;
  return (
    <div className="pf-summary">
      <div className="pf-stat">
        <span>{label || `Overall ${module.short}`}</span>
        <strong>
          <Sensitive mask="••••••">{formatMoney(summary.totalValue, currency, { decimals: summary.totalValue % 1 ? 2 : 0 })}</Sensitive>
        </strong>
        <small>
          {folderCount != null ? `${folderCount} ${folderCount === 1 ? 'folder' : 'folders'} · ` : ''}
          {summary.count} {summary.count === 1 ? 'holding' : 'holdings'}
        </small>
      </div>
      {summary.totalInvested !== null && (
        <div className="pf-stat">
          <span>Total Invested</span>
          <strong>
            <Sensitive mask="••••••">{formatMoney(summary.totalInvested, currency, { decimals: summary.totalInvested % 1 ? 2 : 0 })}</Sensitive>
          </strong>
          <small>{summary.investedCount === summary.count ? 'All holdings tracked' : `${summary.investedCount} of ${summary.count} with cost basis`}</small>
        </div>
      )}
      {summary.pnl !== null && (
        <div className={`pf-stat pf-stat-pnl ${isGain ? 'is-gain' : 'is-loss'}`}>
          <span>Net Profit / Loss</span>
          <strong>
            <Sensitive mask="••••••">
              {isGain ? '+' : '−'}
              {formatMoney(Math.abs(summary.pnl), currency, { decimals: Math.abs(summary.pnl) % 1 ? 2 : 0 })}
            </Sensitive>
          </strong>
          {summary.pnlPct !== null && (
            <small>
              <Sensitive mask="••••">
                {isGain ? '+' : '−'}
                {Math.abs(summary.pnlPct).toFixed(2)}% overall return
              </Sensitive>
            </small>
          )}
        </div>
      )}
    </div>
  );
}

export function HoldingsTable({ module, items, currency, rates, holders, sortBy, onEdit, onDelete, onLaunch, showFolderCol = false }) {
  const [expandedId, setExpandedId] = useState(null);
  const sorted = sortHoldings(module.id, items, sortBy, currency, rates);
  const isEq = module.id === 'equities';

  return (
    <div className="htable-wrap">
      <table className="htable">
        <thead>
          <tr>
            <th>{isEq ? 'Stock / Holding' : 'Mutual Fund Scheme'}</th>
            {showFolderCol && <th>Account / Folder</th>}
            <th className="num">{isEq ? 'Qty' : 'Units'}</th>
            <th className="num">{isEq ? 'Avg Buy' : 'Avg / NAV'}</th>
            <th className="num">Invested</th>
            <th className="num">Current Value</th>
            <th className="num">Net P&amp;L</th>
            <th className="act">Actions</th>
          </tr>
        </thead>
        <tbody>
          {sorted.map((it) => {
            const title = it[module.titleKey] || 'Untitled';
            const sub = isEq
              ? [it.institution, it.depository].filter(Boolean).join(' · ')
              : [it.institution, it.category, it.folio ? `Folio ${it.folio}` : ''].filter(Boolean).join(' · ');
            const holder = resolveHolder(it, holders);
            const rowCur = itemCurrencyOf(it, currency);
            const isForeign = rowCur !== currency;
            const qty = isEq ? it.quantity : it.units;
            const invested = itemInvestedValue(module.id, it);
            const curVal = toNum(it.valuation);
            const pnl = invested !== null ? curVal - invested : null;
            const pnlPct = pnl !== null && invested > 0 ? (pnl / invested) * 100 : null;
            const url = safeUrl(it.portalUrl);
            const isOpen = expandedId === it.id;

            return (
              <tr
                key={it.id}
                data-card-id={it.id}
                className={`htable-row ${isOpen ? 'is-expanded' : ''}`}
                onClick={() => setExpandedId(isOpen ? null : it.id)}
              >
                <td className="htable-main">
                  <div className="htable-title">
                    <b>{title}</b>
                    {isForeign && <span className="fx-tag">{rowCur}</span>}
                    {!holder.inferred && (
                      <span className="flag flag-holder" style={{ '--h-hue': holder.hue }}>
                        <User size={10} /> {holder.name}
                      </span>
                    )}
                    {it.notes && <StickyNote size={12} className="htable-note-ico" title={it.notes} />}
                  </div>
                  {sub && <small className="htable-sub">{sub}</small>}
                  {isOpen && it.notes && <div className="htable-notes-expand">{it.notes}</div>}
                </td>
                {showFolderCol && (
                  <td className="htable-folder">
                    <span>{it.portfolioGroup || it.institution || '—'}</span>
                  </td>
                )}
                <td className="num mono">{qty != null && qty !== '' ? Number(qty).toLocaleString(undefined, { maximumFractionDigits: 3 }) : '—'}</td>
                <td className="num">
                  {isEq ? (
                    it.avgCost ? (
                      <Sensitive mask="••••">{formatMoney(it.avgCost, rowCur, { decimals: Number(it.avgCost) % 1 ? 2 : 0 })}</Sensitive>
                    ) : (
                      '—'
                    )
                  ) : it.avgCost || it.nav ? (
                    <span className="htable-dual">
                      <Sensitive mask="••••">{it.avgCost ? formatMoney(it.avgCost, rowCur, { decimals: 2 }) : '—'}</Sensitive>
                      <small>NAV <Sensitive mask="••••">{it.nav ? formatMoney(it.nav, rowCur, { decimals: 2 }) : '—'}</Sensitive></small>
                    </span>
                  ) : (
                    '—'
                  )}
                </td>
                <td className="num">
                  {invested !== null ? (
                    <Sensitive mask="•••••">{formatMoney(invested, rowCur, { decimals: invested % 1 ? 2 : 0 })}</Sensitive>
                  ) : (
                    <span className="muted">—</span>
                  )}
                </td>
                <td className="num htable-val">
                  <span className="htable-dual">
                    <b><Sensitive mask="•••••">{formatMoney(curVal, rowCur, { decimals: curVal % 1 ? 2 : 0 })}</Sensitive></b>
                    {isForeign && curVal !== 0 && (
                      <small>≈ <Sensitive mask="••••">{formatMoney(convertAmount(curVal, rowCur, currency, rates), currency)}</Sensitive></small>
                    )}
                  </span>
                </td>
                <td className="num">
                  {pnl !== null ? (
                    <span className={`pnl-pill ${pnl >= 0 ? 'is-gain' : 'is-loss'}`}>
                      <Sensitive mask="••••">
                        {pnl >= 0 ? '+' : '−'}
                        {formatMoney(Math.abs(pnl), rowCur, { decimals: Math.abs(pnl) % 1 ? 2 : 0 })}
                        {pnlPct !== null ? ` (${pnl >= 0 ? '+' : '−'}${Math.abs(pnlPct).toFixed(1)}%)` : ''}
                      </Sensitive>
                    </span>
                  ) : (
                    <span className="muted">—</span>
                  )}
                </td>
                <td className="act" onClick={(e) => e.stopPropagation()}>
                  <div className="htable-acts">
                    {url && (
                      <button type="button" className="icon-btn" onClick={() => onLaunch(it)} title="Launch portal & copy drawer" aria-label={`Launch ${title}`}>
                        <Rocket size={14} />
                      </button>
                    )}
                    <button type="button" className="icon-btn" onClick={() => onEdit(it)} title={`Edit ${title}`} aria-label={`Edit ${title}`}>
                      <Pencil size={14} />
                    </button>
                    <button type="button" className="icon-btn icon-danger" onClick={() => onDelete(it)} title={`Delete ${title}`} aria-label={`Delete ${title}`}>
                      <Trash2 size={14} />
                    </button>
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function FolderCredentialsPills({ profile }) {
  if (!profile || (!profile.userId && !profile.password && !profile.totpSecret)) return null;
  return (
    <div className="pill-row folder-creds" onClick={(e) => e.stopPropagation()}>
      {profile.userId && <SecretBadge label="User ID" value={profile.userId} kind="userid" size="sm" />}
      {profile.password && <SecretBadge label="Password" value={profile.password} kind="secret" size="sm" />}
      {profile.totpSecret && <SecretBadge label="TOTP 2FA" value={profile.totpSecret} kind="totp" size="sm" />}
    </div>
  );
}

export function FolderGrid({ folders, module, currency, onOpenFolder, onEditFolderLogin, onLaunchFolder }) {
  return (
    <div className="folder-grid">
      {folders.map((f, i) => {
        const isGain = (f.pnl ?? 0) >= 0;
        const prof = f.profile;
        const hasLogin = !!(prof && (prof.userId || prof.password || prof.totpSecret || prof.portalUrl));
        const launchUrl = safeUrl(prof?.portalUrl || f.portalItem?.portalUrl);
        return (
          <motion.article
            key={f.key}
            className="card folder-card"
            style={{ '--hue': module.hue }}
            initial={{ opacity: 0, y: 18, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            transition={{ type: 'spring', stiffness: 260, damping: 26, delay: Math.min(i, 8) * 0.04 }}
            whileHover={{ y: -4 }}
            onClick={() => onOpenFolder(f.key)}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                onOpenFolder(f.key);
              }
            }}
          >
            <div className="card-glow" aria-hidden="true" />
            <header className="card-head">
              <span className="chip"><FolderOpen size={20} /></span>
              <div className="card-titles">
                <h3>{f.label}</h3>
                <p>
                  {f.count} {f.count === 1 ? 'holding' : 'holdings'}
                  {f.institution && f.institution !== f.label ? ` · ${f.institution}` : ''}
                </p>
              </div>
              <div className="card-flags">
                {!f.holder.inferred && (
                  <span className="flag flag-holder" style={{ '--h-hue': f.holder.hue }}>
                    <User size={10} /> {f.holder.name}
                  </span>
                )}
              </div>
            </header>

            <div className="card-metric">
              <span className="metric-label">Folder Value</span>
              <span className="metric-value">
                <Sensitive mask="••••••">{formatMoney(f.totalValue, currency, { decimals: f.totalValue % 1 ? 2 : 0 })}</Sensitive>
              </span>
              {f.totalInvested !== null && (
                <div className="card-pnl">
                  <span className="pnl-invested">
                    Invested <b><Sensitive mask="••••••">{formatMoney(f.totalInvested, currency, { decimals: f.totalInvested % 1 ? 2 : 0 })}</Sensitive></b>
                  </span>
                  {f.pnl !== null && (
                    <span className={`pnl-pill ${isGain ? 'is-gain' : 'is-loss'}`}>
                      <Sensitive mask="••••">
                        {isGain ? '+' : '−'}
                        {formatMoney(Math.abs(f.pnl), currency, { decimals: Math.abs(f.pnl) % 1 ? 2 : 0 })}
                        {f.pnlPct !== null ? ` (${isGain ? '+' : '−'}${Math.abs(f.pnlPct).toFixed(1)}%)` : ''}
                      </Sensitive>
                    </span>
                  )}
                </div>
              )}
            </div>

            <FolderCredentialsPills profile={prof} />

            <footer className="card-actions" onClick={(e) => e.stopPropagation()}>
              <button type="button" className="btn btn-soft btn-sm" onClick={() => onOpenFolder(f.key)}>
                Open <ChevronRight size={14} />
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => onEditFolderLogin(f)}
                title={hasLogin ? 'Edit folder broker/AMC login' : 'Add folder-level User ID & Password'}
              >
                <KeyRound size={13} /> {hasLogin ? 'Login' : 'Add Login'}
              </button>
              {launchUrl && (
                <button type="button" className="btn btn-primary btn-sm" onClick={() => onLaunchFolder(f)} title="Open portal with Vault-Assist copy drawer">
                  <Rocket size={13} /> Portal <ExternalLink size={11} />
                </button>
              )}
            </footer>
          </motion.article>
        );
      })}
    </div>
  );
}

export function PortfolioToolbar({
  viewMode,
  onChangeView,
  sortBy,
  onChangeSort,
  activeFolder,
  onBackToFolders,
  onAddToFolder,
  onImportToFolder,
  onEditFolderLogin,
  onLaunchFolder,
  module,
  currency,
  rates,
}) {
  if (activeFolder) {
    const summary = computePortfolioSummary(module.id, activeFolder.items, currency, rates);
    const prof = activeFolder.profile;
    const hasLogin = !!(prof && (prof.userId || prof.password || prof.totpSecret || prof.portalUrl));
    const launchUrl = safeUrl(prof?.portalUrl || activeFolder.portalItem?.portalUrl);
    return (
      <div className="folder-open-head">
        <div className="folder-crumb-row">
          <button type="button" className="btn btn-soft btn-sm" onClick={onBackToFolders} id="back-to-folders">
            <ArrowLeft size={15} /> All Folders
          </button>
          <div className="folder-crumb-title">
            <FolderOpen size={17} />
            <b>{activeFolder.label}</b>
            {!activeFolder.holder.inferred && (
              <span className="flag flag-holder" style={{ '--h-hue': activeFolder.holder.hue }}>
                <User size={10} /> {activeFolder.holder.name}
              </span>
            )}
          </div>
          <div className="folder-crumb-actions">
            <button type="button" className="btn btn-soft btn-sm" onClick={() => onEditFolderLogin(activeFolder)} id="edit-folder-login">
              <KeyRound size={14} /> {hasLogin ? 'Edit Login' : 'Folder Login'}
            </button>
            {launchUrl && (
              <button type="button" className="btn btn-soft btn-sm" onClick={() => onLaunchFolder(activeFolder)}>
                <Rocket size={14} /> Portal <ExternalLink size={12} />
              </button>
            )}
            <button type="button" className="btn btn-soft btn-sm" onClick={onImportToFolder}>
              <Upload size={14} /> Import here
            </button>
            <button type="button" className="btn btn-primary btn-sm" onClick={onAddToFolder}>
              <Plus size={14} /> Add {module.singular}
            </button>
          </div>
        </div>
        {prof && (prof.userId || prof.password || prof.totpSecret || prof.notes) && (
          <div className="folder-login-bar">
            <FolderCredentialsPills profile={prof} />
            {prof.notes && <p className="folder-notes-line">{prof.notes}</p>}
          </div>
        )}
        <PortfolioSummaryBar label={activeFolder.label} summary={summary} module={module} currency={currency} />
        <div className="pf-controls">
          <div className="seg" role="tablist" aria-label="Folder display layout">
            <button type="button" className={viewMode !== 'tiles' ? 'is-on' : ''} onClick={() => onChangeView('table')}>
              <List size={14} /> Table
            </button>
            <button type="button" className={viewMode === 'tiles' ? 'is-on' : ''} onClick={() => onChangeView('tiles')}>
              <LayoutGrid size={14} /> Tiles
            </button>
          </div>
          {viewMode !== 'tiles' && (
            <select className="input select pf-sort" value={sortBy} onChange={(e) => onChangeSort(e.target.value)} aria-label="Sort holdings">
              <option value="value">Sort: Highest Value</option>
              <option value="gain">Sort: Top Gainers %</option>
              <option value="loss">Sort: Top Losers %</option>
              <option value="name">Sort: Name (A–Z)</option>
              <option value="order">Sort: Custom Order</option>
            </select>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="pf-controls">
      <div className="seg" role="tablist" aria-label="Portfolio view mode">
        <button type="button" className={viewMode === 'folders' ? 'is-on' : ''} onClick={() => onChangeView('folders')} id="view-folders">
          <FolderOpen size={14} /> Folders
        </button>
        <button type="button" className={viewMode === 'table' ? 'is-on' : ''} onClick={() => onChangeView('table')} id="view-table">
          <List size={14} /> Table
        </button>
        <button type="button" className={viewMode === 'tiles' ? 'is-on' : ''} onClick={() => onChangeView('tiles')} id="view-tiles">
          <LayoutGrid size={14} /> Tiles
        </button>
      </div>
      {viewMode === 'table' && (
        <select className="input select pf-sort" value={sortBy} onChange={(e) => onChangeSort(e.target.value)} aria-label="Sort holdings">
          <option value="value">Sort: Highest Value</option>
          <option value="gain">Sort: Top Gainers %</option>
          <option value="loss">Sort: Top Losers %</option>
          <option value="name">Sort: Name (A–Z)</option>
          <option value="order">Sort: Custom Order</option>
        </select>
      )}
    </div>
  );
}
