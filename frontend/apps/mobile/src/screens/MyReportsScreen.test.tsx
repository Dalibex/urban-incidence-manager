import {
  getAttachmentContent,
  getAttachmentThumbnail,
  listReportAttachments,
  listReports,
  type components,
  type ReportListQuery,
} from '@urbanpulse/api-client';
import { formatInstant, SKELETON_DELAY_MS } from '@urbanpulse/ui';
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import type { ComponentProps } from 'react';

import { failed, ok, renderWithQueries } from '../test-utils';
import { MyReportsScreen } from './MyReportsScreen';

jest.mock('@urbanpulse/api-client', () => ({
  // The real reading of the pages, over the mocked calls.
  readPages: jest.requireActual('@urbanpulse/api-client').readPages,
  getAttachmentContent: jest.fn(),
  getAttachmentThumbnail: jest.fn(),
  listReportAttachments: jest.fn(),
  listReports: jest.fn(),
}));
// A Blob cannot be read here; what the conversion does is tested in its own file.
jest.mock('../attachments/blob-uri', () => ({
  blobToDataUri: jest.fn(async () => 'data:image/jpeg;base64,AAAA'),
}));
jest.mock('../session/SessionContext', () => ({ useSession: () => ({ api: {} }) }));
// Rendered without a navigator: coming back into focus is not part of these tests.
jest.mock('@react-navigation/native', () => ({ useFocusEffect: jest.fn() }));
// The iOS chevron would load its font, which Jest cannot.
jest.mock('@expo/vector-icons', () => ({ Feather: () => null, Ionicons: () => null }));

type Report = components['schemas']['ReportResponse'];
type Attachment = components['schemas']['AttachmentResponse'];
type Navigation = ComponentProps<typeof MyReportsScreen>['navigation'];

const mockedListReports = jest.mocked(listReports);
const mockedListAttachments = jest.mocked(listReportAttachments);
const mockedGetContent = jest.mocked(getAttachmentContent);
const mockedGetThumbnail = jest.mocked(getAttachmentThumbnail);

function report(id: string, title: string, status: Report['incident']['status']): Report {
  return {
    id,
    title,
    description: 'What the citizen wrote.',
    category: null,
    location: { latitude: 36.7213, longitude: -4.4214, accuracy: 12.5 },
    reportedAt: '2026-11-02T09:58:31Z',
    thumbnailAttachmentId: null,
    incident: {
      status,
      category: null,
      place: {
        address: null,
        addressStatus: 'UNAVAILABLE',
        addressSource: null,
        neighborhood: null,
        district: null,
        districtStatus: 'OUTSIDE_AREA',
        districtSource: null,
      },
      reportedAt: '2026-11-02T09:58:31Z',
      updatedAt: '2026-11-02T09:58:31Z',
      closedAt: null,
    },
  };
}

function photo(id: string): Attachment {
  return {
    id,
    fileName: `${id}.jpg`,
    contentType: 'image/jpeg',
    size: 1000,
    uploadedAt: '2026-11-02T10:00:12Z',
  };
}

/** The API's answer: `pages` of reports, served by the requested page number. */
function serve(pages: Report[][]) {
  mockedListReports.mockImplementation(async (_api, query: ReportListQuery = {}) => {
    const number = query.page ?? 0;
    const content = pages[number] ?? [];
    return ok({
      content,
      page: {
        number,
        size: 100,
        totalElements: pages.flat().length,
        totalPages: pages.length,
      },
    });
  });
}

/** The photos of each report, by its id; a report not listed has none. */
function photosOf(photos: Record<string, Attachment[]>) {
  mockedListAttachments.mockImplementation(async (_api, reportId) => ok(photos[reportId] ?? []));
}

async function renderScreen() {
  const navigation = { navigate: jest.fn() };
  const queryClient = await renderWithQueries(
    <MyReportsScreen
      navigation={navigation as unknown as Navigation}
      route={{ key: 'ReportList', name: 'ReportList' }}
    />,
  );
  return { navigation, queryClient };
}

/** A call that never answers, to keep a fetch running. */
function pending<T>(): Promise<T> {
  return new Promise(() => undefined);
}

beforeEach(() => {
  mockedListReports.mockReset();
  photosOf({});
  mockedGetContent.mockReset().mockResolvedValue(ok(new Blob(['x'])));
  mockedGetThumbnail.mockReset().mockResolvedValue(ok(new Blob(['x'])));
});

