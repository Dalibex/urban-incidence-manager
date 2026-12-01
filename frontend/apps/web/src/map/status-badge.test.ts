import { colors, statusColor } from '@urbanpulse/ui';
import { describe, expect, it } from 'vitest';

import { statusBadgeDataUrl } from './status-icons';

describe('statusBadgeDataUrl', () => {
  it('draws a disc in the page colour with the icon in the colour of the status', () => {
    const color = statusColor('RESOLVED');
    const prefix = 'data:image/svg+xml;charset=utf-8,';

    const url = statusBadgeDataUrl('RESOLVED', color, 32);

    expect(url.startsWith(prefix)).toBe(true);
    const svg = decodeURIComponent(url.slice(prefix.length));
    expect(svg).toContain('width="32" height="32"');
    expect(svg).toContain(`fill="${colors.background}"`);
    expect(svg).toContain(`stroke="${color}"`);
    // Nested inside the disc, not a second root.
    expect(svg.match(/<svg /g)).toHaveLength(2);
  });
});
