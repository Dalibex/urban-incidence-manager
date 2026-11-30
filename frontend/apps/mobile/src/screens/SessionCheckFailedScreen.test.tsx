import { fireEvent, render, screen } from '@testing-library/react-native';

import { SessionCheckFailedScreen } from './SessionCheckFailedScreen';

describe('SessionCheckFailedScreen', () => {
  it('offers to try again and asks for it on press', async () => {
    const onRetry = jest.fn();
    await render(
      <SessionCheckFailedScreen failure={{ kind: 'network' }} retrying={false} onRetry={onRetry} />,
    );

    const retry = screen.getByRole('button', { name: 'Try again' });
    expect(retry).not.toBeBusy();
    await fireEvent.press(retry);

    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('keeps the name of the button and marks it busy while retrying', async () => {
    const onRetry = jest.fn();
    await render(
      <SessionCheckFailedScreen failure={{ kind: 'network' }} retrying onRetry={onRetry} />,
    );

    const retry = screen.getByRole('button', { name: 'Try again' });
    expect(retry).toBeBusy();
    await fireEvent.press(retry);

    expect(onRetry).not.toHaveBeenCalled();
  });
});
