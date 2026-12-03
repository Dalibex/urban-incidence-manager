import { createNavigationContainerRef, NavigationContainer } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import {
  getAttachmentContent,
  getIncident,
  listIncidentAttachments,
  listIncidentStatusChanges,
  type ApiResult,
  type components,
  type LocalFile,
  type SessionMark,
} from '@urbanpulse/api-client';
import { act, fireEvent, screen, userEvent, waitFor } from '@testing-library/react-native';
import { durations } from '@urbanpulse/ui';
import type { ComponentProps, ReactNode } from 'react';
import { AccessibilityInfo, Alert, Animated, Linking } from 'react-native';

import { pickPhoto, type PickOutcome } from '../attachments/photo-picker';
import { PHOTO_LIMIT_REACHED, PHOTOS_NOT_ALLOWED } from '../session/messages';
import { failed, ok, onePage, renderWithQueries } from '../test-utils';
import {
  AddPhotosScreen,
  LEAVE_CANCEL,
  LEAVE_CONFIRM,
  LEAVE_MESSAGE,
  LEAVE_TITLE,
  PHOTO_ALREADY_ADDED,
  PHOTO_ALREADY_ADDED_ANNOUNCEMENT,
  PHOTO_UPLOADED,
  PHOTO_UPLOADED_ANNOUNCEMENT,
  PHOTO_WAITING,
} from './AddPhotosScreen';
import { IncidentDetailScreen } from './IncidentDetailScreen';
import type { MyReportsStackParamList } from '../navigation/MyReportsStack';

type Attachment = components['schemas']['AttachmentResponse'];

const mockUploadAttachment = jest.fn<
  Promise<ApiResult<Attachment>>,
  [string, LocalFile, (fraction: number) => void, SessionMark | undefined]
>();
// The screen only passes the mark on; what it means is tested in api-client.
const SESSION = { sessionEnds: 0 } as unknown as SessionMark;
const mockMarkSession = jest.fn<SessionMark, []>();

// Only the calls of the detail that shares the cache with the screen; the upload is mocked below.
jest.mock('@urbanpulse/api-client', () => ({
  // The real reading of the pages, over the mocked calls.
  readPages: jest.requireActual('@urbanpulse/api-client').readPages,
  getAttachmentContent: jest.fn(),
  getIncident: jest.fn(),
  listIncidentAttachments: jest.fn(),
  listIncidentStatusChanges: jest.fn(),
}));
// A Blob cannot be read here; what the conversion does is tested in its own file.
jest.mock('../attachments/blob-uri', () => ({
  blobToDataUri: jest.fn(async () => 'data:image/jpeg;base64,AAAA'),
}));
jest.mock('../attachments/photo-picker', () => ({ pickPhoto: jest.fn() }));
jest.mock('../attachments/upload-retry', () => ({
  ...jest.requireActual('../attachments/upload-retry'),
  // The automatic retries still happen, without waiting.
  RETRY_DELAYS_MS: [0, 0],
}));
jest.mock('../session/SessionContext', () => ({
  useSession: () => ({
    api: {},
    uploadAttachment: mockUploadAttachment,
    markSession: mockMarkSession,
  }),
}));

const mockedPickPhoto = jest.mocked(pickPhoto);
const mockedGetIncident = jest.mocked(getIncident);
const mockedListAttachments = jest.mocked(listIncidentAttachments);

const INCIDENT_ID = '3f1c2a9e-7b4d-4c1a-9e2f-5d6b7a8c9d0e';
const PHOTO: LocalFile = { uri: 'file:///resized.jpg', name: 'IMG_0001.jpg', type: 'image/jpeg' };
const OTHER_PHOTO: LocalFile = {
  uri: 'file:///resized-2.jpg',
  name: 'IMG_0002.jpg',
  type: 'image/jpeg',
};
const ATTACHMENT: Attachment = {
  id: 'c4d5e6f7-a8b9-4c0d-9e1f-2a3b4c5d6e7f',
  fileName: 'IMG_0001.jpg',
  contentType: 'image/jpeg',
  size: 412_000,
  uploadedAt: '2026-11-02T10:00:12Z',
};
const OTHER_ATTACHMENT: Attachment = {
  ...ATTACHMENT,
  id: 'd5e6f7a8-b9c0-4d1e-8f2a-3b4c5d6e7f80',
  fileName: 'IMG_0002.jpg',
};

