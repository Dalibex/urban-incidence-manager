import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { EmptyState } from './EmptyState';

describe('EmptyState', () => {
  it('shows the title and the description', () => {
    render(
      <EmptyState title="No incidents match these filters" description="Try fewer filters." />,
    );

    expect(screen.getByText('No incidents match these filters')).toBeTruthy();
    expect(screen.getByText('Try fewer filters.')).toBeTruthy();
  });

  it('is not an alert and has no button without an action', () => {
    render(<EmptyState title="No incidents" />);

    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('offers the action as a button', async () => {
    const onPress = vi.fn();
    render(<EmptyState title="No incidents" action={{ label: 'Clear filters', onPress }} />);

    await userEvent.click(screen.getByRole('button', { name: 'Clear filters' }));

    expect(onPress).toHaveBeenCalledTimes(1);
  });
});
