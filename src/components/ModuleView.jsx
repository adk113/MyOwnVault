import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { ArrowUpDown, Check, Plus, Search, Upload } from 'lucide-react';
import ItemCard from './ItemCard.jsx';
import ItemSheet from './ItemSheet.jsx';
import AssistDrawer from './AssistDrawer.jsx';
import FolderLoginSheet from './FolderLoginSheet.jsx';
import HolderFilterBar from './HolderFilterBar.jsx';
import { FolderGrid, HoldingsTable, PortfolioSummaryBar, PortfolioToolbar } from './HoldingsView.jsx';
import Sensitive from './Sensitive.jsx';
import { Modal } from './ui.jsx';
import { ModuleIcon } from './Icons.jsx';
import { itemInvestedValue, resolveHolder } from '../data/schema.js';
import { convertAmount, formatMoney, safeUrl } from '../lib/format.js';
import { computePortfolioSummary, groupHoldingsIntoFolders } from '../lib/folders.js';
import { moveIdByDelta, moveIdToTarget, reorderByIds, reorderSubsetByIds } from '../lib/reorder.js';
import { useVault } from '../state/VaultContext.jsx';
import { useUI } from '../state/UIContext.jsx';

const ImportDialog = lazy(() => import('./ImportDialog.jsx'));
const EMPTY = [];

