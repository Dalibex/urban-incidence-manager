import { fireEvent, render, screen } from '@testing-library/react-native';

import { EmptyState } from './EmptyState';

describe('EmptyState', () => {
  it('shows the title alone', async () => {
    await render(<EmptyState title="No reports yet" />);

    expect(screen.getByText('No reports yet')).toBeOnTheScreen();
    expect(screen.queryByRole('button')).not.toBeOnTheScreen();
  });

  it('shows the description and an action that works', async () => {
    const onPress = jest.fn();
    await render(
      <EmptyState
        title="No reports match"
        description="Try another filter."
        action={{ label: 'Clear filters', onPress }}
      />,
    );

    expect(screen.getByText('Try another filter.')).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole('button', { name: 'Clear filters' }));
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it('lets the text scale with the system', async () => {
    await render(<EmptyState title="No reports yet" description="Soon." />);

    expect(screen.getByText('No reports yet').props.allowFontScaling).not.toBe(false);
    expect(screen.getByText('Soon.').props.allowFontScaling).not.toBe(false);
  });
});
