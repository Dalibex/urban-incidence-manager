import { INCIDENT_STATUSES } from '@urbanpulse/domain';
import { describe, expect, it } from 'vitest';

import { statusIcon } from './status-icon';

describe('statusIcon', () => {
  it.each(INCIDENT_STATUSES)('gives %s an icon', (status) => {
    expect(statusIcon(status)).toBeTruthy();
  });

  it('gives every status an icon of its own', () => {
    const used = INCIDENT_STATUSES.map((status) => statusIcon(status));

    expect(new Set(used).size).toBe(INCIDENT_STATUSES.length);
  });
});
