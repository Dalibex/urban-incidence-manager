import { render, screen, waitFor } from '@testing-library/react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { AnnouncedMessage } from './AnnouncedMessage';

const EXPIRED = 'Your session has expired. Sign in again.';

describe('AnnouncedMessage', () => {
  // A polite region that mounts already filled is often not read.
  it('mounts its region empty, before any effect runs', () => {
    const markup = renderToStaticMarkup(<AnnouncedMessage message={EXPIRED} tone="info" />);

    expect(markup).toContain('role="status"');
    expect(markup).not.toContain('Your session has expired');
  });

  it('stays empty after mounting and fills the same region on the next frame', async () => {
    render(<AnnouncedMessage message={EXPIRED} tone="info" />);
    const region = screen.getByRole('status');

    // Effects have run, but the frame has not come yet.
    expect(region.textContent).toBe('');

    await waitFor(() => expect(region.textContent).toBe(`Note: ${EXPIRED}`));
    expect(screen.getByRole('status')).toBe(region);
  });
});
