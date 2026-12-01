import { describe, expect, it } from 'vitest';

import { formatTimeOfDay } from './updated-time';

describe('formatTimeOfDay', () => {
  it('shows the hour in Málaga, whatever the zone of the browser', () => {
    // 18:25 UTC is 19:25 in winter (UTC+1) and 20:25 in summer (UTC+2).
    expect(formatTimeOfDay(new Date('2026-11-29T18:25:00Z'))).toBe('19:25');
    expect(formatTimeOfDay(new Date('2026-07-15T18:25:00Z'))).toBe('20:25');
  });
});
