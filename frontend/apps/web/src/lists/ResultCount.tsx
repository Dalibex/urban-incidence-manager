import { useState } from 'react';

import styles from './Table.module.css';

/** What a list counts, as the API pages it. */
interface ListPage {
  content: readonly unknown[];
  page: { number: number; totalElements: number; totalPages: number };
}

/** The count of a list: every match, and the page shown when it has rows. */
export interface ListCount {
  totalElements: number;
  totalPages: number;
  /** The page shown, starting at 1; absent when it has no rows (a page past the last one). */
  page?: number;
}

/**
 * The count of the page a list query shows, `null` when it shows none (loading for the first time,
 * or failed), or `undefined` while the next page loads over the current one, so the count stays as
 * it was and is announced once, when the answer arrives.
 */
export function listCountOf(query: {
  data: ListPage | undefined;
  isPlaceholderData: boolean;
}): ListCount | null | undefined {
  if (query.isPlaceholderData) {
    return undefined;
  }
  if (query.data === undefined) {
    return null;
  }
  const { content, page } = query.data;
  return {
    totalElements: page.totalElements,
    totalPages: page.totalPages,
    ...(content.length > 0 && { page: page.number + 1 }),
  };
}

/** "24 incidents, page 2 of 3", "3 incidents" on a single page, "No incidents" when empty. */
export function countText(count: ListCount, noun: readonly [string, string]): string {
  const { totalElements, totalPages, page } = count;
  if (totalElements === 0) {
    return `No ${noun[1]}`;
  }
  const total = `${totalElements.toLocaleString('en-GB')} ${totalElements === 1 ? noun[0] : noun[1]}`;
  if (page === undefined || totalPages <= 1) {
    return total;
  }
  return `${total}, page ${page.toLocaleString('en-GB')} of ${totalPages.toLocaleString('en-GB')}`;
}

interface ResultCountProps {
  /** From {@link listCountOf}. */
  count: ListCount | null | undefined;
  /** What the list counts, singular and plural, as in `['incident', 'incidents']`. */
  noun: readonly [string, string];
}

/**
 * The result count of a list, between its filters and its rows. It stays mounted, and keeps its
 * line while nothing is counted, so a new page or filter result is announced politely and nothing
 * below it moves.
 */
export function ResultCount({ count, noun }: ResultCountProps) {
  const text = count === undefined ? undefined : count === null ? '' : countText(count, noun);
  const [shown, setShown] = useState(text ?? '');
  if (text !== undefined && text !== shown) {
    setShown(text);
  }
  return (
    <p className={styles.count} role="status">
      {shown}
    </p>
  );
}
