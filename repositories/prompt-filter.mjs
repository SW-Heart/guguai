import { sql } from '../lib/db.mjs';

const at = () => new Date().toISOString();

/** Adds a word, or notes that it was met again; true only when it is new. A word switched off stays off. */
export function addPromptFilterWord({ term, scope, source }) {
  const now = at();
  const added = sql(`INSERT INTO prompt_filter_words(term,scope,source,enabled,seen_count,created_at,last_seen_at) VALUES(:term,:scope,:source,1,1,:now,:now)
    ON CONFLICT(term,scope) DO NOTHING`).run({ term, scope, source, now }).changes > 0;
  if (!added) sql('UPDATE prompt_filter_words SET seen_count = seen_count + 1, last_seen_at = :now WHERE term = :term AND scope = :scope').run({ term, scope, now });
  return added;
}

export function listPromptFilterWords() {
  return sql(`SELECT term, scope, source, enabled, seen_count AS seenCount, created_at AS createdAt, last_seen_at AS lastSeenAt
    FROM prompt_filter_words ORDER BY last_seen_at DESC, term, scope`).all().map(row => ({ ...row, enabled:Boolean(row.enabled) }));
}

export const setPromptFilterWordEnabled = ({ term, scope, enabled }) =>
  sql('UPDATE prompt_filter_words SET enabled = :enabled WHERE term = :term AND scope = :scope').run({ term, scope, enabled:enabled ? 1 : 0 }).changes > 0;
