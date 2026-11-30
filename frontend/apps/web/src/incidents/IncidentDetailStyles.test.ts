import { breakpoints } from '@urbanpulse/ui';
import { describe, expect, it } from 'vitest';

import { movementOutsideNoPreference, readStylesheet } from '../components/css-motion';

describe('incident detail stylesheet', () => {
  // A media query cannot read a CSS variable, so the number is written twice: here it is checked.
  it('shows the actions in a second column from the wide breakpoint of the tokens', () => {
    const css = readStylesheet('../incidents/IncidentDetail.module.css');

    const widths = [...css.matchAll(/@media \(width >= (\d+)px\)/g)].map(([, px]) => px);

    expect(widths).toEqual([String(breakpoints.wide)]);
    expect(css).not.toMatch(/@media \((?:min|max)-width/);
  });

  // #389 T6: with reduced motion the photo viewer fades, and nothing in the detail moves.
  it.each(['IncidentDetail.module.css', 'PhotoViewer.module.css', 'ReasonField.module.css'])(
    'moves nothing in %s unless the user allows motion',
    (fileName) => {
      expect(movementOutsideNoPreference(readStylesheet(`../incidents/${fileName}`))).toEqual([]);
    },
  );
});
