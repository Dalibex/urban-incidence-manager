import { describe, expect, it } from 'vitest';

import { countText, listCountOf } from './ResultCount';

const NOUN = ['incident', 'incidents'] as const;

function query(totalElements: number, rows: number, number = 0, totalPages = 1) {
  return {
    data: {
      content: Array.from({ length: rows }),
      page: { number, totalElements, totalPages },
    },
    isPlaceholderData: false,
  };
}

describe('result count (#382)', () => {
  it('says the page only when there are several', () => {
    expect(countText({ totalElements: 24, totalPages: 3, page: 2 }, NOUN)).toBe(
      '24 incidents, page 2 of 3',
    );
    expect(countText({ totalElements: 3, totalPages: 1, page: 1 }, NOUN)).toBe('3 incidents');
  });

  it('uses the singular for one and says when there is none', () => {
    expect(countText({ totalElements: 1, totalPages: 1, page: 1 }, NOUN)).toBe('1 incident');
    expect(countText({ totalElements: 0, totalPages: 0 }, NOUN)).toBe('No incidents');
  });

  it('groups the thousands as in English', () => {
    expect(countText({ totalElements: 12_345, totalPages: 618, page: 1 }, NOUN)).toBe(
      '12,345 incidents, page 1 of 618',
    );
  });

  it('has no page for a page past the last one', () => {
    expect(listCountOf(query(24, 0, 9, 2))).toEqual({ totalElements: 24, totalPages: 2 });
    expect(countText({ totalElements: 24, totalPages: 2 }, NOUN)).toBe('24 incidents');
  });

  it('keeps the count while the next page loads, and has none without data', () => {
    expect(listCountOf({ ...query(24, 20), isPlaceholderData: true })).toBeUndefined();
    expect(listCountOf({ data: undefined, isPlaceholderData: false })).toBeNull();
    expect(listCountOf(query(24, 20, 1, 2))).toEqual({ totalElements: 24, totalPages: 2, page: 2 });
  });
});