// The report the detail shows; past REPORTED, so it offers no "Add photos" button of its own.
const INCIDENT: components['schemas']['IncidentResponse'] = {
  id: INCIDENT_ID,
  title: 'Street light off',
  description: 'The light has been off for three nights.',
  status: 'VALIDATED',
  category: null,
  location: {
    latitude: 36.721,
    longitude: -4.4208,
    accuracy: 8,
    address: 'Calle Larios 12',
    addressStatus: 'AVAILABLE',
    addressSource: null,
    neighborhood: 'Centro Histórico',
    district: 'Centro',
    districtStatus: 'AVAILABLE',
    districtSource: {
      name: 'Open Data Málaga',
      attribution: 'Ayuntamiento de Málaga, datosabiertos.malaga.eu',
      url: 'https://datosabiertos.malaga.eu/',
    },
  },
  reportedAt: '2026-11-02T09:58:31Z',
  updatedAt: '2026-11-02T09:58:31Z',
  closedAt: null,
  mergedIntoId: null,
};

/** A call that stays in flight until the test answers it. */
function deferred<T>() {
  let answer: (value: T) => void = () => undefined;
  const promise = new Promise<T>((resolve) => {
    answer = resolve;
  });
  return { promise, answer };
}

function reduceMotion(enabled: boolean) {
  jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(enabled);
}

const Stack = createNativeStackNavigator<MyReportsStackParamList>();
const navigationRef = createNavigationContainerRef<MyReportsStackParamList>();

/**
 * The screen on a real stack, above the list, as the app shows it: leaving it is a navigation the
 * screen can hold back. `beside` renders next to it, on the same screen of the stack.
 */
function screenElement(beside?: ReactNode) {
  return (
    <NavigationContainer
      ref={navigationRef}
      initialState={{
        routes: [
          { name: 'ReportList' },
          { name: 'AddPhotos', params: { incidentId: INCIDENT_ID } },
        ],
      }}
    >
      <Stack.Navigator screenOptions={{ headerShown: false }}>
        <Stack.Screen name="ReportList" component={() => null} />
        <Stack.Screen name="AddPhotos">
          {(props) => (
            <>
              {beside}
              <AddPhotosScreen {...props} />
            </>
          )}
        </Stack.Screen>
      </Stack.Navigator>
    </NavigationContainer>
  );
}

async function renderScreen() {
  return renderWithQueries(screenElement());
}

/** Chooses a photo; the upload starts on its own, with no other tap. */
async function pickFrom(button: 'Take a photo' | 'Choose from gallery', photo = PHOTO) {
  mockedPickPhoto.mockResolvedValueOnce({ kind: 'photo', photo });
  const tiles = screen.queryAllByLabelText(/^Chosen photo/).length;
  await fireEvent.press(screen.getByRole('button', { name: button }));
  await waitFor(() => expect(screen.getAllByLabelText(/^Chosen photo/)).toHaveLength(tiles + 1));
}

/** The progress callback of the nth upload call, counted from 0. */
function progressOf(call: number) {
  const onProgress = mockUploadAttachment.mock.calls[call]?.[2];
  if (onProgress === undefined) {
    throw new Error(`No upload call ${call}`);
  }
  return onProgress;
}

