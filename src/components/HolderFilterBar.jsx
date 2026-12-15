import { Users } from 'lucide-react';
import Sensitive from './Sensitive.jsx';
import { DEFAULT_HOLDERS } from '../data/schema.js';
import { useVault } from '../state/VaultContext.jsx';
import { useUI } from '../state/UIContext.jsx';

export default function HolderFilterBar({ onManage }) {
  const { vault } = useVault();
  const { holderFilter, setHolderFilter } = useUI();
  const holders = vault?.settings?.holders?.length ? vault.settings.holders : DEFAULT_HOLDERS;
  const active = holderFilter === 'all' || holders.some((h) => h.id === holderFilter) ? holderFilter : 'all';
  const activeProfile = holders.find((h) => h.id === active);

  return (
    <div className="holder-bar" role="group" aria-label="Filter by holding person">
      <span className="holder-bar-label"><Users size={14} /> Holder</span>
      <div className="holder-pills">
        <button
          type="button"
          className={`holder-pill ${active === 'all' ? 'is-active' : ''}`}
          onClick={() => setHolderFilter('all')}
          id="holder-filter-all"
        >
          All (Family)
        </button>
        {holders.map((h) => (
          <button
            key={h.id}
            type="button"
            className={`holder-pill ${active === h.id ? 'is-active' : ''}`}
            style={{ '--h-hue': h.hue ?? 188 }}
            onClick={() => setHolderFilter(h.id)}
            id={`holder-filter-${h.id}`}
          >
            <span className="holder-dot" />
            <span>{h.name}</span>
          </button>
        ))}
      </div>
      {activeProfile?.pan && (
        <span className="holder-pan-tag">
          PAN: <Sensitive mask="••••••••••">{activeProfile.pan}</Sensitive>
        </span>
      )}
      {onManage && (
        <button type="button" className="holder-manage-link" onClick={onManage}>
          Manage PANs
        </button>
      )}
    </div>
  );
}