describe('MyReportsScreen', () => {
  it('reads every page of reports and shows the open ones (#68 T3)', async () => {
    serve([
      [report('a', 'Street light off', 'REPORTED'), report('b', 'Pothole', 'IN_PROGRESS')],
      [report('c', 'Broken bench', 'RESOLVED'), report('z', 'Graffiti cleaned', 'CLOSED')],
    ]);
    await renderScreen();

    expect(await screen.findByText('Broken bench')).toBeOnTheScreen();
    expect(screen.getByText('Street light off')).toBeOnTheScreen();
    expect(screen.getByText('Pothole')).toBeOnTheScreen();
    expect(screen.queryByText('Graffiti cleaned')).not.toBeOnTheScreen();
    expect(mockedListReports.mock.calls.map(([, query]) => query)).toEqual([
      { page: 0, size: 100 },
      { page: 1, size: 100 },
    ]);
    expect(screen.getByText("That's all.")).toBeOnTheScreen();
  });

  it('switches to the closed reports without asking the API again (#68 T3)', async () => {
    serve([
      [report('a', 'Street light off', 'REPORTED'), report('z', 'Graffiti cleaned', 'CLOSED')],
    ]);
    await renderScreen();
    expect(await screen.findByText('Street light off')).toBeOnTheScreen();

    await fireEvent.press(screen.getByRole('tab', { name: 'Closed' }));

    expect(await screen.findByText('Graffiti cleaned')).toBeOnTheScreen();
    expect(screen.queryByText('Street light off')).not.toBeOnTheScreen();
    expect(mockedListReports).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('tab', { name: 'Closed' })).toBeSelected();
  });

  // #339: a report joined to another one follows the incident it belongs to now.
  it('shows a joined report with the status of the incident it belongs to now', async () => {
    serve([[report('a', 'Street light off', 'ASSIGNED')]]);
    await renderScreen();

    expect(
      await screen.findByRole('button', { name: /^Street light off, Assigned/ }),
    ).toBeOnTheScreen();
    expect(screen.queryByText('Merged')).not.toBeOnTheScreen();
  });

  it('opens the detail of the pressed report', async () => {
    serve([[report('a', 'Street light off', 'REPORTED')]]);
    const { navigation } = await renderScreen();

    await fireEvent.press(await screen.findByRole('button', { name: /^Street light off/ }));

    expect(navigation.navigate).toHaveBeenCalledWith('ReportDetail', { reportId: 'a' });
  });

  it('says so when there are no reports and offers to report one (#68 T1)', async () => {
    serve([]);
    const { navigation } = await renderScreen();

    expect(await screen.findByText('You have no open reports')).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole('button', { name: 'Report an incident' }));

    expect(navigation.navigate).toHaveBeenCalledWith('NewReport');
  });

  it('says no report is closed yet, without offering to report one', async () => {
    serve([]);
    await renderScreen();
    await screen.findByText('You have no open reports');

    await fireEvent.press(screen.getByRole('tab', { name: 'Closed' }));

    expect(await screen.findByText('None of your reports is closed yet')).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Report an incident' })).not.toBeOnTheScreen();
  });

  // #174
  it('draws the rows while the first page loads, below the groups', async () => {
    jest.useFakeTimers();
    try {
      mockedListReports.mockReturnValue(pending());
      await renderScreen();

      expect(screen.getByRole('progressbar', { name: 'Loading your reports' })).toBeOnTheScreen();
      await act(async () => {
        jest.advanceTimersByTime(SKELETON_DELAY_MS);
      });
      expect(screen.getByTestId('skeleton')).toBeOnTheScreen();
      expect(screen.getByRole('tab', { name: 'Closed' })).toBeOnTheScreen();
    } finally {
      jest.useRealTimers();
    }
  });

  it('explains a failure and loads the reports on "Try again" (#68 T1)', async () => {
    mockedListReports.mockResolvedValue(failed({ kind: 'network' }));
    await renderScreen();

    expect(await screen.findByText(/UrbanPulse cannot be reached/)).toBeOnTheScreen();

    serve([[report('a', 'Street light off', 'REPORTED')]]);
    await fireEvent.press(screen.getByRole('button', { name: 'Try again' }));

    expect(await screen.findByText('Street light off')).toBeOnTheScreen();
  });

  it('shows no reports, rather than some, when a later page fails', async () => {
    mockedListReports.mockImplementation(async (_api, query: ReportListQuery = {}) =>
      (query.page ?? 0) === 0
        ? ok({
            content: [report('a', 'Street light off', 'REPORTED')],
            page: { number: 0, size: 100, totalElements: 101, totalPages: 2 },
          })
        : failed({ kind: 'network' }),
    );
    await renderScreen();

    expect(await screen.findByText(/UrbanPulse cannot be reached/)).toBeOnTheScreen();
    expect(screen.queryByText('Street light off')).not.toBeOnTheScreen();
  });

  describe('when a refresh fails with the reports on screen', () => {
    const LOADED_AT = Date.parse('2026-11-02T09:00:00Z');

    afterEach(() => jest.restoreAllMocks());

    it.each([
      [
        'the network is down',
        failed<never>({ kind: 'network' }),
        'UrbanPulse cannot be reached. These are your reports as loaded on',
      ],
      [
        'the server fails',
        failed<never>({ kind: 'problem', status: 500, code: undefined }),
        'Your reports could not be refreshed. These are the ones loaded on',
      ],
    ])('keeps the rows and says when they were loaded if %s', async (_case, failure, start) => {
      jest.spyOn(Date, 'now').mockReturnValue(LOADED_AT);
      serve([[report('a', 'Street light off', 'REPORTED')]]);
      const { queryClient } = await renderScreen();
      await screen.findByText('Street light off');
      // The refresh happens a day later: the notice must give the time of the rows, not now.
      jest.spyOn(Date, 'now').mockReturnValue(LOADED_AT + 24 * 60 * 60 * 1000);
      mockedListReports.mockResolvedValue(failure);

      await queryClient.invalidateQueries();

      const when = formatInstant(new Date(LOADED_AT).toISOString());
      expect(await screen.findByText(`${start} ${when}.`)).toBeOnTheScreen();
      expect(screen.getByText('Street light off')).toBeOnTheScreen();
    });
  });

  // #279, T4 and #425, T2: the row shows the first photo of the report in its small version.
  it('shows the first photo of a report that has one, and loads only its small version (#279 T4, #425 T2)', async () => {
    serve([[report('a', 'Street light off', 'REPORTED'), report('b', 'Pothole', 'REPORTED')]]);
    photosOf({ a: [photo('p1'), photo('p2')] });
    await renderScreen();

    expect(await screen.findByTestId('report-thumbnail')).toBeOnTheScreen();
    expect(screen.getAllByTestId('report-thumbnail')).toHaveLength(1);
    expect(mockedListAttachments).toHaveBeenCalledWith(expect.anything(), 'a');
    expect(mockedGetThumbnail).toHaveBeenCalledTimes(1);
    expect(mockedGetThumbnail).toHaveBeenCalledWith(expect.anything(), 'p1');
    expect(mockedGetContent).not.toHaveBeenCalled();
  });

  // #279, T3
  it('shows no thumbnail and requests no photo for reports without one (#279 T3)', async () => {
    serve([[report('a', 'Street light off', 'REPORTED')]]);
    await renderScreen();

    expect(await screen.findByText('Street light off')).toBeOnTheScreen();
    await waitFor(() => expect(mockedListAttachments).toHaveBeenCalled());
    expect(screen.queryByTestId('report-thumbnail')).not.toBeOnTheScreen();
    expect(mockedGetThumbnail).not.toHaveBeenCalled();
    expect(mockedGetContent).not.toHaveBeenCalled();
  });

  // #279, T13 and #425, T19: a 404, or no network at all.
  it.each([
    ['a 404', failed<Blob>({ kind: 'problem', status: 404, code: undefined })],
    ['no network', failed<Blob>({ kind: 'network' })],
  ])(
    'keeps the row intact, without a message, when its thumbnail fails with %s (#279 T13, #425 T19)',
    async (_case, failure) => {
      serve([[report('a', 'Street light off', 'REPORTED')]]);
      photosOf({ a: [photo('p1')] });
      mockedGetThumbnail.mockResolvedValue(failure);
      await renderScreen();

      const row = await screen.findByRole('button', { name: /^Street light off, Reported/ });
      await waitFor(() => expect(mockedGetThumbnail).toHaveBeenCalled());
      expect(row).toBeOnTheScreen();
      expect(screen.queryByTestId('report-thumbnail')).not.toBeOnTheScreen();
      expect(screen.queryByText(/could not be loaded/)).not.toBeOnTheScreen();
      expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeOnTheScreen();
    },
  );

  it('loads a thumbnail that failed when the citizen pulls to refresh', async () => {
    serve([[report('a', 'Street light off', 'REPORTED')]]);
    photosOf({ a: [photo('p1')] });
    mockedGetThumbnail.mockResolvedValue(failed({ kind: 'problem', status: 500, code: undefined }));
    await renderScreen();
    await screen.findByRole('button', { name: /^Street light off, Reported/ });
    await waitFor(() => expect(mockedGetThumbnail).toHaveBeenCalled());
    expect(screen.queryByTestId('report-thumbnail')).not.toBeOnTheScreen();

    mockedGetThumbnail.mockResolvedValue(ok(new Blob(['x'])));
    await act(async () => {
      await screen.getByTestId('my-reports-list').props.refreshControl.props.onRefresh();
    });

    expect(await screen.findByTestId('report-thumbnail')).toBeOnTheScreen();
  });
});