beforeEach(() => {
  reduceMotion(false);
  mockUploadAttachment.mockReset();
  mockMarkSession.mockReset().mockReturnValue(SESSION);
  mockedPickPhoto.mockReset().mockResolvedValue({ kind: 'photo', photo: PHOTO });
  mockedGetIncident.mockReset().mockResolvedValue(ok(INCIDENT));
  jest
    .mocked(listIncidentStatusChanges)
    .mockReset()
    .mockResolvedValue(ok(onePage([])));
  mockedListAttachments.mockReset().mockResolvedValue(ok([]));
  jest
    .mocked(getAttachmentContent)
    .mockReset()
    .mockResolvedValue(ok(new Blob(['x'])));
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe('AddPhotosScreen', () => {
  it.each([
    ['Take a photo', 'camera'],
    ['Choose from gallery', 'library'],
  ] as const)(
    'uploads a photo from "%s" as soon as it is chosen (#67 T2)',
    async (button, source) => {
      const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility');
      mockUploadAttachment.mockResolvedValue(ok(ATTACHMENT));
      await renderScreen();

      await pickFrom(button);

      expect(await screen.findByText(PHOTO_UPLOADED)).toBeOnTheScreen();
      expect(mockedPickPhoto).toHaveBeenCalledWith(source);
      expect(mockUploadAttachment).toHaveBeenCalledWith(
        INCIDENT_ID,
        PHOTO,
        expect.any(Function),
        SESSION,
      );
      expect(screen.getByLabelText('Chosen photo 1')).toBeOnTheScreen();
      expect(announce).toHaveBeenCalledWith(PHOTO_UPLOADED_ANNOUNCEMENT);
    },
  );

  // #279, T5: the detail and the list show the new photo without a manual refresh.
  describe('with the detail of the report on the same cache (#279 T5)', () => {
    async function renderWithDetail() {
      await renderWithQueries(
        screenElement(
          <IncidentDetailScreen
            navigation={{} as ComponentProps<typeof IncidentDetailScreen>['navigation']}
            route={{
              key: 'ReportDetail',
              name: 'ReportDetail',
              params: { incidentId: INCIDENT_ID },
            }}
          />,
        ),
      );
      await screen.findByText('History');
      // The detail and the count of this screen share the one query of the photos.
      await waitFor(() => expect(mockedListAttachments).toHaveBeenCalledTimes(1));
    }

    it('shows the uploaded photo in the detail', async () => {
      mockUploadAttachment.mockResolvedValue(ok(ATTACHMENT));
      await renderWithDetail();
      expect(screen.queryByLabelText('Photo 1 of 1')).not.toBeOnTheScreen();
      mockedListAttachments.mockResolvedValue(ok([ATTACHMENT]));

      await pickFrom('Choose from gallery');

      expect(await screen.findByLabelText('Photo 1 of 1')).toBeOnTheScreen();
    });

    it('asks for the photos again only after an upload that worked', async () => {
      mockUploadAttachment.mockResolvedValue(failed({ kind: 'network' }));
      await renderWithDetail();

      await pickFrom('Choose from gallery');
      const tryAgain = await screen.findByRole('button', { name: 'Try again' });
      expect(mockedListAttachments).toHaveBeenCalledTimes(1);

      mockUploadAttachment.mockResolvedValue(ok(ATTACHMENT));
      mockedListAttachments.mockResolvedValue(ok([ATTACHMENT]));
      await fireEvent.press(tryAgain);

      expect(await screen.findByLabelText('Photo 1 of 1')).toBeOnTheScreen();
      expect(mockedListAttachments).toHaveBeenCalledTimes(2);
    });
  });

  it('uploads two photos one after the other, each with its own progress', async () => {
    const first = deferred<ApiResult<Attachment>>();
    const second = deferred<ApiResult<Attachment>>();
    mockUploadAttachment.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    await renderScreen();

    await pickFrom('Choose from gallery');
    // The buttons stay on while a photo uploads: the next one waits its turn.
    await pickFrom('Take a photo', OTHER_PHOTO);
    await act(async () => progressOf(0)(0.4));

    expect(screen.getByText('Uploading… 40%')).toBeOnTheScreen();
    expect(
      screen.getByRole('progressbar', { name: 'Upload progress of chosen photo 1' }),
    ).toHaveAccessibilityValue({ now: 40 });
    expect(screen.getByText(PHOTO_WAITING)).toBeOnTheScreen();
    expect(mockUploadAttachment).toHaveBeenCalledTimes(1);

    await act(async () => first.answer(ok(ATTACHMENT)));
    await waitFor(() => expect(mockUploadAttachment).toHaveBeenCalledTimes(2));
    expect(mockUploadAttachment.mock.calls[1]?.[1]).toBe(OTHER_PHOTO);
    await act(async () => progressOf(1)(0.7));

    expect(screen.getByText(PHOTO_UPLOADED)).toBeOnTheScreen();
    expect(screen.getByText('Uploading… 70%')).toBeOnTheScreen();
    expect(
      screen.getByRole('progressbar', { name: 'Upload progress of chosen photo 2' }),
    ).toHaveAccessibilityValue({ now: 70 });

    await act(async () => second.answer(ok(OTHER_ATTACHMENT)));
    expect(await screen.findAllByText(PHOTO_UPLOADED)).toHaveLength(2);
    expect(screen.queryByRole('progressbar')).not.toBeOnTheScreen();
    expect(mockMarkSession).toHaveBeenCalledTimes(2);
  });

  it('opens the picker once when "Take a photo" is tapped twice', async () => {
    const user = userEvent.setup();
    const outcome = deferred<PickOutcome>();
    mockedPickPhoto.mockReturnValue(outcome.promise);
    mockUploadAttachment.mockResolvedValue(ok(ATTACHMENT));
    await renderScreen();
    const takePhoto = screen.getByRole('button', { name: 'Take a photo' });

    await user.press(takePhoto);
    await user.press(takePhoto);
    await act(async () => outcome.answer({ kind: 'photo', photo: PHOTO }));

    expect(await screen.findByText(PHOTO_UPLOADED)).toBeOnTheScreen();
    expect(mockedPickPhoto).toHaveBeenCalledTimes(1);
    expect(mockUploadAttachment).toHaveBeenCalledTimes(1);
  });

  it('retries on its own and succeeds without bothering the citizen', async () => {
    mockUploadAttachment
      .mockResolvedValueOnce(failed({ kind: 'network' }))
      .mockResolvedValueOnce(ok(ATTACHMENT));
    await renderScreen();

    await pickFrom('Choose from gallery');

    expect(await screen.findByText(PHOTO_UPLOADED)).toBeOnTheScreen();
    expect(mockUploadAttachment).toHaveBeenCalledTimes(2);
    expect(screen.queryByText(/could not be uploaded/)).not.toBeOnTheScreen();
  });

  // #259: no retry is sent with the session of someone who signed in during the wait.
  it('passes the session of the first attempt to every retry', async () => {
    mockUploadAttachment
      .mockResolvedValueOnce(failed({ kind: 'network' }))
      .mockResolvedValueOnce(ok(ATTACHMENT));
    await renderScreen();

    await pickFrom('Choose from gallery');

    expect(await screen.findByText(PHOTO_UPLOADED)).toBeOnTheScreen();
    expect(mockMarkSession).toHaveBeenCalledTimes(1);
    expect(mockUploadAttachment.mock.calls.map((call) => call[3])).toEqual([SESSION, SESSION]);
  });

  it('says on the tile that the report is saved without the photo when the retries run out, and logs it (#67 T14)', async () => {
    const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility');
    mockUploadAttachment.mockResolvedValue(failed({ kind: 'network' }));
    await renderScreen();

    await pickFrom('Choose from gallery');

    expect(await screen.findByText(/Your report is saved without it/)).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Remove' })).not.toBeOnTheScreen();
    expect(mockUploadAttachment).toHaveBeenCalledTimes(3);
    expect(console.warn).toHaveBeenCalledWith('Photo upload failed', {
      incidentId: INCIDENT_ID,
      failure: { kind: 'network' },
    });
    expect(announce).toHaveBeenCalledWith(expect.stringMatching(/Your report is saved without it/));
  });

  it('uploads the same photo once more when the citizen tries again (#67 T3)', async () => {
    mockUploadAttachment.mockResolvedValue(failed({ kind: 'network' }));
    await renderScreen();
    await pickFrom('Choose from gallery');
    const tryAgain = await screen.findByRole('button', { name: 'Try again' });
    mockUploadAttachment.mockReset().mockResolvedValue(ok(ATTACHMENT));

    await fireEvent.press(tryAgain);

    expect(await screen.findByText(PHOTO_UPLOADED)).toBeOnTheScreen();
    expect(mockUploadAttachment).toHaveBeenCalledTimes(1);
    expect(mockUploadAttachment).toHaveBeenCalledWith(
      INCIDENT_ID,
      PHOTO,
      expect.any(Function),
      SESSION,
    );
    expect(screen.getAllByLabelText(/^Chosen photo/)).toHaveLength(1);
    expect(screen.queryByText(/could not be uploaded/)).not.toBeOnTheScreen();
  });

  it('says so on the tile of a photo the API already had', async () => {
    const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility');
    mockUploadAttachment.mockResolvedValue(ok(ATTACHMENT));
    await renderScreen();
    await pickFrom('Choose from gallery');
    await screen.findByText(PHOTO_UPLOADED);
    announce.mockClear();

    await pickFrom('Choose from gallery');

    expect(await screen.findByText(PHOTO_ALREADY_ADDED)).toBeOnTheScreen();
    expect(screen.getAllByText(PHOTO_UPLOADED)).toHaveLength(1);
    expect(screen.getByLabelText('Chosen photo 1')).toBeOnTheScreen();
    expect(screen.getByLabelText('Chosen photo 2')).toBeOnTheScreen();
    expect(announce).toHaveBeenCalledWith(PHOTO_ALREADY_ADDED_ANNOUNCEMENT);
    expect(announce).not.toHaveBeenCalledWith(PHOTO_UPLOADED_ANNOUNCEMENT);
  });

  it('says so on the tile of a photo added on an earlier visit', async () => {
    mockedListAttachments.mockResolvedValue(ok([ATTACHMENT]));
    mockUploadAttachment.mockResolvedValue(ok(ATTACHMENT));
    await renderScreen();
    expect(await screen.findByText('This report has 1 photo.')).toBeOnTheScreen();

    await pickFrom('Choose from gallery');

    expect(await screen.findByText(PHOTO_ALREADY_ADDED)).toBeOnTheScreen();
    expect(screen.queryByText(PHOTO_UPLOADED)).not.toBeOnTheScreen();
  });

  // #259: a photo waiting in the queue belongs to the session that chose it, not to whoever holds
  // the phone when its turn comes; a retry by hand belongs to the session that tapped it.
  it('marks the session when each photo is chosen and when Try again is tapped', async () => {
    const markOfA = { sessionEnds: 1 } as unknown as SessionMark;
    const markOfB = { sessionEnds: 2 } as unknown as SessionMark;
    const markOfRetry = { sessionEnds: 3 } as unknown as SessionMark;
    const first = deferred<ApiResult<Attachment>>();
    mockMarkSession
      .mockReturnValueOnce(markOfA)
      .mockReturnValueOnce(markOfB)
      .mockReturnValueOnce(markOfRetry);
    mockUploadAttachment
      .mockReturnValueOnce(first.promise)
      .mockResolvedValueOnce(failed({ kind: 'problem', status: 429, code: undefined }))
      .mockResolvedValueOnce(ok(OTHER_ATTACHMENT));
    await renderScreen();

    await pickFrom('Choose from gallery');
    await pickFrom('Choose from gallery', OTHER_PHOTO);
    expect(mockMarkSession).toHaveBeenCalledTimes(2);
    await act(async () => first.answer(ok(ATTACHMENT)));
    await fireEvent.press(await screen.findByRole('button', { name: 'Try again' }));

    expect(await screen.findAllByText(PHOTO_UPLOADED)).toHaveLength(2);
    expect(mockUploadAttachment.mock.calls.map((call) => [call[1], call[3]])).toEqual([
      [PHOTO, markOfA],
      [OTHER_PHOTO, markOfB],
      [OTHER_PHOTO, markOfRetry],
    ]);
  });

  it('offers to try a 429 again by hand, without retrying it on its own', async () => {
    mockUploadAttachment.mockResolvedValue(
      failed({ kind: 'problem', status: 429, code: undefined }),
    );
    await renderScreen();

    await pickFrom('Choose from gallery');

    expect(await screen.findByRole('button', { name: 'Try again' })).toBeOnTheScreen();
    expect(screen.getByText(/Wait a few minutes and try again/)).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Remove' })).not.toBeOnTheScreen();
    expect(mockUploadAttachment).toHaveBeenCalledTimes(1);
  });

  it('sends a photo once when Try again is tapped twice in a row', async () => {
    mockUploadAttachment.mockResolvedValue(failed({ kind: 'network' }));
    await renderScreen();
    await pickFrom('Choose from gallery');
    const tryAgain = await screen.findByRole('button', { name: 'Try again' });
    const retry = deferred<ApiResult<Attachment>>();
    mockUploadAttachment.mockReset().mockReturnValue(retry.promise);

    // Both taps land in the same frame, before the tile re-renders without its button: the press
    // handler of `Pressable` is called twice with no render in between.
    const tap = { nativeEvent: {}, persist: () => undefined };
    await act(async () => {
      tryAgain.props.onClick(tap);
      tryAgain.props.onClick(tap);
    });
    await act(async () => retry.answer(ok(ATTACHMENT)));

    expect(await screen.findByText(PHOTO_UPLOADED)).toBeOnTheScreen();
    expect(mockUploadAttachment).toHaveBeenCalledTimes(1);
  });

  it('offers to remove a photo that is too large, without retrying it', async () => {
    mockUploadAttachment.mockResolvedValue(
      failed({ kind: 'problem', status: 413, code: 'FILE_TOO_LARGE' }),
    );
    await renderScreen();
    await pickFrom('Choose from gallery');

    const remove = await screen.findByRole('button', { name: 'Remove' });
    expect(screen.getByText(/The photo is too large/)).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeOnTheScreen();
    expect(mockUploadAttachment).toHaveBeenCalledTimes(1);

    await fireEvent.press(remove);

    expect(screen.queryByLabelText(/^Chosen photo/)).not.toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Take a photo' })).toBeOnTheScreen();
  });

  it.each([
    [422, 'VALIDATION_FAILED', PHOTO_LIMIT_REACHED],
    [409, 'ATTACHMENT_NOT_ALLOWED', PHOTOS_NOT_ALLOWED],
  ])(
    'takes no more photos after a %i %s, and fails the ones still waiting',
    async (status, code, message) => {
      const first = deferred<ApiResult<Attachment>>();
      mockUploadAttachment.mockReturnValueOnce(first.promise);
      await renderScreen();
      await pickFrom('Choose from gallery');
      await pickFrom('Choose from gallery', OTHER_PHOTO);

      await act(async () => first.answer(failed({ kind: 'problem', status, code })));

      // Once in the footer, and on each of the two tiles.
      expect(await screen.findAllByText(message)).toHaveLength(3);
      expect(screen.queryByRole('button', { name: 'Take a photo' })).not.toBeOnTheScreen();
      expect(screen.queryByRole('button', { name: 'Choose from gallery' })).not.toBeOnTheScreen();
      expect(screen.getAllByRole('button', { name: 'Remove' })).toHaveLength(2);
      expect(screen.queryByText(PHOTO_WAITING)).not.toBeOnTheScreen();
      expect(mockUploadAttachment).toHaveBeenCalledTimes(1);
    },
  );

  it('says how many photos the report has', async () => {
    mockedListAttachments.mockResolvedValue(ok([ATTACHMENT, OTHER_ATTACHMENT]));
    await renderScreen();

    expect(await screen.findByText('This report has 2 photos.')).toBeOnTheScreen();
  });

  it('leaves the count out when the photos cannot be listed, and still takes photos', async () => {
    mockedListAttachments.mockResolvedValue(failed({ kind: 'network' }));
    mockUploadAttachment.mockResolvedValue(ok(ATTACHMENT));
    await renderScreen();
    await waitFor(() => expect(mockedListAttachments).toHaveBeenCalled());

    await pickFrom('Choose from gallery');

    expect(await screen.findByText(PHOTO_UPLOADED)).toBeOnTheScreen();
    expect(screen.queryByText(/This report has/)).not.toBeOnTheScreen();
  });

  it('brings a new tile in from a smaller, transparent start', async () => {
    const timing = jest.spyOn(Animated, 'timing');
    mockUploadAttachment.mockResolvedValue(ok(ATTACHMENT));
    await renderScreen();

    await pickFrom('Choose from gallery');

    expect(timing).toHaveBeenCalledTimes(2);
    expect(timing).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ toValue: 1, duration: durations.overlay, useNativeDriver: true }),
    );
  });

  it('shows a new tile at once when the phone asks for less motion', async () => {
    reduceMotion(true);
    const timing = jest.spyOn(Animated, 'timing');
    mockUploadAttachment.mockResolvedValue(ok(ATTACHMENT));
    await renderScreen();

    await pickFrom('Choose from gallery');

    expect(await screen.findByText(PHOTO_UPLOADED)).toBeOnTheScreen();
    expect(timing).not.toHaveBeenCalled();
  });

  it('keeps uploading after the citizen leaves the screen', async () => {
    const reply = deferred<ApiResult<Attachment>>();
    mockUploadAttachment.mockReturnValue(reply.promise);
    const queryClient = await renderScreen();
    const invalidate = jest.spyOn(queryClient, 'invalidateQueries');
    const error = jest.spyOn(console, 'error');
    await pickFrom('Choose from gallery');

    await screen.unmount();
    await act(async () => reply.answer(ok(ATTACHMENT)));

    await waitFor(() => expect(invalidate).toHaveBeenCalled());
    expect(error).not.toHaveBeenCalled();
  });

  it('does not announce anything once the screen is gone and the upload finishes', async () => {
    // The React Native jest mock keeps its calls across tests: count only this one's.
    const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockClear();
    const reply = deferred<ApiResult<Attachment>>();
    mockUploadAttachment.mockReturnValue(reply.promise);
    const queryClient = await renderScreen();
    const invalidate = jest.spyOn(queryClient, 'invalidateQueries');
    const error = jest.spyOn(console, 'error');
    await pickFrom('Choose from gallery');

    await screen.unmount();
    await act(async () => reply.answer(ok(ATTACHMENT)));
    await waitFor(() => expect(invalidate).toHaveBeenCalled());

    expect(announce).not.toHaveBeenCalled();
    expect(error).not.toHaveBeenCalled();
  });

  it('does not announce a failure once the screen is gone', async () => {
    const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockClear();
    const reply = deferred<ApiResult<Attachment>>();
    mockUploadAttachment.mockReturnValue(reply.promise);
    await renderScreen();
    await pickFrom('Choose from gallery');

    await screen.unmount();
    await act(async () => reply.answer(failed({ kind: 'problem', status: 403, code: undefined })));

    await waitFor(() => expect(console.warn).toHaveBeenCalled());
    expect(announce).not.toHaveBeenCalled();
  });

  it('keeps uploading a photo chosen while another uploads, and queues a retried one after it', async () => {
    const firstAttempt = deferred<ApiResult<Attachment>>();
    const photoB = deferred<ApiResult<Attachment>>();
    let attemptsOfA = 0;
    mockUploadAttachment.mockImplementation(async (_incident, photo) => {
      if (photo === OTHER_PHOTO) {
        return photoB.promise;
      }
      attemptsOfA += 1;
      // The first attempt stays in flight; the automatic retries fail on the spot.
      return attemptsOfA === 1 ? firstAttempt.promise : failed({ kind: 'network' });
    });
    await renderScreen();
    await pickFrom('Choose from gallery');
    await pickFrom('Choose from gallery', OTHER_PHOTO);

    await act(async () => firstAttempt.answer(failed({ kind: 'network' })));

    // A ran out of retries (3 attempts) and B started: one upload at a time, in order.
    const tryAgain = await screen.findByRole('button', { name: 'Try again' });
    await waitFor(() => expect(mockUploadAttachment).toHaveBeenCalledTimes(4));
    expect(mockUploadAttachment.mock.calls[3]?.[1]).toBe(OTHER_PHOTO);

    // A would succeed now, but B still holds the one upload slot.
    mockUploadAttachment.mockImplementation(async (_incident, photo) =>
      photo === OTHER_PHOTO ? photoB.promise : ok(ATTACHMENT),
    );
    await fireEvent.press(tryAgain);
    expect(mockUploadAttachment).toHaveBeenCalledTimes(4);

    await act(async () => photoB.answer(ok(OTHER_ATTACHMENT)));

    await waitFor(() => expect(mockUploadAttachment).toHaveBeenCalledTimes(5));
    expect(mockUploadAttachment.mock.calls[4]?.[1]).toBe(PHOTO);
    expect(await screen.findAllByText(PHOTO_UPLOADED)).toHaveLength(2);
  });

  describe('when the citizen leaves the screen', () => {
    async function goBack() {
      await act(async () => navigationRef.goBack());
    }

    function isShowing() {
      return navigationRef.getCurrentRoute()?.name === 'AddPhotos';
    }

    it('asks first while a photo uploads, and stays when the citizen says so', async () => {
      const alert = jest.spyOn(Alert, 'alert');
      mockUploadAttachment.mockReturnValue(deferred<ApiResult<Attachment>>().promise);
      await renderScreen();
      await pickFrom('Choose from gallery');

      await goBack();

      expect(alert).toHaveBeenCalledWith(
        LEAVE_TITLE,
        LEAVE_MESSAGE,
        [
          expect.objectContaining({ text: LEAVE_CANCEL, style: 'cancel' }),
          expect.objectContaining({ text: LEAVE_CONFIRM, style: 'destructive' }),
        ],
        expect.anything(),
      );
      await act(async () => alert.mock.calls[0]?.[2]?.[0]?.onPress?.());
      expect(isShowing()).toBe(true);
      expect(screen.getByLabelText('Chosen photo 1')).toBeOnTheScreen();
    });

    it('drops the photos still waiting and lets the one in flight finish', async () => {
      const alert = jest.spyOn(Alert, 'alert');
      const first = deferred<ApiResult<Attachment>>();
      mockUploadAttachment.mockReturnValueOnce(first.promise);
      await renderScreen();
      await pickFrom('Choose from gallery');
      await pickFrom('Choose from gallery', OTHER_PHOTO);

      await goBack();
      await act(async () => alert.mock.calls[0]?.[2]?.[1]?.onPress?.());
      expect(isShowing()).toBe(false);
      await act(async () => first.answer(ok(ATTACHMENT)));

      expect(mockUploadAttachment).toHaveBeenCalledTimes(1);
      expect(mockUploadAttachment).toHaveBeenCalledWith(
        INCIDENT_ID,
        PHOTO,
        expect.any(Function),
        SESSION,
      );
    });

    it.each<[string, ApiResult<Attachment>]>([
      ['uploaded', ok(ATTACHMENT)],
      ['failed', failed({ kind: 'problem', status: 403, code: undefined })],
    ])('does not ask when every photo is %s', async (_state, result) => {
      const alert = jest.spyOn(Alert, 'alert');
      mockUploadAttachment.mockResolvedValue(result);
      await renderScreen();
      await pickFrom('Choose from gallery');
      await waitFor(() => expect(screen.queryByText(PHOTO_WAITING)).not.toBeOnTheScreen());
      await waitFor(() => expect(screen.queryByText(/^Uploading/)).not.toBeOnTheScreen());

      await goBack();

      expect(alert).not.toHaveBeenCalled();
      expect(isShowing()).toBe(false);
    });

    it('does not ask when no photo was chosen', async () => {
      const alert = jest.spyOn(Alert, 'alert');
      await renderScreen();

      await goBack();

      expect(alert).not.toHaveBeenCalled();
      expect(isShowing()).toBe(false);
    });
  });

  it('points to the settings when the camera permission is refused', async () => {
    mockedPickPhoto.mockResolvedValue({ kind: 'denied' });
    const openSettings = jest.spyOn(Linking, 'openSettings').mockResolvedValue(undefined);
    await renderScreen();

    await fireEvent.press(screen.getByRole('button', { name: 'Take a photo' }));
    await fireEvent.press(await screen.findByRole('button', { name: 'Open settings' }));

    expect(screen.getByText(/cannot use the camera/)).toBeOnTheScreen();
    expect(openSettings).toHaveBeenCalled();
    expect(mockUploadAttachment).not.toHaveBeenCalled();
  });

  it('uploads nothing when the citizen cancels the picker', async () => {
    mockedPickPhoto.mockResolvedValue({ kind: 'cancelled' });
    await renderScreen();

    await fireEvent.press(screen.getByRole('button', { name: 'Choose from gallery' }));

    await waitFor(() => expect(mockedPickPhoto).toHaveBeenCalled());
    expect(screen.queryByLabelText(/^Chosen photo/)).not.toBeOnTheScreen();
    expect(mockUploadAttachment).not.toHaveBeenCalled();
  });

  it('shows an error when the photo cannot be prepared', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    mockedPickPhoto.mockRejectedValue(new Error('decode failed'));
    await renderScreen();

    await fireEvent.press(screen.getByRole('button', { name: 'Choose from gallery' }));

    expect(await screen.findByText(/could not be prepared/)).toBeOnTheScreen();
  });
});
