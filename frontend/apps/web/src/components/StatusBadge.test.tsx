import { INCIDENT_STATUSES } from '@urbanpulse/domain';
import { STATUS_LABELS, statusColor } from '@urbanpulse/ui';
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { StatusBadge } from './StatusBadge';

/** T7 of #303: the color is never the only cue of a status. */
describe('StatusBadge', () => {
  it.each(INCIDENT_STATUSES)('writes %s as text next to its color', (status) => {
    render(<StatusBadge status={status} />);

    const badge = screen.getByText(STATUS_LABELS[status]);
    expect(badge.textContent).toBe(STATUS_LABELS[status]);
    expect(badge.style.getPropertyValue('--status-color')).toBe(statusColor(status));
  });

  // The name is what screen readers hear; the icon only repeats it for the eye.
  it.each(INCIDENT_STATUSES)('marks %s with an icon hidden from screen readers', (status) => {
    render(<StatusBadge status={status} />);

    const icon = screen.getByText(STATUS_LABELS[status]).querySelector('svg');
    expect(icon).not.toBeNull();
    expect(icon?.getAttribute('aria-hidden')).toBe('true');
  });

  it('draws a different icon for every status', () => {
    const drawings = INCIDENT_STATUSES.map((status) => {
      const { container, unmount } = render(<StatusBadge status={status} />);
      const drawing = container.querySelector('svg')?.innerHTML;
      unmount();
      return drawing;
    });

    expect(new Set(drawings).size).toBe(INCIDENT_STATUSES.length);
  });
});
