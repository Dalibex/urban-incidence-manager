import { describe, expect, it } from 'vitest';

import {
  csvFileName,
  defaultRequest,
  formatDay,
  periodErrors,
  toReportQuery,
} from './report-period';

describe('report period', () => {
  it('opens on the last 30 days of Málaga, even when it is already tomorrow there', () => {
    // 23:30 UTC on 31 October is 00:30 on 1 November in Málaga (winter time).
    expect(defaultRequest(new Date('2026-10-31T23:30:00Z'))).toEqual({
      fromDay: '2026-10-03',
      toDay: '2026-11-01',
      groupBy: 'status',
    });
  });

  it('sends the start of the first day and the start of the day after the last one', () => {
    expect(
      toReportQuery({ fromDay: '2026-10-01', toDay: '2026-10-31', groupBy: 'district' }),
    ).toEqual({
      // Summer time in Málaga on 1 October, winter time on 1 November.
      from: '2026-09-30T22:00:00.000Z',
      to: '2026-10-31T23:00:00.000Z',
      groupBy: 'district',
    });
  });

  it('accepts one single day and a whole leap year', () => {
    expect(periodErrors({ fromDay: '2026-11-08', toDay: '2026-11-08', groupBy: 'status' })).toEqual(
      {},
    );
    expect(periodErrors({ fromDay: '2028-01-01', toDay: '2028-12-31', groupBy: 'status' })).toEqual(
      {},
    );
  });

  it('refuses a last day before the first one, as the API does', () => {
    expect(periodErrors({ fromDay: '2026-11-08', toDay: '2026-11-07', groupBy: 'status' })).toEqual(
      {
        to: 'The last day must be on or after the first day.',
      },
    );
  });

  it('refuses more than 366 days', () => {
    expect(periodErrors({ fromDay: '2026-01-01', toDay: '2027-01-02', groupBy: 'status' })).toEqual(
      {
        to: 'The period may not be longer than 366 days.',
      },
    );
  });

  // The user guide: the limit is counted in hours, as the API does, so 366 days that start in
  // summer time and end in winter time are one hour too long, and one day less is accepted.
  it('counts the limit in hours across a change to winter time', () => {
    // Summer time on 30 October 2027 (it ends on the 31st); winter time on 30 October 2028.
    expect(periodErrors({ fromDay: '2027-10-30', toDay: '2028-10-29', groupBy: 'status' })).toEqual(
      {
        to: 'The period may not be longer than 366 days.',
      },
    );
    expect(periodErrors({ fromDay: '2027-10-30', toDay: '2028-10-28', groupBy: 'status' })).toEqual(
      {},
    );
  });

  it('marks From when it is not a real day, and To when it is', () => {
    expect(periodErrors({ fromDay: '', toDay: '2026-11-08', groupBy: 'status' })).toEqual({
      from: 'Choose the first day of the period.',
    });
    expect(periodErrors({ fromDay: '2026-02-30', toDay: '2026-03-08', groupBy: 'status' })).toEqual(
      { from: 'Choose the first day of the period.' },
    );
    expect(periodErrors({ fromDay: '2026-11-08', toDay: '', groupBy: 'status' })).toEqual({
      to: 'Choose the last day of the period.',
    });
  });

  it('marks both days when neither is a day, without a relationship error', () => {
    expect(periodErrors({ fromDay: '', toDay: '', groupBy: 'status' })).toEqual({
      from: 'Choose the first day of the period.',
      to: 'Choose the last day of the period.',
    });
  });

  it('shows a day with its own calendar date, whatever the zone of the browser', () => {
    expect(formatDay('2026-11-08')).toBe('8 Nov 2026');
    expect(formatDay('2026-12-31')).toBe('31 Dec 2026');
    expect(formatDay('2026-01-01')).toBe('1 Jan 2026');
    // The en-GB short name of September has four letters.
    expect(formatDay('2026-09-08')).toBe('8 Sept 2026');
  });

  it('names the file after the grouping and the days', () => {
    expect(csvFileName({ fromDay: '2026-10-01', toDay: '2026-10-31', groupBy: 'category' })).toBe(
      'incident-report-category-2026-10-01-to-2026-10-31.csv',
    );
  });
});