export default function ModuleView({ module, focusItemId, onClearFocus }) {
  const { vault, deleteItem, reorderItems, bulkUpsertItems, updateSettings } = useVault();
  const { toast, holderFilter } = useUI();
  const [query, setQuery] = useState('');
  const [editing, setEditing] = useState(null); // {item|null}
  const [editingFolderLogin, setEditingFolderLogin] = useState(null);
  const [confirm, setConfirm] = useState(null);
  const [assist, setAssist] = useState(null);
  const [importOpen, setImportOpen] = useState(false);
  const [reorderMode, setReorderMode] = useState(false);
  const [draggingId, setDraggingId] = useState(null);
  const [dragOrder, setDragOrder] = useState(null);
  const [branch, setBranch] = useState('all');
  const [userViewMode, setUserViewMode] = useState(null); // null (auto) | 'folders' | 'table' | 'tiles'
  const [openFolderKey, setOpenFolderKey] = useState(null);
  const [folderLayout, setFolderLayout] = useState('table'); // 'table' | 'tiles'
  const [sortBy, setSortBy] = useState('value');
  const dragCleanupRef = useRef(null);

  const items = vault.items[module.id] ?? EMPTY;
  const isPortfolioModule = module.id === 'equities' || module.id === 'mutual';
  const baseCurrency = vault.settings?.currency || 'INR';
  const rates = vault.settings?.exchangeRates;
  const folderProfiles = vault.settings?.folderProfiles;
  const holders = vault.settings?.holders;
  const activeHolder = holderFilter === 'all' || (holders || []).some((h) => h.id === holderFilter) ? holderFilter : 'all';
  const holderScopedItems = useMemo(
    () => (activeHolder === 'all' ? items : items.filter((it) => resolveHolder(it, holders).id === activeHolder)),
    [activeHolder, items, holders],
  );
  const hasBranches = Array.isArray(module.branches) && module.branches.length > 0 && typeof module.branchOf === 'function';
  const branchKey = useMemo(() => module.fields.find((f) => f.type === 'segmented')?.key, [module]);
  const branchStats = useMemo(() => {
    if (!hasBranches) return null;
    const stats = Object.fromEntries(module.branches.map((b) => [b.id, { count: 0, total: 0 }]));
    for (const it of holderScopedItems) {
      const bid = module.branchOf(it);
      if (stats[bid]) {
        stats[bid].count += 1;
        stats[bid].total += convertAmount(it[module.valueKey], it.currency, baseCurrency, rates);
      }
    }
    return stats;
  }, [hasBranches, holderScopedItems, module, baseCurrency, rates]);

  const branchItems = useMemo(
    () => (hasBranches && branch !== 'all' ? holderScopedItems.filter((it) => module.branchOf(it) === branch) : holderScopedItems),
    [hasBranches, branch, holderScopedItems, module],
  );
  const total = branchItems.reduce((a, it) => a + convertAmount(it[module.valueKey], it.currency, baseCurrency, rates), 0);
  const allTotal = holderScopedItems.reduce((a, it) => a + convertAmount(it[module.valueKey], it.currency, baseCurrency, rates), 0);
  const totalInvested = useMemo(() => {
    if (module.id !== 'mutual' && module.id !== 'equities') return null;
    let sumInv = 0;
    let countInv = 0;
    for (const it of branchItems) {
      const inv = itemInvestedValue(module.id, it);
      if (inv !== null) {
        sumInv += convertAmount(inv, it.currency, baseCurrency, rates);
        countInv++;
      }
    }
    return countInv > 0 ? Math.round(sumInv * 100) / 100 : null;
  }, [module.id, branchItems, baseCurrency, rates]);
  const totalPnl = totalInvested !== null ? total - totalInvested : null;
  const totalPnlPct = totalPnl !== null && totalInvested > 0 ? (totalPnl / totalInvested) * 100 : null;
  const isSubsetView = activeHolder !== 'all' || (hasBranches && branch !== 'all');

  useEffect(() => () => dragCleanupRef.current?.(), []);

  useEffect(() => {
    if (!focusItemId) return undefined;
    const t = setTimeout(() => {
      const el = document.querySelector(`[data-card-id="${focusItemId}"]`);
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        el.classList.add('is-focused');
        setTimeout(() => {
          el.classList.remove('is-focused');
          onClearFocus?.();
        }, 2000);
      } else {
        onClearFocus?.();
      }
    }, 180);
    return () => clearTimeout(t);
  }, [focusItemId, onClearFocus]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return branchItems;
    return branchItems.filter((it) => {
      const h = resolveHolder(it, holders);
      return [it[module.titleKey], it[module.subtitleKey], it.institution, it.portfolioGroup, it.service, it.userId, it.portalNickname, it.portalUrl, it.recovery, it.notes, h.name, h.pan].some((v) =>
        String(v || '').toLowerCase().includes(q),
      );
    });
  }, [branchItems, query, module, holders]);

  const folders = useMemo(
    () => (isPortfolioModule ? groupHoldingsIntoFolders(module.id, filtered, holders, baseCurrency, rates, folderProfiles) : EMPTY),
    [isPortfolioModule, module.id, filtered, holders, baseCurrency, rates, folderProfiles],
  );
  const portfolioSummary = useMemo(
    () => (isPortfolioModule ? computePortfolioSummary(module.id, branchItems, baseCurrency, rates) : null),
    [isPortfolioModule, module.id, branchItems, baseCurrency, rates],
  );
  const effectiveViewMode = isPortfolioModule
    ? (userViewMode ?? (focusItemId ? 'table' : branchItems.length >= 4 ? 'folders' : 'tiles'))
    : 'tiles';
  const activeFolder =
    isPortfolioModule && effectiveViewMode === 'folders' && openFolderKey
      ? folders.find((f) => f.key === openFolderKey) || null
      : null;

  const visibleItemsForTiles = activeFolder ? activeFolder.items : filtered;
  const isTileView = !isPortfolioModule || effectiveViewMode === 'tiles' || (!!activeFolder && folderLayout === 'tiles');
  const effectiveCanReorder = isTileView && visibleItemsForTiles.length > 1 && !query.trim();
  const effectiveReorderMode = reorderMode && effectiveCanReorder;

  const displayItems = useMemo(
    () => (dragOrder ? reorderByIds(visibleItemsForTiles, dragOrder) : visibleItemsForTiles),
    [dragOrder, visibleItemsForTiles],
  );

  const commitOrder = useCallback(
    (orderedVisibleIds) => {
      if (isSubsetView || activeFolder) {
        const mergedFull = reorderSubsetByIds(items, orderedVisibleIds).map((it) => it.id);
        reorderItems(module.id, mergedFull);
      } else {
        reorderItems(module.id, orderedVisibleIds);
      }
    },
    [isSubsetView, activeFolder, items, module.id, reorderItems],
  );

  const moveCard = useCallback(
    (id, delta) => {
      if (!effectiveCanReorder) return;
      const ids = visibleItemsForTiles.map((it) => it.id);
      const next = moveIdByDelta(ids, id, delta);
      if (next !== ids) commitOrder(next);
    },
    [effectiveCanReorder, visibleItemsForTiles, commitOrder],
  );

  const startDrag = useCallback(
    (id, e) => {
      if (!effectiveCanReorder || e.button > 0) return;
      e.preventDefault();
      dragCleanupRef.current?.();

      const startOrder = visibleItemsForTiles.map((it) => it.id);
      let currentOrder = startOrder;
      let lastSwap = { targetId: null, at: 0 };
      let pointerY = e.clientY;
      let rafId = 0;

      setDraggingId(id);
      setDragOrder(startOrder);
      document.body.classList.add('is-reordering-drag');

      const scroller = document.querySelector('.content');
      const stepScroll = () => {
        const edge = 72;
        const vh = window.innerHeight;
        let delta = 0;
        if (pointerY < edge) delta = -Math.ceil(((edge - pointerY) / edge) * 14);
        else if (pointerY > vh - edge) delta = Math.ceil(((pointerY - (vh - edge)) / edge) * 14);
        if (delta !== 0) {
          if (scroller && scroller.scrollHeight > scroller.clientHeight) scroller.scrollTop += delta;
          else window.scrollBy(0, delta);
        }
        rafId = requestAnimationFrame(stepScroll);
      };
      rafId = requestAnimationFrame(stepScroll);

      const onMove = (ev) => {
        pointerY = ev.clientY;
        const el = document.elementFromPoint(ev.clientX, ev.clientY)?.closest?.('[data-card-id]');
        const targetId = el?.getAttribute('data-card-id');
        if (!targetId || targetId === id) return;
        const now = Date.now();
        if (lastSwap.targetId === targetId && now - lastSwap.at < 180) return;
        const next = moveIdToTarget(currentOrder, id, targetId);
        if (next !== currentOrder) {
          currentOrder = next;
          lastSwap = { targetId, at: now };
          setDragOrder(next);
        }
      };

      const finish = (commitChanges) => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onCancel);
        cancelAnimationFrame(rafId);
        document.body.classList.remove('is-reordering-drag');
        dragCleanupRef.current = null;
        setDraggingId(null);
        setDragOrder(null);
        if (commitChanges && currentOrder.some((cid, idx) => cid !== startOrder[idx])) {
          commitOrder(currentOrder);
          toast('Order updated');
        }
      };

      const onUp = () => finish(true);
      const onCancel = () => finish(false);

      dragCleanupRef.current = () => finish(false);
      window.addEventListener('pointermove', onMove, { passive: true });
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onCancel);
    },
    [effectiveCanReorder, visibleItemsForTiles, commitOrder, toast],
  );

  const launch = (item) => {
    const url = safeUrl(item.portalUrl);
    if (!url) return toast('This entry has no valid portal link', 'danger');
    window.open(url, '_blank', 'noopener,noreferrer');
    setAssist(item);
  };

  const launchFolder = (folder) => {
    const prof = folder.profile;
    const url = safeUrl(prof?.portalUrl || folder.portalItem?.portalUrl);
    if (!url) return toast('Add a portal URL in Folder Login first', 'danger');
    window.open(url, '_blank', 'noopener,noreferrer');
    setAssist({
      ...(folder.portalItem || {}),
      ...(prof || {}),
      [module.titleKey]: folder.label,
      portalNickname: prof?.portalNickname || folder.portalItem?.portalNickname || folder.label,
      portalUrl: url,
    });
  };

  const saveFolderLogin = (profileKey, data) => {
    const next = { ...(vault.settings?.folderProfiles || {}) };
    if (data) next[profileKey] = data;
    else delete next[profileKey];
    updateSettings({ folderProfiles: next });
  };

  return (
    <div className="module" style={{ '--hue': module.hue }}>
      <div className="module-head">
        <span className="chip chip-lg"><ModuleIcon name={module.icon} size={26} /></span>
        <div className="module-titles">
          <h1>{module.label}</h1>
          <p>
            {module.isNonFinancial ? (
              <>
                {branchItems.length} {branchItems.length === 1 ? 'account' : 'accounts'} saved · Separate from Portfolio
              </>
            ) : (
              <>
                {branchItems.length} {branchItems.length === 1 ? 'entry' : 'entries'} ·{' '}
                <b><Sensitive>{formatMoney(total, vault.settings.currency)}</Sensitive></b> {module.isLiability ? 'owed' : 'total value'}
                {totalInvested !== null && (
                  <>
                    {' '}· Invested <b><Sensitive>{formatMoney(totalInvested, vault.settings.currency)}</Sensitive></b>{' '}
                    <span className={`pnl-pill ${totalPnl >= 0 ? 'is-gain' : 'is-loss'}`}>
                      <Sensitive mask="••••">
                        {totalPnl >= 0 ? '+' : '−'}
                        {formatMoney(Math.abs(totalPnl), vault.settings.currency, { decimals: Math.abs(totalPnl) % 1 ? 2 : 0 })}
                        {totalPnlPct !== null ? ` (${totalPnl >= 0 ? '+' : '−'}${Math.abs(totalPnlPct).toFixed(1)}%)` : ''}
                      </Sensitive>
                    </span>
                  </>
                )}
              </>
            )}
          </p>
        </div>
        <div className="module-tools">
          {(items.length > 3 || (module.isNonFinancial && items.length > 1)) && (
            <div className="search">
              <Search size={15} />
              <input placeholder="Search…" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search entries" id="module-search" />
            </div>
          )}
          {effectiveCanReorder && (
            <button
              type="button"
              className={`btn ${effectiveReorderMode ? 'btn-primary' : 'btn-soft'}`}
              onClick={() => setReorderMode((r) => !r)}
              aria-pressed={effectiveReorderMode}
              id="toggle-reorder"
            >
              {effectiveReorderMode ? <><Check size={16} /> Done</> : <><ArrowUpDown size={16} /> Reorder</>}
            </button>
          )}
          {!module.isNonFinancial && (
            <button
              type="button"
              className="btn btn-soft"
              onClick={() => setImportOpen(true)}
              title={`Import ${module.short} from Excel (.xlsx) or CSV (.csv)`}
              id="open-import"
            >
              <Upload size={16} /> Import
            </button>
          )}
          <motion.button className="btn btn-primary" whileTap={{ scale: 0.95 }} whileHover={{ scale: 1.03 }} onClick={() => setEditing({ item: null })} id="add-entry">
            <Plus size={16} /> Add {module.singular}
          </motion.button>
        </div>
      </div>

      <HolderFilterBar />

      {hasBranches && (
        <div className="branch-tabs" role="tablist" aria-label={`${module.short} categories`}>
          <button
            type="button"
            role="tab"
            aria-selected={branch === 'all'}
            className={`branch-tab ${branch === 'all' ? 'is-active' : ''}`}
            onClick={() => setBranch('all')}
            id="branch-all"
          >
            <span className="branch-tab-name">All {module.isNonFinancial ? 'Accounts' : 'Assets'} <em>{holderScopedItems.length}</em></span>
            {!module.isNonFinancial && <small><Sensitive>{formatMoney(allTotal, vault.settings.currency)}</Sensitive></small>}
          </button>
          {module.branches.map((b) => {
            const st = branchStats[b.id];
            return (
              <button
                key={b.id}
                type="button"
                role="tab"
                aria-selected={branch === b.id}
                className={`branch-tab ${branch === b.id ? 'is-active' : ''}`}
                style={{ '--hue': b.hue }}
                onClick={() => setBranch(b.id)}
                id={`branch-${b.id}`}
              >
                <span className="branch-tab-name">{b.short} <em>{st.count}</em></span>
                {!module.isNonFinancial && <small><Sensitive>{formatMoney(st.total, vault.settings.currency)}</Sensitive></small>}
              </button>
            );
          })}
        </div>
      )}

      {isPortfolioModule && branchItems.length > 0 && (
        <>
          {!activeFolder && portfolioSummary && (
            <PortfolioSummaryBar
              summary={portfolioSummary}
              folderCount={folders.length}
              module={module}
              currency={vault.settings.currency}
            />
          )}
          <PortfolioToolbar
            viewMode={activeFolder ? folderLayout : effectiveViewMode}
            onChangeView={(m) => {
              if (activeFolder) {
                setFolderLayout(m);
              } else {
                setUserViewMode(m);
                if (m !== 'folders') setOpenFolderKey(null);
              }
            }}
            sortBy={sortBy}
            onChangeSort={setSortBy}
            activeFolder={activeFolder}
            onBackToFolders={() => setOpenFolderKey(null)}
            onAddToFolder={() => setEditing({ item: null })}
            onImportToFolder={() => setImportOpen(true)}
            onEditFolderLogin={(f) => setEditingFolderLogin(f)}
            onLaunchFolder={launchFolder}
            module={module}
            currency={baseCurrency}
            rates={rates}
          />
        </>
      )}

      {effectiveReorderMode && (
        <div className="reorder-banner" role="status">
          <ArrowUpDown size={15} />
          <span>Drag any tile by its grip handle or tap the arrows to rearrange. Order saves automatically.</span>
        </div>
      )}

      {branchItems.length === 0 ? (
        <motion.div className="empty" initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }}>
          <span className="chip chip-xl"><ModuleIcon name={module.icon} size={34} /></span>
          <h3>
            {hasBranches && branch !== 'all'
              ? `No ${module.branches.find((b) => b.id === branch)?.label.toLowerCase()} yet`
              : `No ${module.short.toLowerCase()} yet`}
          </h3>
          <p>{module.guide.intro}</p>
          <button className="btn btn-primary" onClick={() => setEditing({ item: null })}>
            <Plus size={16} /> Add{' '}
            {hasBranches && branch !== 'all'
              ? module.branches.find((b) => b.id === branch)?.label.replace(/s$/, '')
              : `your first ${module.singular.toLowerCase()}`}
          </button>
        </motion.div>
      ) : isPortfolioModule && effectiveViewMode === 'folders' && !activeFolder ? (
        folders.length === 0 ? (
          <p className="muted">No entries match “{query}”.</p>
        ) : (
          <FolderGrid
            folders={folders}
            module={module}
            currency={baseCurrency}
            onOpenFolder={(k) => setOpenFolderKey(k)}
            onEditFolderLogin={(f) => setEditingFolderLogin(f)}
            onLaunchFolder={launchFolder}
          />
        )
      ) : isPortfolioModule && ((effectiveViewMode === 'table') || (activeFolder && folderLayout !== 'tiles')) ? (
        displayItems.length === 0 ? (
          <p className="muted">No entries match “{query}”.</p>
        ) : (
          <HoldingsTable
            module={module}
            items={displayItems}
            currency={baseCurrency}
            rates={rates}
            holders={holders}
            sortBy={sortBy}
            showFolderCol={!activeFolder}
            onEdit={(item) => setEditing({ item })}
            onDelete={setConfirm}
            onLaunch={launch}
          />
        )
      ) : (
        <motion.div layout className="deck">
          <AnimatePresence mode="popLayout">
            {displayItems.map((it, i) => (
              <ItemCard
                key={it.id}
                module={module}
                item={it}
                index={i}
                canReorder={effectiveCanReorder}
                reorderMode={effectiveReorderMode}
                isDragging={draggingId === it.id}
                isFirst={i === 0}
                isLast={i === displayItems.length - 1}
                onStartDrag={startDrag}
                onMove={moveCard}
                onEdit={(item) => setEditing({ item })}
                onDelete={setConfirm}
                onLaunch={launch}
              />
            ))}
          </AnimatePresence>
          {displayItems.length === 0 && <p className="muted">No entries match “{query}”.</p>}
        </motion.div>
      )}

      {editing && (
        <ItemSheet
          key={editing.item?.id || `new-${branch}-${activeHolder}-${openFolderKey || ''}`}
          module={module}
          item={editing.item}
          initialDraft={{
            ...(activeHolder !== 'all' ? { holderId: activeHolder } : {}),
            ...(hasBranches && branch !== 'all' && branchKey ? { [branchKey]: branch } : {}),
            ...(activeFolder
              ? {
                  ...(activeFolder.explicitGroup || activeFolder.label ? { portfolioGroup: activeFolder.label } : {}),
                  ...(activeFolder.institution ? { institution: activeFolder.institution } : {}),
                  ...(!activeFolder.holder.inferred && activeFolder.holder.id !== 'custom' ? { holderId: activeFolder.holder.id } : {}),
                }
              : {}),
          }}
          onClose={() => setEditing(null)}
        />
      )}
      <AssistDrawer module={module} item={assist} onClose={() => setAssist(null)} />

      {editingFolderLogin && (
        <FolderLoginSheet
          key={editingFolderLogin.profileKey}
          folder={editingFolderLogin}
          module={module}
          onSave={(data) => saveFolderLogin(editingFolderLogin.profileKey, data)}
          onRemove={() => saveFolderLogin(editingFolderLogin.profileKey, null)}
          onClose={() => setEditingFolderLogin(null)}
        />
      )}

      {importOpen && (
        <Suspense fallback={null}>
          <ImportDialog
            open
            module={module}
            existingItems={items}
            currency={vault.settings.currency}
            holders={vault.settings?.holders}
            contextLabel={activeFolder?.label}
            defaultPatch={
              activeFolder
                ? {
                    portfolioGroup: activeFolder.label,
                    ...(activeFolder.institution ? { institution: activeFolder.institution } : {}),
                    ...(!activeFolder.holder.inferred && activeFolder.holder.id !== 'custom' ? { holderId: activeFolder.holder.id } : {}),
                  }
                : activeHolder !== 'all'
                  ? { holderId: activeHolder }
                  : null
            }
            onClose={() => setImportOpen(false)}
            onApply={(nextList, stats) => {
              bulkUpsertItems(module.id, nextList);
              setImportOpen(false);
              const parts = [];
              if (stats.added > 0) parts.push(`${stats.added} added`);
              if (stats.updated > 0) parts.push(`${stats.updated} updated`);
              toast(`Import complete · ${parts.join(', ')}`);
            }}
          />
        </Suspense>
      )}

      <Modal
        open={!!confirm}
        onClose={() => setConfirm(null)}
        title="Delete this entry?"
        tone="danger"
        footer={
          <>
            <button className="btn btn-ghost" onClick={() => setConfirm(null)}>Keep it</button>
            <button
              className="btn btn-danger"
              id="confirm-delete"
              onClick={() => {
                deleteItem(module.id, confirm.id);
                toast('Entry deleted · restore from Rollback Snapshots if needed');
                setConfirm(null);
              }}
            >
              Delete permanently
            </button>
          </>
        }
      >
        <p>
          <b>{confirm?.[module.titleKey] || 'This entry'}</b> will be removed from your vault. A rolling snapshot of the previous state is kept in Settings → Rollback Snapshots.
        </p>
      </Modal>
    </div>
  );
}
