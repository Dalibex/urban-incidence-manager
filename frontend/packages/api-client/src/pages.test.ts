import { describe, expect, it, vi } from 'vitest';

import type { ApiResult } from './account';
import { MAX_PAGE_SIZE, readPages, type PageOf } from './pages';

/** A listing of `total` numbers, answered page by page as the API does. */
function listing(total: number) {
  return vi.fn(
    async ({ page, size }: { page: number; size: number }): Promise<ApiResult<PageOf<number>>> => {
      const first = page * size;
      const content = Array.from(
        { length: Math.max(0, Math.min(size, total - first)) },
        (_, i) => first + i,
      );
      return {
        ok: true,
        data: { content, page: { totalElements: total, totalPages: Math.ceil(total / size) } },
      };
    },
  );
}

describe('readPages', () => {
  it('reads every page in turn, in pages of the largest size', async () => {
    const readPage = listing(MAX_PAGE_SIZE * 2 + 5);

    const result = await readPages(readPage);

    expect(readPage.mock.calls.map(([query]) => query)).toEqual([
      { page: 0, size: MAX_PAGE_SIZE },
      { page: 1, size: MAX_PAGE_SIZE },
      { page: 2, size: MAX_PAGE_SIZE },
    ]);
    expect(result).toEqual({
      ok: true,
      data: {
        items: Array.from({ length: MAX_PAGE_SIZE * 2 + 5 }, (_, i) => i),
        totalElements: MAX_PAGE_SIZE * 2 + 5,
      },
    });
  });

  it('reads one page of an empty listing', async () => {
    const readPage = listing(0);

    expect(await readPages(readPage)).toEqual({ ok: true, data: { items: [], totalElements: 0 } });
    expect(readPage).toHaveBeenCalledTimes(1);
  });

  it('stops at the most pages it is given and still tells the total', async () => {
    const readPage = listing(MAX_PAGE_SIZE * 3);

    const result = await readPages(readPage, 2);

    expect(readPage).toHaveBeenCalledTimes(2);
    expect(result.ok && result.data.items).toHaveLength(MAX_PAGE_SIZE * 2);
    expect(result.ok && result.data.totalElements).toBe(MAX_PAGE_SIZE * 3);
  });

  it('ends with the failure of a page in the middle, without a partial result', async () => {
    const pages = listing(MAX_PAGE_SIZE * 3);
    const failure = { kind: 'network' } as const;
    const readPage = vi.fn(async (query: { page: number; size: number }) =>
      query.page === 1 ? ({ ok: false, failure } as const) : pages(query),
    );

    expect(await readPages(readPage)).toEqual({ ok: false, failure });
    expect(readPage).toHaveBeenCalledTimes(2);
  });
});
