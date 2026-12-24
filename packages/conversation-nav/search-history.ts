// Remembering search terms: pure, used by the page and by the server's search-history store.

import { SEARCH_HISTORY_LIMIT, SEARCH_QUERY_MAX, type SearchTerm } from "./contract.ts";
import { cleanQuery, normalized } from "./model.ts";

// The cleaned query as stored: trimmed and inner whitespace collapsed to one space. Shared with search matching.
export { cleanQuery };

/** The length of a query in Unicode code points (emoji and astral characters count once). */
export function queryLength(query: string): number {
	return Array.from(query).length;
}

/** Whether `query` is a usable search term after cleaning: non-empty and within the code-point bound. */
export function validQuery(query: string): string | undefined {
	const cleaned = cleanQuery(query);
	if (!cleaned) return undefined;
	return queryLength(cleaned) <= SEARCH_QUERY_MAX ? cleaned : undefined;
}

/**
 * Records a query only after the person explicitly selected a matching result. Cleaning trims and collapses whitespace;
 * duplicates (case- and width-insensitive) move to the front; at most `SEARCH_HISTORY_LIMIT` are kept, newest first.
 * Queries longer than `SEARCH_QUERY_MAX` code points are ignored, as are unsuccessful or empty ones.
 */
export function rememberSearch(
	history: readonly SearchTerm[],
	query: string,
	successful: boolean,
	at = Date.now(),
): readonly SearchTerm[] {
	const cleaned = validQuery(query);
	if (!successful || cleaned === undefined) return history;
	const key = normalized(cleaned);
	return [{ query: cleaned, at }, ...history.filter((term) => normalized(term.query) !== key)].slice(
		0,
		SEARCH_HISTORY_LIMIT,
	);
}
