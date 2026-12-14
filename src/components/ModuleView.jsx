import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { ArrowUpDown, Check, Plus, Search } from 'lucide-react';
import ItemCard from './ItemCard.jsx';
import ItemSheet from './ItemSheet.jsx';
import AssistDrawer from './AssistDrawer.jsx';
import Sensitive from './Sensitive.jsx';
import { Modal } from './ui.jsx';
import { ModuleIcon } from './Icons.jsx';
import { formatMoney, safeUrl, toNum } from '../lib/format.js';
import { moveIdByDelta, moveIdToTarget, reorderByIds } from '../lib/reorder.js';
import { useVault } from '../state/VaultContext.jsx';
import { useUI } from '../state/UIContext.jsx';

export default function ModuleView({ module }) {
  const { vault, deleteItem, reorderItems } = useVault();
  const { toast } = useUI();
  const [query, setQuery] = useState('');
  const [editing, setEditing] = useState(null); // {item|null}
  const [confirm, setConfirm] = useState(null);
  const [assist, setAssist] = useState(null);
  const [reorderMode, setReorderMode] = useState(false);
  const [draggingId, setDraggingId] = useState(null);
  const [dragOrder, setDragOrder] = useState(null);
  const dragCleanupRef = useRef(null);

  const items = vault.items[module.id];
  const total = items.reduce((a, it) => a + toNum(it[module.valueKey]), 0);
  const canReorder = items.length > 1 && !query.trim();
  const activeReorderMode = reorderMode && canReorder;

  useEffect(() => () => dragCleanupRef.current?.(), []);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items;
    return items.filter((it) => [it[module.titleKey], it[module.subtitleKey], it.institution, it.portalNickname, it.notes].some((v) => String(v || '').toLowerCase().includes(q)));
  }, [items, query, module]);

  const displayItems = useMemo(
    () => (dragOrder ? reorderByIds(items, dragOrder) : filtered),
    [dragOrder, items, filtered],
  );

  const moveCard = useCallback(
    (id, delta) => {
      if (!canReorder) return;
      const ids = items.map((it) => it.id);
      const next = moveIdByDelta(ids, id, delta);
      if (next !== ids) reorderItems(module.id, next);
    },
    [canReorder, items, module.id, reorderItems],
  );

  const startDrag = useCallback(
    (id, e) => {
      if (!canReorder || e.button > 0) return;
      e.preventDefault();
      dragCleanupRef.current?.();

      const startOrder = items.map((it) => it.id);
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
          reorderItems(module.id, currentOrder);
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
    [canReorder, items, module.id, reorderItems, toast],
  );

  const launch = (item) => {
    const url = safeUrl(item.portalUrl);
    if (!url) return toast('This entry has no valid portal link', 'danger');
    window.open(url, '_blank', 'noopener,noreferrer');
    setAssist(item);
  };

  return (
    <div className="module" style={{ '--hue': module.hue }}>
      <div className="module-head">
        <span className="chip chip-lg"><ModuleIcon name={module.icon} size={26} /></span>
        <div className="module-titles">
          <h1>{module.label}</h1>
          <p>
            {items.length} {items.length === 1 ? 'entry' : 'entries'} ·{' '}
            <b><Sensitive>{formatMoney(total, vault.settings.currency)}</Sensitive></b> {module.isLiability ? 'owed' : 'total value'}
          </p>
        </div>
        <div className="module-tools">
          {items.length > 3 && (
            <div className="search">
              <Search size={15} />
              <input placeholder="Search…" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search entries" id="module-search" />
            </div>
          )}
          {canReorder && (
            <button
              type="button"
              className={`btn ${activeReorderMode ? 'btn-primary' : 'btn-soft'}`}
              onClick={() => setReorderMode((r) => !r)}
              aria-pressed={activeReorderMode}
              id="toggle-reorder"
            >
              {activeReorderMode ? <><Check size={16} /> Done</> : <><ArrowUpDown size={16} /> Reorder</>}
            </button>
          )}
          <motion.button className="btn btn-primary" whileTap={{ scale: 0.95 }} whileHover={{ scale: 1.03 }} onClick={() => setEditing({ item: null })} id="add-entry">
            <Plus size={16} /> Add {module.singular}
          </motion.button>
        </div>
      </div>

      {activeReorderMode && (
        <div className="reorder-banner" role="status">
          <ArrowUpDown size={15} />
          <span>Drag any tile by its grip handle or tap the arrows to rearrange. Order saves automatically.</span>
        </div>
      )}

      {items.length === 0 ? (
        <motion.div className="empty" initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }}>
          <span className="chip chip-xl"><ModuleIcon name={module.icon} size={34} /></span>
          <h3>No {module.short.toLowerCase()} yet</h3>
          <p>{module.guide.intro}</p>
          <button className="btn btn-primary" onClick={() => setEditing({ item: null })}><Plus size={16} /> Add your first {module.singular.toLowerCase()}</button>
        </motion.div>
      ) : (
        <motion.div layout className="deck">
          <AnimatePresence mode="popLayout">
            {displayItems.map((it, i) => (
              <ItemCard
                key={it.id}
                module={module}
                item={it}
                index={i}
                canReorder={canReorder}
                reorderMode={activeReorderMode}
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

      {editing && <ItemSheet key={editing.item?.id || 'new'} module={module} item={editing.item} onClose={() => setEditing(null)} />}
      <AssistDrawer module={module} item={assist} onClose={() => setAssist(null)} />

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
