import { INCIDENT_STATUSES } from '@urbanpulse/domain';
import { STATUS_LABELS, statusColor } from '@urbanpulse/ui';
import { render, screen } from '@testing-library/react-native';

import { StatusBadge } from './StatusBadge';

const ICON = 'status-badge-icon';

/** T7 of #303: in *My reports* the color is never the only cue of a status. */
describe('StatusBadge', () => {
  it.each(INCIDENT_STATUSES)('writes %s as text next to its color', async (status) => {
    await render(<StatusBadge status={status} />);

    expect(screen.getByText(STATUS_LABELS[status])).toBeOnTheScreen();
  });

  // The name is what screen readers hear; the icon only repeats it for the eye.
  it.each(INCIDENT_STATUSES)(
    'marks %s with an icon in its color, hidden from screen readers',
    async (status) => {
      await render(<StatusBadge status={status} />);

      const icon = screen.getByTestId(ICON);
      expect(icon).toHaveStyle({ color: statusColor(status) });
      expect(icon).toHaveProp('accessible', false);
      expect(icon).toHaveProp('importantForAccessibility', 'no');
    },
  );

  // Feather draws each icon as one glyph of its font, so a different icon is a different glyph.
  it('draws a different icon for every status', async () => {
    const glyphs: string[] = [];
    for (const status of INCIDENT_STATUSES) {
      await render(<StatusBadge status={status} />);
      glyphs.push(String(screen.getByTestId(ICON).props.children));
    }

    expect(new Set(glyphs).size).toBe(INCIDENT_STATUSES.length);
  });
});
