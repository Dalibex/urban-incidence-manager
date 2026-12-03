import type { ApiResult, Place } from '@urbanpulse/api-client';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { durations } from '@urbanpulse/ui';
import { AccessibilityInfo } from 'react-native';

import { MALAGA_CENTER, toLngLat, type GpsFix } from '../location/report-location';
import { ADDRESS_LABEL, SEARCH } from './AddressSearch';
import {
  BaseMap,
  MAP_ATTRIBUTION,
  MAP_LABEL,
  MAP_LABEL_WITH_SEARCH,
  MAP_LOAD_FAILED,
  MAP_NOT_CONFIGURED,
  MOVE_THE_MAP,
  type BaseMapProps,
} from './BaseMap';

const STYLE_URL = 'http://tiles.test/style.json';
const HINT = 'The incident will use your GPS position.';
const FIX: GpsFix = { latitude: 36.7213, longitude: -4.4214, accuracy: 12.5 };

const { cameraMethods } = jest.requireMock<{
  cameraMethods: { easeTo: jest.Mock; jumpTo: jest.Mock };
}>('@maplibre/maplibre-react-native');

const onPinChange = jest.fn<void, Parameters<BaseMapProps['onPinChange']>>();

/** `gpsFixRequest` is the tap of "Use my position" the fix answers; the last tap defaults to it. */
function mapWith(
  gpsFix: GpsFix | null,
  gpsFixRequest: number | null = null,
  locationRequest = gpsFixRequest ?? 0,
) {
  return (
    <BaseMap
      gpsFix={gpsFix}
      gpsFixRequest={gpsFixRequest}
      locationRequest={locationRequest}
      onPinChange={onPinChange}
      unavailableHint={HINT}
    />
  );
}

function renderMap(gpsFix: GpsFix | null = null) {
  return render(mapWith(gpsFix));
}

function map() {
  return screen.getByTestId('maplibre-map');
}

/** The event MapLibre sends when the map stops moving. */
function regionChanged(center: [number, number], userInteraction: boolean) {
  return act(() => map().props.onRegionDidChange({ nativeEvent: { center, userInteraction } }));
}

function reduceMotion(enabled: boolean) {
  jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(enabled);
}

let announce: jest.SpyInstance;
const PIN_ANNOUNCEMENT = expect.stringMatching(/^Pin placed/);

beforeEach(() => {
  onPinChange.mockReset();
  cameraMethods.easeTo.mockReset();
  cameraMethods.jumpTo.mockReset();
  reduceMotion(false);
  announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility');
});

afterEach(() => {
  process.env.EXPO_PUBLIC_MAP_STYLE_URL = STYLE_URL;
  jest.restoreAllMocks();
});

