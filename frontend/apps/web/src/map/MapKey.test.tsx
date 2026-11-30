import { INCIDENT_STATUSES } from '@urbanpulse/domain';
import { STATUS_LABELS } from '@urbanpulse/ui';
import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { readStylesheet, movementOutsideNoPreference } from '../components/css-motion';
import { MapKey } from './MapKey';

/** T3 and T7 of #303: the map key lists every status with its icon, its color and its name. */
describe('MapKey', () => {
  it('titles its four parts by what each one tells', () => {
    render(<MapKey open onToggle={() => {}} />);

    expect(
      ['Status', 'Size: priority', 'Icon: category', 'Groups'].map(
        (title) => screen.getByText(title).tagName,
      ),
    ).toEqual(['P', 'P', 'P', 'P']);
  });

  it('lists each status once, as its badge, so the icon and the name go together', () => {
    render(<MapKey open onToggle={() => {}} />);

    const statuses = within(screen.getAllByRole('list')[0]!).getAllByRole('listitem');
    expect(statuses.map((item) => item.textContent)).toEqual(
      INCIDENT_STATUSES.map((status) => STATUS_LABELS[status]),
    );
    statuses.forEach((item) => {
      // The icon is decoration for a screen reader: the name already says the status.
      expect(item.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
    });
  });

  it('says that a marker shows its status by its colour and by the icon at its edge', () => {
    render(<MapKey open onToggle={() => {}} />);

    expect(
      screen.getByText(
        'A marker shows its status by its colour and by the small icon at its edge.',
      ),
    ).toBeDefined();
  });
});

describe('Map.module.css', () => {
  it('moves only for people who accept motion', () => {
    expect(movementOutsideNoPreference(readStylesheet('../map/Map.module.css'))).toEqual([]);
  });
});
