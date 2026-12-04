import type { BottomTabScreenProps } from '@react-navigation/bottom-tabs';
import {
  createReport,
  listCategories,
  listPlaces,
  type FormResult,
  type Place,
  type components,
} from '@urbanpulse/api-client';
import { act, fireEvent, screen, userEvent, waitFor } from '@testing-library/react-native';
import { AccessibilityInfo, Alert } from 'react-native';

import { ADDRESS_LABEL, SEARCH } from '../components/AddressSearch';
import { MAP_LOAD_FAILED } from '../components/BaseMap';
import { PLACED_BY_HAND, USE_MY_POSITION } from '../components/LocationIndicator';
import { useIncidentLocation, type UseIncidentLocationResult } from '../hooks/useIncidentLocation';
import { categoryKeys, reportKeys } from '../incidents/report-queries';
import type { MainTabsParamList } from '../navigation/MainTabs';
import { reportIncidentMessage } from '../session/messages';
import { failed, ok, renderWithQueries } from '../test-utils';
import {
  DESCRIPTION_MISSING,
  MAP_HINT_GPS_FAILED,
  MAP_HINT_WITH_GPS,
  MAP_HINT_WITHOUT_GPS,
  NEEDS_MAP_OR_GPS,
  NewIncidentScreen,
  OUTSIDE_COVERED_AREA,
  PLACE_THE_PIN,
  REPORT_SENT,
  SEND_REPORT,
  TITLE_MISSING,
  WHAT_HAPPENS_NEXT,
} from './NewIncidentScreen';

jest.mock('@urbanpulse/api-client', () => ({
  createReport: jest.fn(),
  listCategories: jest.fn(),
  listPlaces: jest.fn(),
}));
jest.mock('../session/SessionContext', () => ({ useSession: () => ({ api: {} }) }));
jest.mock('../hooks/useIncidentLocation', () => ({ useIncidentLocation: jest.fn() }));

type Props = BottomTabScreenProps<MainTabsParamList, 'NewReport'>;

type ReportResult = FormResult<components['schemas']['ReportResponse']>;

const mockedCreateReport = jest.mocked(createReport);
const mockedListCategories = jest.mocked(listCategories);
const mockedListPlaces = jest.mocked(listPlaces);
const mockedLocation = jest.mocked(useIncidentLocation);

const ALAMEDA: Place = {
  displayName: 'Alameda Principal, Centro, Málaga, 29001, España',
  latitude: 36.7179,
  longitude: -4.4237,
};

const LIGHTING = {
  id: 'fd4a9835-80be-4b73-bc9f-a042bed62b61',
  name: 'Street lighting',
  description: 'Broken, flickering or always-on street lights.',
  icon: 'STREET_LIGHTING' as const,
};
const WASTE = {
  id: 'cffa0e9c-1e8e-4502-aa41-1d0d4e2306ee',
  name: 'Waste',
  description: null,
  icon: 'WASTE' as const,
};

const LOCATED: UseIncidentLocationResult = {
  gpsFix: { latitude: 36.7213, longitude: -4.4214, accuracy: 12.5 },
  locationRequest: 0,
  gpsFixRequest: null,
  isLoading: false,
  error: null,
  permissionDenied: false,
  refreshLocation: jest.fn(async () => undefined),
  openSettings: jest.fn(async () => undefined),
};

const CREATED: ReportResult = {
  ok: true,
  data: {
    id: '3f1c2a9e-7b4d-4c1a-9e2f-5d6b7a8c9d0e',
    title: 'Street light off',
    description: 'Off for three days.',
    category: null,
    location: { latitude: 36.7213, longitude: -4.4214, accuracy: 12.5 },
    reportedAt: '2026-11-02T09:58:31Z',
    thumbnailAttachmentId: null,
    place: {
      address: null,
      addressStatus: 'UNAVAILABLE',
      addressSource: null,
      neighborhood: null,
      district: null,
      districtStatus: 'OUTSIDE_AREA',
      districtSource: null,
    },
    incident: {
      status: 'REPORTED',
      category: null,
      reportedAt: '2026-11-02T09:58:31Z',
      updatedAt: '2026-11-02T09:58:31Z',
      closedAt: null,
    },
  },
};

/** A call that stays in flight until the test answers it. */
function deferred<T>() {
  let answer: (value: T) => void = () => undefined;
  const promise = new Promise<T>((resolve) => {
    answer = resolve;
  });
  return { promise, answer };
}

async function renderScreen() {
  const blurListeners = new Set<() => void>();
  const navigation = {
    navigate: jest.fn(),
    addListener: jest.fn((event: string, listener: () => void) => {
      if (event === 'blur') {
        blurListeners.add(listener);
      }
      return () => blurListeners.delete(listener);
    }),
  };
  /** The citizen leaves the tab. */
  const blur = () =>
    act(() => {
      blurListeners.forEach((listener) => listener());
    });
  const queryClient = await renderWithQueries(
    <NewIncidentScreen
      navigation={navigation as unknown as Props['navigation']}
      route={{ key: 'NewReport', name: 'NewReport' }}
    />,
  );
  return { navigation, queryClient, blur };
}

/** A UUID in its canonical form, as the contract asks for the `Idempotency-Key`. */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

