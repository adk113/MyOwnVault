import { useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { AlertTriangle, ArrowDown, ArrowUp, CalendarClock, ChevronDown, Download, ExternalLink, GripVertical, Pencil, Rocket, StickyNote, Trash2, User } from 'lucide-react';
import Sensitive from './Sensitive.jsx';
import SecretBadge from './SecretBadge.jsx';
import { ModuleIcon } from './Icons.jsx';
import { isBadgeType, itemInvestedValue, resolveHolder } from '../data/schema.js';
import { convertAmount, formatMoney, hostOf, itemCurrencyOf, safeUrl, toNum } from '../lib/format.js';
import { daysUntil, prettyDate, displayDate } from '../lib/dates.js';
import { useVault } from '../state/VaultContext.jsx';

const kindOf = (f) => (isBadgeType(f) ? f.type : 'text');

export function dueChip(module, item) {
  const keyMap = { credit: ['dueDate', true], liabilities: ['paymentDeadline', true], assets: ['maturityDate', false], retirement: ['lockIn', false], insurance: ['premiumDue', true] };
  const spec = keyMap[module.id];
  if (!spec) return null;
  const d = daysUntil(item[spec[0]], new Date(), spec[1]);
  if (d == null || d < 0 || d > 7) return null;
  return d === 0 ? 'Due today' : d === 1 ? 'Due tomorrow' : `Due in ${d} days`;
}

function DetailRow({ field, value, currency }) {
  if (field.type === 'file') {
    return (
      <a className="btn btn-soft btn-sm" href={value.data} download={value.name}>
        <Download size={14} /> {value.name}
      </a>
    );
  }
  if (isBadgeType(field) || field.copy) {
    return <SecretBadge label={field.label} value={String(value)} kind={kindOf(field)} size="sm" block />;
  }
  let content;
  if (field.type === 'money' || field.type === 'computed') content = <Sensitive>{formatMoney(value, currency, { decimals: Number(value) % 1 ? 2 : 0 })}</Sensitive>;
  else if (field.type === 'date') content = prettyDate(value);
  else if (field.type === 'month') content = displayDate(value, { monthOnly: true });
  else if (field.type === 'segmented') {
    const opt = field.options?.find((o) => (typeof o === 'string' ? o : o.value) === value);
    content = opt ? (typeof opt === 'string' ? opt : opt.label) : String(value);
  } else if (field.type === 'url') content = safeUrl(value) ? <a href={safeUrl(value)} target="_blank" rel="noopener noreferrer">{hostOf(value)}</a> : value;
  else if (field.sensitive) content = <Sensitive>{String(value)}</Sensitive>;
  else content = field.suffix ? `${value}${field.suffix}` : String(value);
  return (
    <div className={`detail ${field.type === 'textarea' ? 'detail-full detail-notes' : ''}`}>
      <span className="detail-label">{field.label}</span>
      <span className="detail-value">{content}</span>
    </div>
  );
}

export default function ItemCard({
  module,
  item,
  index,
  canReorder = false,
  reorderMode = false,
  isDragging = false,
  isFirst = false,
  isLast = false,
  onStartDrag,
  onMove,
  onEdit,
  onDelete,
  onLaunch,
}) {
  const { vault } = useVault();
  const baseCurrency = vault.settings.currency || 'INR';
  const rates = vault.settings.exchangeRates;
  const currency = itemCurrencyOf(item, baseCurrency);
  const isForeign = currency !== baseCurrency;
  const [open, setOpen] = useState(false);
  const title = item[module.titleKey] || 'Untitled';
  const subtitle = item[module.subtitleKey];
  const headVal = module.headline ? item[module.headline.key] : null;
  const chip = dueChip(module, item);
  const url = safeUrl(item.portalUrl);
  const badgeFields = module.badges.map((k) => module.fields.find((f) => f.key === k)).filter((f) => f && item[f.key]);
  const apr = toNum(item.apr);
  const highApr = module.id === 'liabilities' && apr > toNum(vault.settings.aprThreshold) && toNum(item.balance) > 0;
  const branchId = typeof module.branchOf === 'function' ? module.branchOf(item) : null;
  const branchMeta = branchId ? module.branches?.find((b) => b.id === branchId) : null;
  const holder = resolveHolder(item, vault.settings?.holders);
  const showHolderFlag = !holder.inferred;
  const util = module.id === 'credit' && toNum(item.creditLimit) > 0 ? Math.min(100, (toNum(item.outstanding) / toNum(item.creditLimit)) * 100) : null;
  const invested = itemInvestedValue(module.id, item);
  const hasValuation = item.valuation !== undefined && item.valuation !== '' && item.valuation !== null;
  const pnl = invested !== null && hasValuation ? toNum(item.valuation) - invested : null;
  const pnlPct = pnl !== null && invested > 0 ? (pnl / invested) * 100 : null;
  const detailFields = module.fields.filter(
    (f) =>
      !f.virtual &&
      f.group !== 'holder' &&
      ![module.titleKey, module.subtitleKey, 'institution', 'portalNickname'].includes(f.key) &&
      item[f.key] !== undefined &&
      item[f.key] !== '' &&
      item[f.key] !== null,
  );

  return (
    <motion.article
      layout
      data-card-id={item.id}
      className={`card ${open ? 'is-open' : ''} ${isDragging ? 'is-dragging' : ''} ${reorderMode ? 'is-reorder-mode' : ''}`}
      style={{ '--hue': module.hue }}
      initial={{ opacity: 0, y: 24, scale: 0.97 }}
      animate={{ opacity: 1, y: 0, scale: isDragging ? 1.02 : 1 }}
      exit={{ opacity: 0, scale: 0.9, transition: { duration: 0.18 } }}
      transition={{
        type: 'spring',
        stiffness: 260,
        damping: 26,
        delay: Math.min(index, 8) * 0.04,
        layout: { type: 'spring', stiffness: 380, damping: 32, delay: 0 },
      }}
      whileHover={isDragging ? undefined : { y: -4 }}
    >
      <div className="card-glow" aria-hidden="true" />
      <header className="card-head">
        <span className="chip"><ModuleIcon name={module.icon} size={20} /></span>
        <div className="card-titles">
          <h3>{title}</h3>
          {subtitle && <p>{subtitle}</p>}
        </div>
        <div className="card-flags">
          {showHolderFlag && (
            <span className="flag flag-holder" style={{ '--h-hue': holder.hue }} title={holder.pan ? `Holder: ${holder.name} (PAN saved)` : `Holder: ${holder.name}`}>
              <User size={11} /> {holder.name}
            </span>
          )}
          {branchMeta && (
            <span className={`flag flag-branch flag-${branchMeta.id}`} style={{ '--flag-hue': branchMeta.hue }}>
              {branchMeta.id === 'liquid' ? 'Liquid' : branchMeta.id === 'fixed' ? 'Fixed' : branchMeta.short}
            </span>
          )}
          {chip && <span className="flag flag-warn"><CalendarClock size={12} /> {chip}</span>}
          {highApr && <span className="flag flag-danger"><AlertTriangle size={12} /> {apr}% APR</span>}
        </div>
        {canReorder && (
          <button
            type="button"
            className="drag-handle"
            onPointerDown={(e) => onStartDrag?.(item.id, e)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') {
                e.preventDefault();
                onMove?.(item.id, -1);
              } else if (e.key === 'ArrowDown' || e.key === 'ArrowRight') {
                e.preventDefault();
                onMove?.(item.id, 1);
              }
            }}
            aria-label={`Reorder ${title}`}
            title="Drag to rearrange (or use arrow keys)"
            id={`drag-${item.id}`}
          >
            <GripVertical size={17} />
          </button>
        )}
      </header>

      {module.headline && (
        <div className="card-metric">
          <span className="metric-label">
            {module.headline.label}
            {isForeign && <span className="fx-tag">{currency}</span>}
          </span>
          <span className={`metric-value ${module.headline.debt ? 'is-debt' : ''}`}>
            <Sensitive mask="••••••">{formatMoney(headVal ?? 0, currency, { decimals: Number(headVal) % 1 ? 2 : 0 })}</Sensitive>
          </span>
          {isForeign && toNum(headVal) !== 0 && (
            <span className="fx-equiv">
              ≈ <Sensitive mask="••••••">{formatMoney(convertAmount(headVal, currency, baseCurrency, rates), baseCurrency)}</Sensitive>
            </span>
          )}
          {invested !== null && (
            <div className="card-pnl">
              <span className="pnl-invested">
                Invested{' '}
                <b>
                  <Sensitive mask="••••••">{formatMoney(invested, currency, { decimals: invested % 1 ? 2 : 0 })}</Sensitive>
                </b>
              </span>
              {pnl !== null && (
                <span className={`pnl-pill ${pnl >= 0 ? 'is-gain' : 'is-loss'}`}>
                  <Sensitive mask="••••">
                    {pnl >= 0 ? '+' : '−'}
                    {formatMoney(Math.abs(pnl), currency, { decimals: Math.abs(pnl) % 1 ? 2 : 0 })}
                    {pnlPct !== null ? ` (${pnl >= 0 ? '+' : '−'}${Math.abs(pnlPct).toFixed(1)}%)` : ''}
                  </Sensitive>
                </span>
              )}
            </div>
          )}
        </div>
      )}

      {util !== null && (
        <div className="util" title={`${util.toFixed(0)}% of limit used`}>
          <motion.span initial={{ width: 0 }} animate={{ width: `${util}%` }} className={util > 70 ? 'util-hot' : ''} />
        </div>
      )}

      {badgeFields.length > 0 && (
        <div className="pill-row">
          {badgeFields.map((f) => <SecretBadge key={f.key} label={f.label.replace(/ \(.*\)/, '')} value={String(item[f.key])} kind={kindOf(f)} />)}
        </div>
      )}

      <footer className="card-actions">
        {url && (
          <button className="btn btn-primary btn-sm" onClick={() => onLaunch(item)} title={`Open ${hostOf(url)} with the copy drawer`} id={`launch-${item.id}`}>
            <Rocket size={14} /> {item.portalNickname || 'Launch portal'} <ExternalLink size={12} />
          </button>
        )}
        {item.notes && (
          <button type="button" className="note-chip" onClick={() => setOpen((o) => !o)} title={open ? 'Hide additional notes' : 'View additional notes'}>
            <StickyNote size={13} /> Note
          </button>
        )}
        {reorderMode && (
          <div className="reorder-arrows" role="group" aria-label={`Move ${title}`}>
            <button
              type="button"
              className="icon-btn"
              disabled={isFirst}
              onClick={() => onMove?.(item.id, -1)}
              aria-label={`Move ${title} earlier`}
              title="Move earlier"
              id={`move-prev-${item.id}`}
            >
              <ArrowUp size={15} />
            </button>
            <button
              type="button"
              className="icon-btn"
              disabled={isLast}
              onClick={() => onMove?.(item.id, 1)}
              aria-label={`Move ${title} later`}
              title="Move later"
              id={`move-next-${item.id}`}
            >
              <ArrowDown size={15} />
            </button>
          </div>
        )}
        <span className="spacer" />
        <button className="icon-btn" onClick={() => onEdit(item)} aria-label={`Edit ${title}`} id={`edit-${item.id}`}><Pencil size={16} /></button>
        <button className="icon-btn icon-danger" onClick={() => onDelete(item)} aria-label={`Delete ${title}`} id={`delete-${item.id}`}><Trash2 size={16} /></button>
        <button className="icon-btn" onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-label={open ? 'Collapse details' : 'Expand details'} id={`expand-${item.id}`}>
          <motion.span animate={{ rotate: open ? 180 : 0 }} style={{ display: 'flex' }}><ChevronDown size={18} /></motion.span>
        </button>
      </footer>

      <AnimatePresence initial={false}>
        {open && (
          <motion.div className="card-details" initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.28, ease: 'easeInOut' }}>
            <div className="details-grid">
              {(!holder.inferred || holder.pan) && (
                <div className="detail">
                  <span className="detail-label">Holding Person</span>
                  <span className="detail-value">{holder.name}</span>
                </div>
              )}
              {holder.pan && <SecretBadge label="Holder PAN" value={holder.pan} kind="idnum" size="sm" block />}
              {detailFields.length === 0 && holder.inferred && !holder.pan && <p className="muted">No additional details saved.</p>}
              {detailFields.map((f) => <DetailRow key={f.key} field={f} value={item[f.key]} currency={currency} />)}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.article>
  );
}
