import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, Search, User, X } from 'lucide-react';
import { Modal } from './ui.jsx';
import Sensitive from './Sensitive.jsx';
import { ModuleIcon } from './Icons.jsx';
import { searchVault } from '../lib/search.js';
import { formatMoney, itemCurrencyOf } from '../lib/format.js';
import { useVault } from '../state/VaultContext.jsx';

export default function GlobalSearchModal({ open, onClose, onSelect }) {
  const { vault } = useVault();
  const [query, setQuery] = useState('');
  const inputRef = useRef(null);
  const currency = vault?.settings?.currency || 'INR';

  useEffect(() => {
    if (open) {
      const t = setTimeout(() => inputRef.current?.focus(), 40);
      return () => clearTimeout(t);
    }
    return undefined;
  }, [open]);

  const results = useMemo(() => searchVault(vault, query), [vault, query]);

  return (
    <Modal open={open} onClose={onClose} width={640} title="Search Vault">
      <div className="gsearch-box">
        <Search size={17} />
        <input
          ref={inputRef}
          id="global-search-input"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search bank, card, mutual fund, policy, DigiLocker, holder, PAN, notes…"
          aria-label="Search across all vault categories"
        />
        {query && (
          <button type="button" className="mini-btn" onClick={() => setQuery('')} aria-label="Clear search">
            <X size={15} />
          </button>
        )}
      </div>

      {!query.trim() ? (
        <p className="muted small gsearch-empty">
          Type anything to search across all 10 categories (Banking, Cards, Mutual Funds, Equities, Assets, Insurance, Logins &amp; PINs). Raw passwords &amp; PINs are never indexed.
        </p>
      ) : results.length === 0 ? (
        <p className="muted small gsearch-empty">No matching entries found for “{query}”.</p>
      ) : (
        <ul className="gsearch-list">
          {results.map((r) => {
            const headVal = r.module.headline ? r.item[r.module.headline.key] : null;
            return (
              <li key={`${r.module.id}:${r.item.id}`}>
                <button
                  type="button"
                  className="gsearch-item"
                  style={{ '--hue': r.module.hue }}
                  onClick={() => {
                    onSelect(r.module.id, r.item.id);
                    onClose();
                  }}
                >
                  <span className="chip chip-sm"><ModuleIcon name={r.module.icon} size={16} /></span>
                  <div className="gsearch-meta">
                    <div className="gsearch-top">
                      <b>{r.title}</b>
                      <span className="gsearch-mod">{r.module.short}</span>
                      {!r.holder.inferred && (
                        <span className="flag flag-holder" style={{ '--h-hue': r.holder.hue }}>
                          <User size={10} /> {r.holder.name}
                        </span>
                      )}
                    </div>
                    <small>
                      {r.subtitle}
                      {r.subtitle && r.matchHint ? ' · ' : ''}
                      {r.matchHint}
                    </small>
                  </div>
                  {r.module.headline && headVal != null && (
                    <span className={`gsearch-val ${r.module.headline.debt ? 'is-debt' : ''}`}>
                      <Sensitive mask="••••">{formatMoney(headVal, itemCurrencyOf(r.item, currency), { decimals: Number(headVal) % 1 ? 2 : 0 })}</Sensitive>
                    </span>
                  )}
                  <ArrowRight size={15} className="gsearch-go" />
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </Modal>
  );
}
