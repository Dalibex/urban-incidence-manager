import { fireEvent, render, screen } from '@testing-library/react-native';

import { LoadFailure } from './LoadFailure';

describe('LoadFailure', () => {
  it('says what failed and retries on press', async () => {
    const onRetry = jest.fn();
    await render(
      <LoadFailure what="Your reports" error={new Error('x')} retrying={false} onRetry={onRetry} />,
    );

    expect(
      screen.getByText('Your reports could not be loaded. Try again in a moment.'),
    ).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('shows Trying again… while busy, keeps its name and ignores presses', async () => {
    const onRetry = jest.fn();
    await render(
      <LoadFailure what="Your reports" error={new Error('x')} retrying onRetry={onRetry} />,
    );

    const button = screen.getByRole('button', { name: 'Try again' });
    expect(button).toBeBusy();
    expect(screen.getByText('Trying again…')).toBeOnTheScreen();
    await fireEvent.press(button);
    expect(onRetry).not.toHaveBeenCalled();
  });
});