// The hook is mocked, so its messages are not exported here.
const PERMISSION_ERROR = 'Location is off. Move the map to put the pin on the incident.';

const NO_GPS: UseIncidentLocationResult = {
  ...LOCATED,
  gpsFix: null,
  permissionDenied: true,
  error: PERMISSION_ERROR,
};

function map() {
  return screen.getByTestId('maplibre-map');
}

/** The citizen moves the map, so the pin in its centre points somewhere else. */
async function moveMapTo(longitude: number, latitude: number) {
  await act(() =>
    map().props.onRegionDidChange({
      nativeEvent: { center: [longitude, latitude], userInteraction: true },
    }),
  );
}

/** The citizen searches an address and chooses the place found. */
async function chooseAlameda() {
  await act(() => fireEvent.changeText(screen.getByLabelText(ADDRESS_LABEL), 'Alameda'));
  await act(() => fireEvent.press(screen.getByRole('button', { name: SEARCH })));
  await act(() => fireEvent.press(screen.getByRole('button', { name: ALAMEDA.displayName })));
}

async function fillIn(title: string, description: string) {
  await fireEvent.changeText(screen.getByLabelText('Title, required'), title);
  await fireEvent.changeText(screen.getByLabelText('Description, required'), description);
}

beforeEach(() => {
  mockedCreateReport.mockReset();
  mockedListCategories.mockReset().mockResolvedValue(ok([LIGHTING, WASTE]));
  mockedListPlaces.mockReset().mockResolvedValue(ok([ALAMEDA]));
  mockedLocation.mockReset().mockReturnValue(LOCATED);
  jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe('NewIncidentScreen', () => {
  describe('categories', () => {
    it('shows a loading skeleton, then the categories as one choice, None first', async () => {
      const reply = deferred<Awaited<ReturnType<typeof listCategories>>>();
      mockedListCategories.mockReturnValue(reply.promise);
      await renderScreen();

      expect(screen.getByRole('progressbar', { name: 'Loading the categories' })).toBeOnTheScreen();
      await act(async () => reply.answer(ok([LIGHTING, WASTE])));
      // A group is no accessibility element of its own (its radios are), so it is found by name.
      expect(await screen.findByLabelText('Category, optional')).toHaveProp(
        'accessibilityRole',
        'radiogroup',
      );
      const options = screen.getAllByRole('radio');
      expect(options.map((option) => option.props.accessibilityLabel)).toEqual([
        'None',
        'Street lighting',
        'Waste',
      ]);
      expect(screen.getByRole('radio', { name: 'None' })).toBeChecked();
      expect(screen.getByRole('radio', { name: 'Waste' })).not.toBeChecked();
    });

    it('checks the category the citizen chooses, and only that one', async () => {
      await renderScreen();

      await fireEvent.press(await screen.findByRole('radio', { name: 'Waste' }));

      expect(screen.getByRole('radio', { name: 'Waste' })).toBeChecked();
      expect(screen.getByRole('radio', { name: 'None' })).not.toBeChecked();
      expect(screen.getByRole('radio', { name: 'Street lighting' })).not.toBeChecked();
    });

    it('explains a failure and loads them on "Try again"', async () => {
      mockedListCategories.mockResolvedValue(failed({ kind: 'network' }));
      await renderScreen();

      expect(
        await screen.findByText(
          'UrbanPulse cannot be reached, so the categories are not loaded. You can report without one or try again.',
        ),
      ).toBeOnTheScreen();

      mockedListCategories.mockResolvedValue(ok([LIGHTING]));
      await fireEvent.press(screen.getByRole('button', { name: 'Try again' }));

      expect(await screen.findByRole('radio', { name: 'Street lighting' })).toBeOnTheScreen();
    });

    it('keeps the loaded categories when a refresh fails', async () => {
      const { queryClient } = await renderScreen();
      await screen.findByRole('radio', { name: 'Street lighting' });
      mockedListCategories.mockResolvedValue(failed({ kind: 'network' }));

      await act(() => queryClient.refetchQueries({ queryKey: categoryKeys.active }));
      // React Query tells the screen in a timeout of its own: let it re-render first.
      await act(() => new Promise((resolve) => setTimeout(resolve, 50)));

      expect(queryClient.getQueryState(categoryKeys.active)?.status).toBe('error');

      expect(screen.getByRole('radio', { name: 'Street lighting' })).toBeOnTheScreen();
      expect(screen.queryByText(/UrbanPulse cannot be reached/)).not.toBeOnTheScreen();
    });

    it('still lets the citizen report when they cannot be loaded', async () => {
      mockedListCategories.mockResolvedValue(
        failed({ kind: 'problem', status: 500, code: undefined }),
      );
      mockedCreateReport.mockResolvedValue(CREATED);
      await renderScreen();
      expect(await screen.findByText(/You can report without one/)).toBeOnTheScreen();

      await fillIn('Street light off', 'Off for three days.');
      await fireEvent.press(screen.getByRole('button', { name: SEND_REPORT }));

      await waitFor(() => expect(mockedCreateReport).toHaveBeenCalledTimes(1));
      expect(mockedCreateReport.mock.lastCall?.[1]).not.toHaveProperty('categoryId');
    });
  });

  describe('location', () => {
    it('cannot be sent while the location is not known yet', async () => {
      mockedLocation.mockReturnValue({ ...LOCATED, gpsFix: null, isLoading: true });
      await renderScreen();
      await act(() => map().props.onDidFinishLoadingMap());
      await fillIn('Street light off', 'Off for three days.');

      // D3: the phone asks for the location as the tab opens, so the screen says why.
      expect(
        screen.getByText(
          'Finding your position to put the pin on the incident. UrbanPulse uses your location only for this report.',
        ),
      ).toBeOnTheScreen();
      const send = screen.getByRole('button', { name: SEND_REPORT });
      expect(send).toBeDisabled();
      expect(send).toHaveProp('accessibilityHint', 'Finding your position…');
    });

    it('does not wait for the first GPS fix once the citizen placed the pin', async () => {
      mockedLocation.mockReturnValue({ ...LOCATED, gpsFix: null, isLoading: true });
      await renderScreen();
      await act(() => map().props.onDidFinishLoadingMap());
      await moveMapTo(-4.4246, 36.7187);

      const send = screen.getByRole('button', { name: SEND_REPORT });
      expect(send).toBeEnabled();
      expect(send.props.accessibilityHint).toBeUndefined();
      // The indicator agrees: the pin is the citizen's, and "Use my position" is not spinning.
      expect(screen.getByText(PLACED_BY_HAND)).toBeOnTheScreen();
      expect(screen.getByRole('button', { name: USE_MY_POSITION })).toBeEnabled();
    });

    it('does not wait for the first GPS fix once the citizen chose a place in the address search', async () => {
      mockedLocation.mockReturnValue({ ...LOCATED, gpsFix: null, isLoading: true });
      await renderScreen();
      await act(() => map().props.onDidFinishLoadingMap());
      await chooseAlameda();

      const send = screen.getByRole('button', { name: SEND_REPORT });
      expect(send).toBeEnabled();
      expect(send.props.accessibilityHint).toBeUndefined();
    });

    it('still waits for the first GPS fix while the pin comes from that fix', async () => {
      mockedLocation.mockReturnValue({ ...LOCATED, isLoading: true });
      await renderScreen();
      await act(() => map().props.onDidFinishLoadingMap());

      const send = screen.getByRole('button', { name: SEND_REPORT });
      expect(send).toBeDisabled();
      expect(send).toHaveProp('accessibilityHint', 'Finding your position…');
    });

    it('sends the chosen place, not the first GPS fix that arrives later', async () => {
      mockedCreateReport.mockResolvedValue(CREATED);
      mockedLocation.mockReturnValue({ ...LOCATED, gpsFix: null, isLoading: true });
      await renderScreen();
      await act(() => map().props.onDidFinishLoadingMap());
      await chooseAlameda();
      mockedLocation.mockReturnValue(LOCATED);
      await fillIn('Street light off', 'Off for three days.');

      await fireEvent.press(screen.getByRole('button', { name: SEND_REPORT }));

      expect(await screen.findByText(REPORT_SENT)).toBeOnTheScreen();
      expect(mockedCreateReport).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          location: expect.objectContaining({ latitude: 36.7179, longitude: -4.4237 }),
        }),
        expect.stringMatching(UUID),
      );
    });

    it('does not wait for a read asked for before the citizen placed the pin', async () => {
      // As after "Report another incident": the screen asked for the position again on its own.
      mockedLocation.mockReturnValue({
        ...LOCATED,
        gpsFix: null,
        isLoading: true,
        locationRequest: 1,
      });
      await renderScreen();
      await act(() => map().props.onDidFinishLoadingMap());
      await moveMapTo(-4.4246, 36.7187);

      expect(screen.getByRole('button', { name: SEND_REPORT })).toBeEnabled();
    });

    it('waits while "Use my position", tapped after placing the pin, is being read', async () => {
      mockedLocation.mockReturnValue({ ...LOCATED, gpsFix: null, isLoading: true });
      await renderScreen();
      await act(() => map().props.onDidFinishLoadingMap());
      await moveMapTo(-4.4246, 36.7187);
      mockedLocation.mockReturnValue({
        ...LOCATED,
        gpsFix: null,
        isLoading: true,
        locationRequest: 1,
      });
      // Any state change renders the screen again with the new tap.
      await fillIn('Street light off', 'Off for three days.');

      const send = screen.getByRole('button', { name: SEND_REPORT });
      expect(send).toBeDisabled();
      expect(send).toHaveProp('accessibilityHint', 'Finding your position…');
    });

    it('says to place the pin while there is no position to send', async () => {
      mockedLocation.mockReturnValue(NO_GPS);
      await renderScreen();
      await act(() => map().props.onDidFinishLoadingMap());

      const send = screen.getByRole('button', { name: SEND_REPORT });
      expect(send).toBeDisabled();
      expect(send).toHaveProp('accessibilityHint', PLACE_THE_PIN);

      await moveMapTo(-4.4246, 36.7187);

      const ready = screen.getByRole('button', { name: SEND_REPORT });
      expect(ready).toBeEnabled();
      expect(ready.props.accessibilityHint).toBeUndefined();
    });

    it('lets a citizen who rejects the location report once they place the pin, without accuracy', async () => {
      mockedLocation.mockReturnValue(NO_GPS);
      mockedCreateReport.mockResolvedValue(CREATED);
      await renderScreen();
      await act(() => map().props.onDidFinishLoadingMap());
      await fillIn('Street light off', 'Off for three days.');

      expect(screen.getByText(PERMISSION_ERROR)).toBeOnTheScreen();
      expect(screen.getByRole('button', { name: 'Open settings' })).toBeOnTheScreen();
      // The map opens on Málaga, which nobody chose: it is not a position to send.
      expect(screen.queryByText(PLACED_BY_HAND)).not.toBeOnTheScreen();
      expect(screen.getByRole('button', { name: SEND_REPORT })).toBeDisabled();

      await moveMapTo(-4.4246, 36.7187);

      expect(screen.getByText(PLACED_BY_HAND)).toBeOnTheScreen();
      await fireEvent.press(screen.getByRole('button', { name: SEND_REPORT }));
      await waitFor(() => expect(mockedCreateReport).toHaveBeenCalledTimes(1));
      expect(mockedCreateReport.mock.lastCall?.[1].location).toEqual({
        latitude: 36.7187,
        longitude: -4.4246,
      });
    });

    it('sends the corrected position, without the GPS accuracy, once the pin moves', async () => {
      mockedCreateReport.mockResolvedValue(CREATED);
      await renderScreen();
      await act(() => map().props.onDidFinishLoadingMap());
      expect(
        screen.getByText(
          'The pin is on your GPS position, accurate to about 13 m. Move the map if the incident is somewhere else.',
        ),
      ).toBeOnTheScreen();

      await moveMapTo(-4.4102, 36.7301);
      await fillIn('Street light off', 'Off for three days.');

      expect(screen.getByText(PLACED_BY_HAND)).toBeOnTheScreen();
      await fireEvent.press(screen.getByRole('button', { name: SEND_REPORT }));

      await waitFor(() => expect(mockedCreateReport).toHaveBeenCalledTimes(1));
      expect(mockedCreateReport.mock.lastCall?.[1].location).toEqual({
        latitude: 36.7301,
        longitude: -4.4102,
      });
    });

    it('asks to place the pin when the GPS fix is outside the map, and sends where the pin is (#290)', async () => {
      mockedLocation.mockReturnValue({
        ...LOCATED,
        gpsFix: { latitude: 40.4168, longitude: -3.7038, accuracy: 10 },
      });
      mockedCreateReport.mockResolvedValue(CREATED);
      await renderScreen();
      await act(() => map().props.onDidFinishLoadingMap());
      // MapLibre keeps the camera inside its bounds: the pin ends on the border, not on Madrid.
      await act(() =>
        map().props.onRegionDidChange({
          nativeEvent: { center: [-3.75, 37.3], userInteraction: false },
        }),
      );
      await fillIn('Street light off', 'Off for three days.');

      expect(screen.getByText(OUTSIDE_COVERED_AREA)).toBeOnTheScreen();
      expect(screen.queryByText(/your GPS position/)).not.toBeOnTheScreen();
      expect(screen.getByRole('button', { name: SEND_REPORT })).toBeDisabled();

      await moveMapTo(-4.4246, 36.7187);

      expect(screen.queryByText(OUTSIDE_COVERED_AREA)).not.toBeOnTheScreen();
      expect(screen.getByText(PLACED_BY_HAND)).toBeOnTheScreen();
      await fireEvent.press(screen.getByRole('button', { name: SEND_REPORT }));
      await waitFor(() => expect(mockedCreateReport).toHaveBeenCalledTimes(1));
      expect(mockedCreateReport.mock.lastCall?.[1].location).toEqual({
        latitude: 36.7187,
        longitude: -4.4246,
      });
    });

    it('offers to go back to the GPS position', async () => {
      await renderScreen();

      await fireEvent.press(screen.getByRole('button', { name: 'Use my position' }));

      expect(LOCATED.refreshLocation).toHaveBeenCalled();
    });

    it('cannot be sent without the map and without a GPS fix, and offers a retry', async () => {
      mockedLocation.mockReturnValue(NO_GPS);
      await renderScreen();
      await fillIn('Street light off', 'Off for three days.');

      await act(() => map().props.onDidFailLoadingMap());

      expect(screen.getByText(`${MAP_LOAD_FAILED} ${MAP_HINT_WITHOUT_GPS}`)).toBeOnTheScreen();
      expect(screen.getByRole('button', { name: SEND_REPORT })).toBeDisabled();
      expect(screen.getByLabelText('Description, required').props.value).toBe(
        'Off for three days.',
      );

      await fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
      await act(() => map().props.onDidFinishLoadingMap());
      expect(screen.getByRole('button', { name: SEND_REPORT })).toBeDisabled();
      await moveMapTo(-4.4246, 36.7187);

      expect(screen.getByRole('button', { name: SEND_REPORT })).toBeEnabled();
    });

    it('says the report needs the map or the GPS when the map failed to load and there is no fix', async () => {
      mockedLocation.mockReturnValue(NO_GPS);
      await renderScreen();

      await act(() => map().props.onDidFailLoadingMap());

      const send = screen.getByRole('button', { name: SEND_REPORT });
      expect(send).toBeDisabled();
      expect(send).toHaveProp('accessibilityHint', NEEDS_MAP_OR_GPS);
    });

    it('says the report needs the map or the GPS when the map is not configured and there is no fix', async () => {
      const styleUrl = process.env.EXPO_PUBLIC_MAP_STYLE_URL;
      delete process.env.EXPO_PUBLIC_MAP_STYLE_URL;
      try {
        mockedLocation.mockReturnValue(NO_GPS);
        await renderScreen();

        const send = screen.getByRole('button', { name: SEND_REPORT });
        expect(send).toBeDisabled();
        expect(send).toHaveProp('accessibilityHint', NEEDS_MAP_OR_GPS);
      } finally {
        process.env.EXPO_PUBLIC_MAP_STYLE_URL = styleUrl;
      }
    });

    it('does not ask to allow the location when it is allowed and the GPS failed', async () => {
      mockedLocation.mockReturnValue({
        ...LOCATED,
        gpsFix: null,
        error: 'Your position could not be read. Move the map to put the pin on the incident.',
      });
      await renderScreen();

      await act(() => map().props.onDidFailLoadingMap());

      expect(screen.getByText(`${MAP_LOAD_FAILED} ${MAP_HINT_GPS_FAILED}`)).toBeOnTheScreen();
      expect(screen.getByRole('button', { name: SEND_REPORT })).toBeDisabled();
    });
  });

  describe('submission', () => {
    it('shows every missing field at once before calling the API', async () => {
      await renderScreen();

      await fireEvent.press(screen.getByRole('button', { name: SEND_REPORT }));

      expect(await screen.findByText(TITLE_MISSING)).toBeOnTheScreen();
      expect(screen.getByText(DESCRIPTION_MISSING)).toBeOnTheScreen();
      expect(screen.getByText('Check the highlighted fields.')).toBeOnTheScreen();

      await fireEvent.changeText(screen.getByLabelText('Title, required'), 'Street light off');
      // The edited field drops its error; the other one keeps it.
      expect(screen.queryByText(TITLE_MISSING)).not.toBeOnTheScreen();
      await fireEvent.press(screen.getByRole('button', { name: SEND_REPORT }));
      expect(screen.getByText(DESCRIPTION_MISSING)).toBeOnTheScreen();
      expect(screen.queryByText(TITLE_MISSING)).not.toBeOnTheScreen();

      expect(mockedCreateReport).not.toHaveBeenCalled();
    });

    it('drops the banner once every highlighted field is fixed by typing', async () => {
      await renderScreen();
      await fireEvent.press(screen.getByRole('button', { name: SEND_REPORT }));
      expect(await screen.findByText('Check the highlighted fields.')).toBeOnTheScreen();

      await fireEvent.changeText(screen.getByLabelText('Title, required'), 'Street light off');
      // One field is still highlighted, so the banner stays.
      expect(screen.getByText('Check the highlighted fields.')).toBeOnTheScreen();
      await fireEvent.changeText(
        screen.getByLabelText('Description, required'),
        'Off for three days.',
      );

      expect(screen.queryByText('Check the highlighted fields.')).not.toBeOnTheScreen();
    });

    it('keeps a field error that still applies while the citizen types', async () => {
      await renderScreen();
      await fireEvent.press(screen.getByRole('button', { name: SEND_REPORT }));
      expect(await screen.findByText(TITLE_MISSING)).toBeOnTheScreen();

      // Only spaces: the title is still missing, so its message stays.
      await fireEvent.changeText(screen.getByLabelText('Title, required'), '   ');

      expect(screen.getByText(TITLE_MISSING)).toBeOnTheScreen();
      expect(screen.getByText('Check the highlighted fields.')).toBeOnTheScreen();
    });

    it('checks a required field when the citizen leaves it empty', async () => {
      await renderScreen();

      await fireEvent(screen.getByLabelText('Description, required'), 'blur');

      expect(screen.getByText(DESCRIPTION_MISSING)).toBeOnTheScreen();
      expect(screen.queryByText(TITLE_MISSING)).not.toBeOnTheScreen();
    });

    it('shows the field errors of a 422 next to their fields', async () => {
      mockedCreateReport.mockResolvedValue({
        ok: false,
        failure: { kind: 'problem', status: 422, code: 'VALIDATION_FAILED' },
        fieldErrors: [{ field: 'title', message: 'The title is too long.' }],
      });
      await renderScreen();
      await fillIn('Street light off', 'Off for three days.');

      await fireEvent.press(screen.getByRole('button', { name: SEND_REPORT }));

      expect(await screen.findByText('The title is too long.')).toBeOnTheScreen();
      expect(screen.getByText('Check the highlighted fields.')).toBeOnTheScreen();
      expect(screen.getByLabelText('Title, required').props.value).toBe('Street light off');

      // The app cannot check it again, so an edit drops the server's message with the banner.
      await fireEvent.changeText(screen.getByLabelText('Title, required'), 'Street light');
      expect(screen.queryByText('The title is too long.')).not.toBeOnTheScreen();
      expect(screen.queryByText('Check the highlighted fields.')).not.toBeOnTheScreen();
    });

    it('explains an invalid location, which has no field of its own', async () => {
      mockedCreateReport.mockResolvedValue({
        ok: false,
        failure: { kind: 'problem', status: 422, code: 'VALIDATION_FAILED' },
        fieldErrors: [{ field: 'location.latitude', message: 'Must be between -90 and 90.' }],
      });
      await renderScreen();
      await fillIn('Street light off', 'Off for three days.');

      await fireEvent.press(screen.getByRole('button', { name: SEND_REPORT }));

      expect(
        await screen.findByText('Check the location: Must be between -90 and 90.'),
      ).toBeOnTheScreen();
    });

    it('explains a failure without field errors and keeps what was written', async () => {
      mockedCreateReport.mockResolvedValue({
        ok: false,
        failure: { kind: 'network' },
        fieldErrors: [],
      });
      await renderScreen();
      await fillIn('Street light off', 'Off for three days.');

      await fireEvent.press(screen.getByRole('button', { name: SEND_REPORT }));

      expect(
        await screen.findByText(
          'UrbanPulse cannot be reached, so the report was not sent. What you wrote is kept: send it again when you have a connection.',
        ),
      ).toBeOnTheScreen();
      expect(screen.getByLabelText('Description, required').props.value).toBe(
        'Off for three days.',
      );
      expect(screen.queryByText(REPORT_SENT)).not.toBeOnTheScreen();
    });

    it('keeps the moved pin after a failed submission, so a retry sends the same place', async () => {
      mockedCreateReport.mockResolvedValue({
        ok: false,
        failure: { kind: 'network' },
        fieldErrors: [],
      });
      await renderScreen();
      await act(() => map().props.onDidFinishLoadingMap());
      await moveMapTo(-4.4102, 36.7301);
      await fillIn('Street light off', 'Off for three days.');
      await fireEvent.press(screen.getByRole('button', { name: SEND_REPORT }));
      await screen.findByText(/UrbanPulse cannot be reached/);

      mockedCreateReport.mockResolvedValue(CREATED);
      await fireEvent.press(screen.getByRole('button', { name: SEND_REPORT }));

      await waitFor(() => expect(mockedCreateReport).toHaveBeenCalledTimes(2));
      expect(mockedCreateReport.mock.calls[1]?.[1]).toEqual(mockedCreateReport.mock.calls[0]?.[1]);
      expect(mockedCreateReport.mock.calls[1]?.[1].location).toEqual({
        latitude: 36.7301,
        longitude: -4.4102,
      });
    });

    // #302 T4: the retry carries the key of the first attempt; a new report after success a new one.
    it('retries a failed report with the same key, and gives the next report a new one', async () => {
      mockedCreateReport.mockResolvedValue({
        ok: false,
        failure: { kind: 'network' },
        fieldErrors: [],
      });
      await renderScreen();
      await fillIn('Street light off', 'Off for three days.');
      await fireEvent.press(screen.getByRole('button', { name: SEND_REPORT }));
      await screen.findByText(/UrbanPulse cannot be reached/);

      mockedCreateReport.mockResolvedValue(CREATED);
      await fireEvent.press(screen.getByRole('button', { name: SEND_REPORT }));
      await screen.findByText(REPORT_SENT);
      await fireEvent.press(screen.getByRole('button', { name: 'Report another incident' }));
      await fillIn('Street light off', 'Off for three days.');
      await fireEvent.press(screen.getByRole('button', { name: SEND_REPORT }));

      await waitFor(() => expect(mockedCreateReport).toHaveBeenCalledTimes(3));
      const [first, retry, next] = mockedCreateReport.mock.calls.map(([, , key]) => key);
      expect(first).toMatch(UUID);
      expect(retry).toBe(first);
      expect(next).toMatch(UUID);
      expect(next).not.toBe(first);
    });

    it('keeps the title and description after a network failure, and a second tap sends the same key (#289)', async () => {
      mockedCreateReport.mockResolvedValue({
        ok: false,
        failure: { kind: 'network' },
        fieldErrors: [],
      });
      await renderScreen();
      await fillIn('Street light off', 'Off for three days.');

      await fireEvent.press(screen.getByRole('button', { name: SEND_REPORT }));

      expect(await screen.findByText(reportIncidentMessage({ kind: 'network' }))).toBeOnTheScreen();
      expect(screen.getByLabelText('Title, required').props.value).toBe('Street light off');
      expect(screen.getByLabelText('Description, required').props.value).toBe(
        'Off for three days.',
      );

      await fireEvent.press(screen.getByRole('button', { name: SEND_REPORT }));

      await waitFor(() => expect(mockedCreateReport).toHaveBeenCalledTimes(2));
      const [first, second] = mockedCreateReport.mock.calls.map(([, , key]) => key);
      expect(first).toMatch(UUID);
      expect(second).toBe(first);
    });

    it('sends the next report after "Report another incident" with a new key', async () => {
      mockedCreateReport.mockResolvedValue(CREATED);
      await renderScreen();
      await fillIn('Street light off', 'Off for three days.');
      await fireEvent.press(screen.getByRole('button', { name: SEND_REPORT }));
      await screen.findByText(REPORT_SENT);
      await fireEvent.press(screen.getByRole('button', { name: 'Report another incident' }));
      // The same text on purpose: only a sent report ends the key, not a changed one.
      await fillIn('Street light off', 'Off for three days.');

      await fireEvent.press(screen.getByRole('button', { name: SEND_REPORT }));

      await waitFor(() => expect(mockedCreateReport).toHaveBeenCalledTimes(2));
      const [sent, next] = mockedCreateReport.mock.calls.map(([, , key]) => key);
      expect(sent).toMatch(UUID);
      expect(next).toMatch(UUID);
      expect(next).not.toBe(sent);
    });

    // #289: a changed report is not a retry, so the API must not take it for the first one.
    it('gives the report a new key when the citizen changes it after a failure', async () => {
      mockedCreateReport.mockResolvedValue({
        ok: false,
        failure: { kind: 'problem', status: 500, code: undefined },
        fieldErrors: [],
      });
      await renderScreen();
      await fillIn('Street light off', 'Off for three days.');
      await fireEvent.press(screen.getByRole('button', { name: SEND_REPORT }));
      await screen.findByText(/could not be reported/);

      await fireEvent.changeText(
        screen.getByLabelText('Description, required'),
        'Off for four days.',
      );
      await fireEvent.press(screen.getByRole('button', { name: SEND_REPORT }));

      await waitFor(() => expect(mockedCreateReport).toHaveBeenCalledTimes(2));
      const [first, changed] = mockedCreateReport.mock.calls.map(([, , key]) => key);
      expect(changed).toMatch(UUID);
      expect(changed).not.toBe(first);
    });

    it('cannot be sent twice while a submission is in flight', async () => {
      const reply = deferred<ReportResult>();
      mockedCreateReport.mockReturnValue(reply.promise);
      // userEvent fires the handler without waiting for it, so the submission stays in flight.
      const user = userEvent.setup();
      await renderScreen();
      await fillIn('Street light off', 'Off for three days.');

      await user.press(screen.getByRole('button', { name: SEND_REPORT }));
      // Loading keeps the button and its name, and shows what it is doing.
      expect(await screen.findByText('Sending…')).toBeOnTheScreen();
      const sending = screen.getByRole('button', { name: SEND_REPORT });
      expect(sending).toBeBusy();
      await user.press(sending);

      expect(mockedCreateReport).toHaveBeenCalledTimes(1);
      await act(async () => reply.answer(CREATED));
      expect(await screen.findByText(REPORT_SENT)).toBeOnTheScreen();
      expect(mockedCreateReport).toHaveBeenCalledTimes(1);
    });

    it('sends the report, says so in place and refreshes "My reports"', async () => {
      mockedCreateReport.mockResolvedValue(CREATED);
      const { navigation, queryClient } = await renderScreen();
      queryClient.setQueryData(reportKeys.mine('open'), { pages: [], pageParams: [] });
      await fillIn('  Street light off  ', ' Off for three days. ');
      await fireEvent.press(await screen.findByRole('radio', { name: 'Street lighting' }));

      await fireEvent.press(screen.getByRole('button', { name: SEND_REPORT }));

      // D1: the form gives way to the result, never a system alert.
      expect(await screen.findByText(REPORT_SENT)).toBeOnTheScreen();
      expect(screen.getByText(WHAT_HAPPENS_NEXT)).toBeOnTheScreen();
      expect(Alert.alert).not.toHaveBeenCalled();
      expect(screen.queryByLabelText('Title, required')).not.toBeOnTheScreen();
      expect(screen.queryByRole('button', { name: SEND_REPORT })).not.toBeOnTheScreen();
      expect(mockedCreateReport).toHaveBeenCalledWith(
        expect.anything(),
        {
          title: 'Street light off',
          description: 'Off for three days.',
          categoryId: LIGHTING.id,
          location: { latitude: 36.7213, longitude: -4.4214, accuracy: 12.5 },
        },
        expect.stringMatching(UUID),
      );
      expect(queryClient.getQueryState(reportKeys.mine('open'))?.isInvalidated).toBe(true);

      await fireEvent.press(screen.getByRole('button', { name: 'See my reports' }));
      expect(navigation.navigate).toHaveBeenCalledWith('MyReports');
    });

    it('goes back to an empty form to report another incident', async () => {
      mockedCreateReport.mockResolvedValue(CREATED);
      await renderScreen();
      await fillIn('Street light off', 'Off for three days.');
      await fireEvent.press(await screen.findByRole('radio', { name: 'Street lighting' }));
      await fireEvent.press(screen.getByRole('button', { name: SEND_REPORT }));
      await screen.findByText(REPORT_SENT);

      await fireEvent.press(screen.getByRole('button', { name: 'Report another incident' }));

      expect(screen.queryByText(REPORT_SENT)).not.toBeOnTheScreen();
      expect(screen.getByLabelText('Title, required').props.value).toBe('');
      expect(screen.getByLabelText('Description, required').props.value).toBe('');
      expect(screen.getByRole('radio', { name: 'None' })).toBeChecked();
      expect(screen.getByRole('button', { name: SEND_REPORT })).toBeEnabled();
    });

    it('reads the position again for the next report, so an old fix is not shown as current', async () => {
      mockedCreateReport.mockResolvedValue(CREATED);
      await renderScreen();
      await fillIn('Street light off', 'Off for three days.');
      await fireEvent.press(screen.getByRole('button', { name: SEND_REPORT }));
      await screen.findByText(REPORT_SENT);
      jest.mocked(LOCATED.refreshLocation).mockClear();

      await fireEvent.press(screen.getByRole('button', { name: 'Report another incident' }));

      expect(LOCATED.refreshLocation).toHaveBeenCalledTimes(1);
    });

    it('shows an empty form and reads the position again when the citizen leaves the tab after sending', async () => {
      mockedCreateReport.mockResolvedValue(CREATED);
      const { blur } = await renderScreen();
      await fillIn('Street light off', 'Off for three days.');
      await fireEvent.press(screen.getByRole('button', { name: SEND_REPORT }));
      await screen.findByText(REPORT_SENT);
      jest.mocked(LOCATED.refreshLocation).mockClear();

      await blur();

      expect(screen.queryByText(REPORT_SENT)).not.toBeOnTheScreen();
      expect(screen.getByLabelText('Title, required').props.value).toBe('');
      expect(LOCATED.refreshLocation).toHaveBeenCalledTimes(1);
    });

    it('keeps what was typed when the citizen leaves the tab without having sent', async () => {
      const { blur } = await renderScreen();
      await fillIn('Street light off', 'Off for three days.');
      jest.mocked(LOCATED.refreshLocation).mockClear();

      await blur();

      expect(screen.getByLabelText('Title, required').props.value).toBe('Street light off');
      expect(LOCATED.refreshLocation).not.toHaveBeenCalled();
    });

    it('does not ask for the position again when the location is not allowed', async () => {
      mockedLocation.mockReturnValue(NO_GPS);
      mockedCreateReport.mockResolvedValue(CREATED);
      await renderScreen();
      await act(() => map().props.onDidFinishLoadingMap());
      await moveMapTo(-4.4246, 36.7187);
      await fillIn('Street light off', 'Off for three days.');
      await fireEvent.press(screen.getByRole('button', { name: SEND_REPORT }));
      await screen.findByText(REPORT_SENT);
      jest.mocked(NO_GPS.refreshLocation).mockClear();

      await fireEvent.press(screen.getByRole('button', { name: 'Report another incident' }));

      expect(NO_GPS.refreshLocation).not.toHaveBeenCalled();
    });

    it('moves the screen-reader focus to the result, as the send button leaves with the form', async () => {
      // The React Native preset already mocks it, so the calls of earlier tests are cleared.
      const focus = jest.spyOn(AccessibilityInfo, 'sendAccessibilityEvent').mockClear();
      mockedCreateReport.mockResolvedValue(CREATED);
      await renderScreen();
      await fillIn('Street light off', 'Off for three days.');

      await fireEvent.press(screen.getByRole('button', { name: SEND_REPORT }));
      await screen.findByText(REPORT_SENT);

      expect(focus).toHaveBeenCalledTimes(1);
      expect(focus).toHaveBeenCalledWith(expect.anything(), 'focus');
    });

    it('offers to add photos to the report just created (#193)', async () => {
      mockedCreateReport.mockResolvedValue(CREATED);
      const { navigation } = await renderScreen();
      await fillIn('Street light off', 'Off for three days.');

      await fireEvent.press(screen.getByRole('button', { name: SEND_REPORT }));

      await fireEvent.press(await screen.findByRole('button', { name: 'Add photos' }));
      expect(navigation.navigate).toHaveBeenCalledWith('MyReports', {
        screen: 'AddPhotos',
        params: { reportId: CREATED.ok ? CREATED.data.id : '' },
        initial: false,
      });
    });

    it('leaves out the accuracy when the device does not report it', async () => {
      mockedLocation.mockReturnValue({
        ...LOCATED,
        gpsFix: { latitude: 36.7213, longitude: -4.4214, accuracy: null },
      });
      mockedCreateReport.mockResolvedValue(CREATED);
      await renderScreen();
      await fillIn('Street light off', 'Off for three days.');

      // An accuracy the phone did not give is said in words, never shown as a value.
      expect(
        screen.getByText(
          'The pin is on your GPS position; the phone did not say how accurate it is. Move the map if the incident is somewhere else.',
        ),
      ).toBeOnTheScreen();
      await fireEvent.press(screen.getByRole('button', { name: SEND_REPORT }));

      await waitFor(() => expect(mockedCreateReport).toHaveBeenCalledTimes(1));
      expect(mockedCreateReport.mock.lastCall?.[1].location).toEqual({
        latitude: 36.7213,
        longitude: -4.4214,
      });
    });
  });

  describe('base map', () => {
    it('still sends the report with the GPS position when the map cannot load', async () => {
      mockedCreateReport.mockResolvedValue(CREATED);
      await renderScreen();
      await act(() => screen.getByTestId('maplibre-map').props.onDidFailLoadingMap());
      expect(screen.getByText(`${MAP_LOAD_FAILED} ${MAP_HINT_WITH_GPS}`)).toBeOnTheScreen();
      await fillIn('Street light off', 'Off for three days.');

      await fireEvent.press(screen.getByRole('button', { name: SEND_REPORT }));

      await waitFor(() => expect(mockedCreateReport).toHaveBeenCalledTimes(1));
      expect(mockedCreateReport.mock.lastCall?.[1].location).toEqual({
        latitude: 36.7213,
        longitude: -4.4214,
        accuracy: 12.5,
      });
    });
  });
});