describe('BaseMap', () => {
  it('loads the configured style and shows the attribution of the tiles', async () => {
    await renderMap();

    expect(map()).toHaveProp('mapStyle', STYLE_URL);
    expect(screen.getByText(MAP_ATTRIBUTION)).toBeOnTheScreen();
  });

  it('shows a pin in its centre and explains how to move it', async () => {
    await renderMap();

    expect(screen.getByTestId('map-pin')).toBeOnTheScreen();
    expect(screen.getByText(MOVE_THE_MAP)).toBeOnTheScreen();
    // The pin never takes the touches meant for the map under it.
    expect(screen.getByTestId('map-pin')).toHaveProp('pointerEvents', 'none');
  });

  it('names the map for screen readers, and points them to the search when there is one', async () => {
    const { rerender } = await renderMap();
    expect(map()).toHaveProp('accessibilityLabel', MAP_LABEL);

    await rerender(
      <BaseMap
        gpsFix={null}
        gpsFixRequest={null}
        locationRequest={0}
        onPinChange={onPinChange}
        unavailableHint={HINT}
        searchPlaces={jest.fn()}
      />,
    );

    expect(map()).toHaveProp('accessibilityLabel', MAP_LABEL_WITH_SEARCH);
  });

  it('announces the pin once the citizen stops moving the map, not when it moves on its own', async () => {
    await renderMap(FIX);
    await act(() => map().props.onDidFinishLoadingMap());

    await regionChanged([-4.4201, 36.7202], false);
    expect(announce).not.toHaveBeenCalledWith(PIN_ANNOUNCEMENT);

    await regionChanged([-4.4102, 36.7301], true);
    expect(announce).toHaveBeenCalledTimes(1);
    // Where the pin ended up: no address can be looked up from a position.
    expect(announce).toHaveBeenCalledWith('Pin placed at 36.7301, -4.4102.');
  });

  it('does not announce a zoom that leaves the pin where it was', async () => {
    await renderMap(FIX);
    await act(() => map().props.onDidFinishLoadingMap());
    await regionChanged([-4.4201, 36.7202], false);
    announce.mockClear();

    // A pinch about the centre: the camera changes, the centre does not.
    await regionChanged([-4.4201, 36.7202], true);

    expect(announce).not.toHaveBeenCalledWith(PIN_ANNOUNCEMENT);
    expect(onPinChange).toHaveBeenLastCalledWith(expect.objectContaining({ source: 'gpsFix' }));
  });

  it.each([
    ['the GPS position', FIX, 'gpsFix'],
    ['the start point', null, 'startPoint'],
  ] as const)('does not take a first zoom about %s for a move', async (_where, fix, source) => {
    await renderMap(fix);
    await act(() => map().props.onDidFinishLoadingMap());
    announce.mockClear();

    await regionChanged(toLngLat(fix ?? MALAGA_CENTER), true);

    expect(announce).not.toHaveBeenCalledWith(PIN_ANNOUNCEMENT);
    expect(onPinChange).toHaveBeenLastCalledWith(expect.objectContaining({ source }));
  });

  it('centres a new fix briefly, within the overlay duration', async () => {
    const { rerender } = await renderMap();
    await act(() => map().props.onDidFinishLoadingMap());

    await rerender(mapWith(FIX));

    expect(cameraMethods.easeTo).toHaveBeenCalledWith(
      expect.objectContaining({ duration: durations.overlay }),
    );
  });

  it('jumps to a new fix without moving when the phone asks for less motion', async () => {
    reduceMotion(true);
    const { rerender } = await renderMap();
    await act(() => map().props.onDidFinishLoadingMap());

    await rerender(mapWith(FIX));

    expect(cameraMethods.easeTo).not.toHaveBeenCalled();
    expect(cameraMethods.jumpTo).toHaveBeenLastCalledWith({ center: [-4.4214, 36.7213], zoom: 16 });
    expect(onPinChange).toHaveBeenLastCalledWith(expect.objectContaining({ source: 'gpsFix' }));
  });

  it('opens on Málaga, with the longitude first, when there is no GPS fix', async () => {
    await renderMap();

    expect(screen.getByTestId('maplibre-camera')).toHaveProp('initialViewState', {
      center: [-4.42, 36.72],
      zoom: 12,
    });
  });

  it('opens on the GPS fix when there is one', async () => {
    await renderMap(FIX);

    expect(screen.getByTestId('maplibre-camera')).toHaveProp('initialViewState', {
      center: [-4.4214, 36.7213],
      zoom: 16,
    });
  });

  it('cannot leave the area the tiles cover', async () => {
    await renderMap();

    expect(screen.getByTestId('maplibre-camera')).toHaveProp(
      'maxBounds',
      [-5.62, 36.28, -3.75, 37.3],
    );
  });

  it('puts the pin on Málaga once loaded without a GPS fix', async () => {
    await renderMap();

    await act(() => map().props.onDidFinishLoadingMap());

    expect(onPinChange).toHaveBeenLastCalledWith({
      latitude: 36.72,
      longitude: -4.42,
      source: 'startPoint',
    });
  });

  it('puts the pin on the GPS fix once loaded', async () => {
    await renderMap(FIX);

    await act(() => map().props.onDidFinishLoadingMap());

    expect(onPinChange).toHaveBeenLastCalledWith({
      latitude: 36.7213,
      longitude: -4.4214,
      source: 'gpsFix',
    });
  });

  it('moves the pin off the GPS fix when the citizen moves the map', async () => {
    await renderMap(FIX);
    await act(() => map().props.onDidFinishLoadingMap());

    await regionChanged([-4.4102, 36.7301], true);

    expect(onPinChange).toHaveBeenLastCalledWith({
      latitude: 36.7301,
      longitude: -4.4102,
      source: 'citizen',
      placedAtRequest: 0,
    });
  });

  it('gives the pin to the citizen once they move the map from the start point', async () => {
    await renderMap();
    await act(() => map().props.onDidFinishLoadingMap());

    await regionChanged([-4.4102, 36.7301], true);

    expect(onPinChange).toHaveBeenLastCalledWith({
      latitude: 36.7301,
      longitude: -4.4102,
      source: 'citizen',
      placedAtRequest: 0,
    });
  });

  it('keeps the pin on the start point when the map moves on its own', async () => {
    await renderMap();
    await act(() => map().props.onDidFinishLoadingMap());

    await regionChanged([-4.4201, 36.7202], false);

    expect(onPinChange).toHaveBeenLastCalledWith(expect.objectContaining({ source: 'startPoint' }));
  });

  it('does not go back to a fix that is gone when the map loads again', async () => {
    const { rerender } = await renderMap(FIX);
    await rerender(mapWith(null));
    await act(() => map().props.onDidFailLoadingMap());
    await fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
    cameraMethods.jumpTo.mockReset();

    await act(() => map().props.onDidFinishLoadingMap());

    expect(cameraMethods.jumpTo).not.toHaveBeenCalled();
    expect(onPinChange).toHaveBeenLastCalledWith(expect.objectContaining({ source: 'startPoint' }));
  });

  it('keeps a drag on the map from scrolling the form around it', async () => {
    await renderMap();

    // A grant that returns `true` is how React Native blocks the native ScrollView on Android.
    expect(map().props.onStartShouldSetResponder()).toBe(true);
    expect(map().props.onResponderGrant()).toBe(true);
    expect(map().props.onResponderTerminationRequest()).toBe(false);
  });

  it('keeps the pin on the fix when the map moves on its own', async () => {
    await renderMap(FIX);
    await act(() => map().props.onDidFinishLoadingMap());

    await regionChanged([-4.42140001, 36.72130001], false);

    expect(onPinChange).toHaveBeenLastCalledWith(expect.objectContaining({ source: 'gpsFix' }));
  });

  it('centres the map and the pin on a GPS fix that arrives after it loaded', async () => {
    const { rerender } = await renderMap();
    await act(() => map().props.onDidFinishLoadingMap());

    await rerender(mapWith(FIX));

    expect(cameraMethods.easeTo).toHaveBeenCalledWith(
      expect.objectContaining({ center: [-4.4214, 36.7213] }),
    );
    expect(onPinChange).toHaveBeenLastCalledWith({
      latitude: 36.7213,
      longitude: -4.4214,
      source: 'gpsFix',
    });
  });

  it('keeps the pin where the citizen moved it when a fix they did not ask for arrives', async () => {
    const { rerender } = await renderMap();
    await act(() => map().props.onDidFinishLoadingMap());
    await regionChanged([-4.4102, 36.7301], true);

    await rerender(mapWith(FIX));

    expect(cameraMethods.easeTo).not.toHaveBeenCalled();
    expect(onPinChange).toHaveBeenLastCalledWith({
      latitude: 36.7301,
      longitude: -4.4102,
      source: 'citizen',
      placedAtRequest: 0,
    });
  });

  it('puts the pin back on the fix the citizen asks for with "Use my position"', async () => {
    const { rerender } = await renderMap();
    await act(() => map().props.onDidFinishLoadingMap());
    await regionChanged([-4.4102, 36.7301], true);

    await rerender(mapWith(FIX, 1));

    expect(cameraMethods.easeTo).toHaveBeenCalledWith(
      expect.objectContaining({ center: [-4.4214, 36.7213] }),
    );
    expect(onPinChange).toHaveBeenLastCalledWith({
      latitude: 36.7213,
      longitude: -4.4214,
      source: 'gpsFix',
    });
  });

  it('centres the map again on a fix asked for at the same place', async () => {
    const { rerender } = await renderMap(FIX);
    await act(() => map().props.onDidFinishLoadingMap());
    await regionChanged([-4.4102, 36.7301], true);

    await rerender(mapWith({ ...FIX }, 1));

    expect(cameraMethods.easeTo).toHaveBeenCalledTimes(1);
    expect(onPinChange).toHaveBeenLastCalledWith(expect.objectContaining({ source: 'gpsFix' }));
  });

  it('takes the pin away and explains what is left when the tiles cannot be reached', async () => {
    await renderMap();
    await act(() => map().props.onDidFinishLoadingMap());

    await act(() => map().props.onDidFailLoadingMap());

    expect(screen.queryByTestId('maplibre-map')).not.toBeOnTheScreen();
    expect(screen.getByText(`${MAP_LOAD_FAILED} ${HINT}`)).toBeOnTheScreen();
    expect(onPinChange).toHaveBeenLastCalledWith(null);
  });

  it('loads the map again when the citizen retries', async () => {
    await renderMap();
    await act(() => map().props.onDidFailLoadingMap());

    await fireEvent.press(screen.getByRole('button', { name: 'Try again' }));

    expect(map()).toBeOnTheScreen();
    expect(screen.queryByText(`${MAP_LOAD_FAILED} ${HINT}`)).not.toBeOnTheScreen();
  });

  it('shows a notice instead of the map when the style is not configured', async () => {
    delete process.env.EXPO_PUBLIC_MAP_STYLE_URL;

    await renderMap();

    expect(screen.queryByTestId('maplibre-map')).not.toBeOnTheScreen();
    expect(screen.getByText(`${MAP_NOT_CONFIGURED} ${HINT}`)).toBeOnTheScreen();
    expect(onPinChange).not.toHaveBeenCalled();
  });
  describe('with the address search (#179)', () => {
    const ALAMEDA: Place = {
      displayName: 'Alameda Principal, Centro, Málaga, 29001, España',
      latitude: 36.7179,
      longitude: -4.4237,
    };
    const searchPlaces = jest.fn<Promise<ApiResult<Place[]>>, [string]>();

    function mapWithSearch(
      gpsFix: GpsFix | null,
      gpsFixRequest: number | null = null,
      locationRequest = gpsFixRequest ?? 0,
    ) {
      return (
        <BaseMap
          gpsFix={gpsFix}
          gpsFixRequest={gpsFixRequest}
          locationRequest={locationRequest}
          onPinChange={onPinChange}
          unavailableHint={HINT}
          searchPlaces={searchPlaces}
        />
      );
    }

    function renderWithSearch(gpsFix: GpsFix | null = null) {
      return render(mapWithSearch(gpsFix));
    }

    async function choose(place: Place) {
      await act(() => fireEvent.changeText(screen.getByLabelText(ADDRESS_LABEL), 'Alameda'));
      await act(() => fireEvent.press(screen.getByRole('button', { name: SEARCH })));
      await act(() => fireEvent.press(screen.getByRole('button', { name: place.displayName })));
    }

    beforeEach(() => {
      searchPlaces.mockReset();
      searchPlaces.mockResolvedValue({ ok: true, data: [ALAMEDA] });
    });

    it('shows the search only once the map is on screen', async () => {
      await renderWithSearch();
      expect(screen.queryByLabelText(ADDRESS_LABEL)).not.toBeOnTheScreen();

      await act(() => map().props.onDidFinishLoadingMap());

      expect(screen.getByLabelText(ADDRESS_LABEL)).toBeOnTheScreen();
    });

    it('moves the map and the pin to the place the citizen chooses, as their position', async () => {
      await renderWithSearch(FIX);
      await act(() => map().props.onDidFinishLoadingMap());
      cameraMethods.easeTo.mockReset();

      await choose(ALAMEDA);

      expect(cameraMethods.easeTo).toHaveBeenCalledWith(
        expect.objectContaining({ center: [-4.4237, 36.7179], zoom: 16 }),
      );
      expect(onPinChange).toHaveBeenLastCalledWith({
        latitude: 36.7179,
        longitude: -4.4237,
        source: 'citizen',
        placedAtRequest: 0,
      });
      expect(announce).toHaveBeenLastCalledWith(
        'Pin placed on Alameda Principal, Centro, Málaga, 29001, España.',
      );

      // The camera then stops on its own; the position stays the citizen's.
      await regionChanged([-4.4237, 36.7179], false);
      expect(onPinChange).toHaveBeenLastCalledWith(expect.objectContaining({ source: 'citizen' }));
    });

    it('jumps to the chosen place when the phone asks for less motion', async () => {
      reduceMotion(true);
      await renderWithSearch();
      await act(() => map().props.onDidFinishLoadingMap());

      await choose(ALAMEDA);

      expect(cameraMethods.easeTo).not.toHaveBeenCalled();
      expect(cameraMethods.jumpTo).toHaveBeenLastCalledWith({
        center: [-4.4237, 36.7179],
        zoom: 16,
      });
    });

    it('keeps the chosen place when the first GPS fix arrives later (#434)', async () => {
      const { rerender } = await renderWithSearch();
      await act(() => map().props.onDidFinishLoadingMap());
      await choose(ALAMEDA);
      cameraMethods.easeTo.mockReset();

      await rerender(mapWithSearch(FIX));

      expect(cameraMethods.easeTo).not.toHaveBeenCalled();
      expect(onPinChange).toHaveBeenLastCalledWith({
        latitude: 36.7179,
        longitude: -4.4237,
        source: 'citizen',
        placedAtRequest: 0,
      });
    });

    it('leaves the chosen place for the fix of "Use my position"', async () => {
      const { rerender } = await renderWithSearch(FIX);
      await act(() => map().props.onDidFinishLoadingMap());
      await choose(ALAMEDA);
      cameraMethods.easeTo.mockReset();

      await rerender(mapWithSearch({ ...FIX }, 1));

      expect(cameraMethods.easeTo).toHaveBeenCalledWith(
        expect.objectContaining({ center: [-4.4214, 36.7213] }),
      );
      expect(onPinChange).toHaveBeenLastCalledWith(expect.objectContaining({ source: 'gpsFix' }));
    });

    it('keeps a place chosen while the fix of "Use my position" was on its way', async () => {
      const { rerender } = await renderWithSearch(FIX);
      await act(() => map().props.onDidFinishLoadingMap());
      // The citizen taps "Use my position" and, while it reads, chooses a place.
      await rerender(mapWithSearch(FIX, null, 1));
      await choose(ALAMEDA);
      cameraMethods.easeTo.mockReset();

      await rerender(mapWithSearch({ ...FIX }, 1));

      expect(cameraMethods.easeTo).not.toHaveBeenCalled();
      expect(onPinChange).toHaveBeenLastCalledWith({
        latitude: 36.7179,
        longitude: -4.4237,
        source: 'citizen',
        placedAtRequest: 1,
      });
    });

    it('keeps a pan made after choosing a place when a fix arrives', async () => {
      const { rerender } = await renderWithSearch();
      await act(() => map().props.onDidFinishLoadingMap());
      await choose(ALAMEDA);
      await regionChanged([-4.4102, 36.7301], true);

      await rerender(mapWithSearch(FIX));

      expect(onPinChange).toHaveBeenLastCalledWith({
        latitude: 36.7301,
        longitude: -4.4102,
        source: 'citizen',
        placedAtRequest: 0,
      });
    });

    it('hides the search with the map when the tiles cannot be reached', async () => {
      await renderWithSearch();
      await act(() => map().props.onDidFinishLoadingMap());

      await act(() => map().props.onDidFailLoadingMap());

      expect(screen.queryByLabelText(ADDRESS_LABEL)).not.toBeOnTheScreen();
    });
  });
});
