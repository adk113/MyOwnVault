/**
 * Pure list-reordering helpers used for rearranging entry tiles in any category.
 * Always preserves every existing item defensively so entries can never be lost.
 */

export function reorderByIds(list, orderedIds) {
  if (!Array.isArray(list) || list.length <= 1 || !Array.isArray(orderedIds)) return list || [];
  const map = new Map(list.map((it) => [it.id, it]));
  const seen = new Set();
  const next = [];
  for (const id of orderedIds) {
    const it = map.get(id);
    if (it && !seen.has(id)) {
      next.push(it);
      seen.add(id);
    }
  }
  for (const it of list) {
    if (!seen.has(it.id)) next.push(it);
  }
  return next;
}

export function reorderSubsetByIds(list, subsetOrderedIds) {
  if (!Array.isArray(list) || list.length <= 1 || !Array.isArray(subsetOrderedIds) || subsetOrderedIds.length === 0) {
    return list || [];
  }
  const subsetSet = new Set(subsetOrderedIds);
  const map = new Map(list.map((it) => [it.id, it]));
  const orderedSubset = [];
  const seen = new Set();
  for (const id of subsetOrderedIds) {
    const it = map.get(id);
    if (it && !seen.has(id)) {
      orderedSubset.push(it);
      seen.add(id);
    }
  }
  let idx = 0;
  return list.map((it) => (subsetSet.has(it.id) && idx < orderedSubset.length ? orderedSubset[idx++] : it));
}

export function moveIdToTarget(ids, fromId, toId) {
  if (!Array.isArray(ids) || fromId === toId) return ids;
  const from = ids.indexOf(fromId);
  const to = ids.indexOf(toId);
  if (from < 0 || to < 0 || from === to) return ids;
  const next = [...ids];
  const [moved] = next.splice(from, 1);
  next.splice(to, 0, moved);
  return next;
}

export function moveIdByDelta(ids, id, delta) {
  if (!Array.isArray(ids) || !delta) return ids;
  const from = ids.indexOf(id);
  if (from < 0) return ids;
  const to = Math.max(0, Math.min(ids.length - 1, from + delta));
  if (to === from) return ids;
  const next = [...ids];
  const [moved] = next.splice(from, 1);
  next.splice(to, 0, moved);
  return next;
}
