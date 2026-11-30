import { Button } from '../components/Button';
import styles from './Table.module.css';

interface PaginationProps {
  /** Accessible name of the navigation, as in "Pages of the inbox". */
  label: string;
  page: number;
  totalPages: number;
  onGoTo: (page: number) => void;
}

/**
 * Previous and next page of a paginated list; `page` starts at 1, as people count. The buttons stay
 * usable while the next page loads: each press moves one page from the address. At the first or
 * the last page the shared button keeps the focus, so a keyboard user is not sent to the top. A
 * list of one page has no other page to go to, so it shows no buttons.
 */
export function Pagination({ label, page, totalPages, onGoTo }: PaginationProps) {
  if (totalPages <= 1) {
    return null;
  }
  return (
    <nav className={styles.pagination} aria-label={label}>
      <Button
        variant="secondary"
        label="Previous page"
        disabled={page <= 1}
        onPress={() => onGoTo(page - 1)}
      />
      <Button
        variant="secondary"
        label="Next page"
        disabled={page >= totalPages}
        onPress={() => onGoTo(page + 1)}
      />
    </nav>
  );
}

/** What the empty state of a page past the last one says: *The list has 3 pages.* */
export function pageCountText(totalPages: number): string {
  return `The list has ${totalPages} ${totalPages === 1 ? 'page' : 'pages'}.`;
}

/** The page of the address, starting at 1; anything else shows the first page. */
export function pageFrom(value: string | null): number {
  const page = Number(value);
  return Number.isInteger(page) && page >= 1 ? page : 1;
}

/**
 * The largest offset of a first row that the API reads: it skips `page × size` rows, and counts
 * them in an `int32`. A larger one answers `500` today, not an empty page (#282).
 */
const MAX_API_OFFSET = 2_147_483_647;

/**
 * The page to ask the API for, starting at 0, to show `page` of the address, starting at 1, with
 * `size` rows per page. A page beyond the largest offset the API reads cannot hold any row, since
 * that needs more than two billion of them: it asks for the last page the API reads instead, which
 * is just as empty, so the screen says that the page has no rows instead of failing (#283 C).
 */
export function apiPageOf(page: number, size: number): number {
  return Math.min(page - 1, Math.floor(MAX_API_OFFSET / size));
}
