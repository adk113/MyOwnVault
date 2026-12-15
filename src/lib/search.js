import { MODULES, SECRET_TYPES, resolveHolder } from '../data/schema.js';

/**
 * Pure offline global search across all 10 vault categories.
 * Intentionally NEVER searches passwords, PINs, CVVs, or TOTP secrets.
 */
const SAFE_SECRET_SEARCH_KEYS = new Set(['userId', 'netUserId', 'policyNumber', 'accountRef']);

export function searchVault(vault, rawQuery, limit = 30) {
  const q = String(rawQuery || '').trim().toLowerCase();
  if (!q || !vault?.items) return [];
  const holders = vault.settings?.holders;
  const results = [];

  for (const mod of MODULES) {
    const list = vault.items[mod.id] || [];
    const searchableFields = mod.fields.filter(
      (f) => !f.virtual && f.type !== 'file' && (!SECRET_TYPES.has(f.type) || SAFE_SECRET_SEARCH_KEYS.has(f.key)),
    );

    for (const item of list) {
      const title = String(item[mod.titleKey] || '');
      const subtitle = String(item[mod.subtitleKey] || '');
      const holder = resolveHolder(item, holders);

      let score = 0;
      let matchHint = '';

      if (title.toLowerCase().includes(q)) {
        score = title.toLowerCase().startsWith(q) ? 100 : 85;
      } else if (subtitle.toLowerCase().includes(q)) {
        score = 70;
      } else if (holder.name.toLowerCase().includes(q) || (holder.pan && holder.pan.toLowerCase().includes(q))) {
        score = 60;
        matchHint = `Holder: ${holder.name}`;
      } else {
        for (const f of searchableFields) {
          const val = item[f.key];
          if (val === undefined || val === null || val === '') continue;
          const str = String(val);
          if (str.toLowerCase().includes(q)) {
            score = 50;
            matchHint = f.sensitive || SAFE_SECRET_SEARCH_KEYS.has(f.key) ? `Matches ${f.label}` : `${f.label}: ${str.slice(0, 48)}`;
            break;
          }
        }
      }

      if (score > 0) {
        results.push({
          module: mod,
          item,
          title: title || 'Untitled',
          subtitle,
          holder,
          matchHint,
          score,
        });
      }
    }
  }

  return results.sort((a, b) => b.score - a.score).slice(0, limit);
}
