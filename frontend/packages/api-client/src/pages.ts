import type { ApiResult } from './account';

/** The most items the API returns in one page (docs/api.md, "Listings"). */
export const MAX_PAGE_SIZE = 100;

/** The shape every paginated response has: its items and the `PageMetadata` of the contract. */
export interface PageOf<T> {
  content: T[];
  page: { totalElements: number; totalPages: number };
}

/** The items read from a paginated listing, and how many the listing holds in all. */
export interface ReadPages<T> {
  items: T[];
  /** Every item that matches, also those beyond `maxPages`; `items.length` when all were read. */
  totalElements: number;
}

/**
 * Reads a paginated listing page after page, in pages of {@link MAX_PAGE_SIZE}, until its last
 * page or `maxPages`. The pages are read one at a time, never in parallel, so a long listing does
 * not flood the API. A page that fails ends the reading with its failure: no partial result is
 * returned as if it were complete.
 */
export async function readPages<T>(
  readPage: (query: { page: number; size: number }) => Promise<ApiResult<PageOf<T>>>,
  maxPages = Number.POSITIVE_INFINITY,
): Promise<ApiResult<ReadPages<T>>> {
  const items: T[] = [];
  for (let page = 0; ; page++) {
    const result = await readPage({ page, size: MAX_PAGE_SIZE });
    if (!result.ok) {
      return result;
    }
    items.push(...result.data.content);
    const { totalElements, totalPages } = result.data.page;
    if (page + 1 >= totalPages || page + 1 >= maxPages) {
      return { ok: true, data: { items, totalElements } };
    }
  }
}
