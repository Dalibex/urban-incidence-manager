import {
  getAttachmentContent,
  getAttachmentThumbnail,
  listIncidents,
  type components,
  type IncidentListQuery,
} from '@urbanpulse/api-client';
import { FINAL_STATUSES, OPEN_STATUSES } from '@urbanpulse/domain';
import { formatInstant, SKELETON_DELAY_MS } from '@urbanpulse/ui';
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import type { ComponentProps } from 'react';

import { failed, ok, renderWithQueries } from '../test-utils';
import { MyReportsScreen } from './MyReportsScreen';

jest.mock('@urbanpulse/api-client', () => ({
  getAttachmentContent: jest.fn(),
  getAttachmentThumbnail: jest.fn(),
  listIncidents: jest.fn(),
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

type IncidentSummary = components['schemas']['IncidentSummaryResponse'];
type Navigation = ComponentProps<typeof MyReportsScreen>['navigation'];

const mockedListIncidents = jest.mocked(listIncidents);
const mockedGetContent = jest.mocked(getAttachmentContent);
const mockedGetThumbnail = jest.mocked(getAttachmentThumbnail);

function summary(
  id: string,
  title: string,
  status: IncidentSummary['status'],
  thumbnailAttachmentId: string | null = null,
): IncidentSummary {
  return {
    thumbnailAttachmentId,
    id,
    title,
    status,
    category: null,
    reportedAt: '2026-11-02T09:58:31Z',
    updatedAt: '2026-11-02T09:58:31Z',
  };
}

/** The API's answer: `pages` of reports, served by the requested page number. */
function serve(pages: IncidentSummary[][]) {
  mockedListIncidents.mockImplementation(async (_api, query: IncidentListQuery = {}) => {
    const number = query.page ?? 0;
    const content = pages[number] ?? [];
    return ok({
      content,
      page: {
        number,
        size: 20,
        totalElements: pages.flat().length,
        totalPages: pages.length,
      },
    });
  });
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
  mockedListIncidents.mockReset();
  mockedGetContent.mockReset().mockResolvedValue(ok(new Blob(['x'])));
  mockedGetThumbnail.mockReset().mockResolvedValue(ok(new Blob(['x'])));
});

describe('MyReportsScreen', () => {
  it('shows the open reports page by page and says when there are no more (#68 T3)', async () => {
    serve([
      [summary('a', 'Street light off', 'REPORTED'), summary('b', 'Pothole', 'IN_PROGRESS')],
      [summary('c', 'Broken bench', 'RESOLVED')],
    ]);
    await renderScreen();

    expect(await screen.findByText('Street light off')).toBeOnTheScreen();
    expect(screen.getByText('Pothole')).toBeOnTheScreen();
    expect(mockedListIncidents).toHaveBeenLastCalledWith(expect.anything(), {
      page: 0,
      size: 20,
      status: [...OPEN_STATUSES],
    });
    expect(screen.queryByText("That's all.")).not.toBeOnTheScreen();

    await fireEvent(screen.getByTestId('my-reports-list'), 'endReached');

    expect(await screen.findByText('Broken bench')).toBeOnTheScreen();
    expect(mockedListIncidents).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.objectContaining({ page: 1 }),
    );
    expect(screen.getByText("That's all.")).toBeOnTheScreen();
  });

  it('switches to the closed reports (#68 T3)', async () => {
    mockedListIncidents.mockImplementation(async (_api, query: IncidentListQuery = {}) =>
      ok({
        content: query.status?.includes('CLOSED')
          ? [summary('z', 'Graffiti cleaned', 'CLOSED')]
          : [summary('a', 'Street light off', 'REPORTED')],
        page: { number: 0, size: 20, totalElements: 1, totalPages: 1 },
      }),
    );
    await renderScreen();
    expect(await screen.findByText('Street light off')).toBeOnTheScreen();

    await fireEvent.press(screen.getByRole('tab', { name: 'Closed' }));

    expect(await screen.findByText('Graffiti cleaned')).toBeOnTheScreen();
    expect(screen.queryByText('Street light off')).not.toBeOnTheScreen();
    expect(mockedListIncidents).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.objectContaining({ status: [...FINAL_STATUSES] }),
    );
    expect(screen.getByRole('tab', { name: 'Closed' })).toBeSelected();
  });

  it('opens the detail of the pressed report', async () => {
    serve([[summary('a', 'Street light off', 'REPORTED')]]);
    const { navigation } = await renderScreen();

    await fireEvent.press(await screen.findByRole('button', { name: /^Street light off/ }));

    expect(navigation.navigate).toHaveBeenCalledWith('ReportDetail', { incidentId: 'a' });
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
      mockedListIncidents.mockReturnValue(pending());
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
    mockedListIncidents.mockResolvedValue(failed({ kind: 'network' }));
    await renderScreen();

    expect(await screen.findByText(/UrbanPulse cannot be reached/)).toBeOnTheScreen();

    serve([[summary('a', 'Street light off', 'REPORTED')]]);
    await fireEvent.press(screen.getByRole('button', { name: 'Try again' }));

    expect(await screen.findByText('Street light off')).toBeOnTheScreen();
  });

  it('shows each report once when a new one shifts the pages', async () => {
    serve([
      [summary('a', 'Street light off', 'REPORTED'), summary('b', 'Pothole', 'REPORTED')],
      [summary('b', 'Pothole', 'REPORTED'), summary('c', 'Broken bench', 'REPORTED')],
    ]);
    await renderScreen();
    await screen.findByText('Pothole');

    await fireEvent(screen.getByTestId('my-reports-list'), 'endReached');

    expect(await screen.findByText('Broken bench')).toBeOnTheScreen();
    expect(screen.getAllByText('Pothole')).toHaveLength(1);
  });

  it('waits for "Try again" after a page fails, instead of retrying at every scroll', async () => {
    const pages = [
      [summary('a', 'Street light off', 'REPORTED')],
      [summary('c', 'Broken bench', 'REPORTED')],
    ];
    serve(pages);
    await renderScreen();
    await screen.findByText('Street light off');
    mockedListIncidents.mockResolvedValue(failed({ kind: 'network' }));

    await fireEvent(screen.getByTestId('my-reports-list'), 'endReached');
    expect(await screen.findByText('More reports could not be loaded.')).toBeOnTheScreen();
    const callsAfterFailure = mockedListIncidents.mock.calls.length;
    await fireEvent(screen.getByTestId('my-reports-list'), 'endReached');
    expect(mockedListIncidents).toHaveBeenCalledTimes(callsAfterFailure);

    serve(pages);
    await fireEvent.press(screen.getByRole('button', { name: 'Try again' }));

    expect(await screen.findByText('Broken bench')).toBeOnTheScreen();
  });

  it('does not ask for the next page while the list is refreshing', async () => {
    serve([
      [summary('a', 'Street light off', 'REPORTED')],
      [summary('c', 'Broken bench', 'REPORTED')],
    ]);
    const { queryClient } = await renderScreen();
    await screen.findByText('Street light off');
    mockedListIncidents.mockReset().mockImplementation(pending);

    // React Query tells the screen in timeouts of its own; the list reaches its end after that.
    await act(async () => {
      void queryClient.invalidateQueries();
      await waitFor(() => expect(queryClient.isFetching()).toBe(1));
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
    await fireEvent(screen.getByTestId('my-reports-list'), 'endReached');

    // Only the refetch of page 0: asking for page 1 now would cancel it in silence.
    expect(mockedListIncidents).toHaveBeenCalledTimes(1);
    expect(mockedListIncidents).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ page: 0 }),
    );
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
      serve([[summary('a', 'Street light off', 'REPORTED')]]);
      const { queryClient } = await renderScreen();
      await screen.findByText('Street light off');
      // The refresh happens a day later: the notice must give the time of the rows, not now.
      jest.spyOn(Date, 'now').mockReturnValue(LOADED_AT + 24 * 60 * 60 * 1000);
      mockedListIncidents.mockResolvedValue(failure);

      await queryClient.invalidateQueries();

      const when = formatInstant(new Date(LOADED_AT).toISOString());
      expect(await screen.findByText(`${start} ${when}.`)).toBeOnTheScreen();
      expect(screen.getByText('Street light off')).toBeOnTheScreen();
    });
  });

  // #279, T4: the app uses the id the API gives and never lists the attachments of a row.
  // #425, T2: the row asks for the small version, never the whole photo.
  it('shows the thumbnail of a report that has one, and loads only its small version (#279 T4, #425 T2)', async () => {
    serve([
      [summary('a', 'Street light off', 'REPORTED', 'p1'), summary('b', 'Pothole', 'REPORTED')],
    ]);
    await renderScreen();

    expect(await screen.findByTestId('report-thumbnail')).toBeOnTheScreen();
    expect(screen.getAllByTestId('report-thumbnail')).toHaveLength(1);
    expect(mockedGetThumbnail).toHaveBeenCalledTimes(1);
    expect(mockedGetThumbnail).toHaveBeenCalledWith(expect.anything(), 'p1');
    expect(mockedGetContent).not.toHaveBeenCalled();
  });

  // #279, T3
  it('shows no thumbnail and requests no photo for reports without one (#279 T3)', async () => {
    serve([[summary('a', 'Street light off', 'REPORTED')]]);
    await renderScreen();

    expect(await screen.findByText('Street light off')).toBeOnTheScreen();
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
      serve([[summary('a', 'Street light off', 'REPORTED', 'p1')]]);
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
    serve([[summary('a', 'Street light off', 'REPORTED', 'p1')]]);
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
