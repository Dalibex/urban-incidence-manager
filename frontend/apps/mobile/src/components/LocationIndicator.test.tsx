import { fireEvent, render, screen } from '@testing-library/react-native';

import {
  FINDING_POSITION,
  FINDING_POSITION_SHORT,
  LocationIndicator,
  PLACED_BY_HAND,
  USE_MY_POSITION,
  type LocationIndicatorProps,
} from './LocationIndicator';

const onUseMyPosition = jest.fn();
const onOpenSettings = jest.fn();

const GPS = { latitude: 36.7213, longitude: -4.4214, accuracy: 12.5 };

function renderIndicator(props: Partial<LocationIndicatorProps> = {}) {
  return render(
    <LocationIndicator
      location={GPS}
      fromGps
      isLoading={false}
      error={null}
      permissionDenied={false}
      onUseMyPosition={onUseMyPosition}
      onOpenSettings={onOpenSettings}
      {...props}
    />,
  );
}

beforeEach(() => {
  onUseMyPosition.mockReset();
  onOpenSettings.mockReset();
});

describe('LocationIndicator', () => {
  it('says why the location is read while it is, on the button that will use it', async () => {
    await renderIndicator({ location: null, isLoading: true });

    expect(screen.getByText(FINDING_POSITION)).toBeOnTheScreen();
    const button = screen.getByRole('button', { name: USE_MY_POSITION });
    expect(button).toBeBusy();
    expect(screen.getByText(FINDING_POSITION_SHORT)).toBeOnTheScreen();
    expect(screen.queryByRole('progressbar')).not.toBeOnTheScreen();
  });

  it('says the GPS accuracy and how to move the pin', async () => {
    await renderIndicator();

    expect(
      screen.getByText(
        'The pin is on your GPS position, accurate to about 13 m. Move the map if the incident is somewhere else.',
      ),
    ).toBeOnTheScreen();
  });

  it('never shows a value for an accuracy the phone did not give', async () => {
    await renderIndicator({ location: { latitude: GPS.latitude, longitude: GPS.longitude } });

    expect(
      screen.getByText(
        'The pin is on your GPS position; the phone did not say how accurate it is. Move the map if the incident is somewhere else.',
      ),
    ).toBeOnTheScreen();
    expect(screen.queryByText(/\d+ m\b/)).not.toBeOnTheScreen();
  });

  it('says when the citizen placed the pin', async () => {
    await renderIndicator({ fromGps: false, location: { latitude: 36.7187, longitude: -4.4246 } });

    expect(screen.getByText(PLACED_BY_HAND)).toBeOnTheScreen();
  });

  it('says nothing about a position while there is none to send', async () => {
    await renderIndicator({ location: null });

    expect(screen.queryByText(/The pin is on/)).not.toBeOnTheScreen();
    expect(screen.queryByText(PLACED_BY_HAND)).not.toBeOnTheScreen();
  });

  it('shows the location error with an icon, not by colour alone', async () => {
    const error = 'Your position could not be read. Move the map to put the pin on the incident.';
    await renderIndicator({ location: null, error });

    expect(screen.getByText(error)).toBeOnTheScreen();
    expect(screen.getByTestId('form-message-icon')).toBeOnTheScreen();
  });

  it('reads the position again on "Use my position"', async () => {
    await renderIndicator();

    await fireEvent.press(screen.getByRole('button', { name: USE_MY_POSITION }));

    expect(onUseMyPosition).toHaveBeenCalledTimes(1);
  });

  it('offers the settings instead when the location is not allowed', async () => {
    await renderIndicator({ location: null, permissionDenied: true });

    expect(
      screen.getByText('To start from your position, allow the location in the device settings.'),
    ).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: USE_MY_POSITION })).not.toBeOnTheScreen();

    await fireEvent.press(screen.getByRole('button', { name: 'Open settings' }));

    expect(onOpenSettings).toHaveBeenCalledTimes(1);
  });
});
