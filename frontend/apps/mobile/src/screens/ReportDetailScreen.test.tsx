import {
  getAttachmentContent,
  getIncident,
  getReport,
  listIncidentClassificationChanges,
  listIncidentStatusChanges,
  listReportAttachments,
  listReportStatusChanges,
  type components,
} from '@urbanpulse/api-client';
import { act, fireEvent, screen, within } from '@testing-library/react-native';
import { formatInstant, SKELETON_DELAY_MS, statusColor } from '@urbanpulse/ui';
import type { ComponentProps } from 'react';
import { AccessibilityInfo } from 'react-native';

import {
  reportKeys,
  PENDING_POLL_CHECKS,
  PENDING_POLL_INTERVAL_MS,
} from '../incidents/report-queries';
import { failed, ok, onePage, renderWithQueries } from '../test-utils';
import { ReportDetailScreen } from './ReportDetailScreen';

jest.mock('@urbanpulse/api-client', () => ({
  // The real reading of the pages, over the mocked calls.
  readPages: jest.requireActual('@urbanpulse/api-client').readPages,
  getAttachmentContent: jest.fn(),
  getReport: jest.fn(),
  listReportAttachments: jest.fn(),
  listReportStatusChanges: jest.fn(),
  // The calls of the incidents, which the screen of a report never makes (ADR-0029).
  getIncident: jest.fn(),
  listIncidentClassificationChanges: jest.fn(),
  listIncidentStatusChanges: jest.fn(),
}));
// A Blob cannot be read here; what the conversion does is tested in its own file.
jest.mock('../attachments/blob-uri', () => ({
  blobToDataUri: jest.fn(async () => 'data:image/jpeg;base64,AAAA'),
}));
jest.mock('../session/SessionContext', () => ({ useSession: () => ({ api: {} }) }));

type Report = components['schemas']['ReportResponse'];
type Attachment = components['schemas']['AttachmentResponse'];
type StatusChange = components['schemas']['StatusChangeResponse'];
type Props = ComponentProps<typeof ReportDetailScreen>;

const mockedGetReport = jest.mocked(getReport);
const mockedListStatusChanges = jest.mocked(listReportStatusChanges);
const mockedListAttachments = jest.mocked(listReportAttachments);
const mockedGetContent = jest.mocked(getAttachmentContent);

// What the API returns to a citizen of their report (ADR-0029): what they wrote, and the status,
// category and dates of the incident it belongs to now; nothing of another citizen.
const REPORT: Report = {
  id: 'a',
  title: 'Street light off',
  description: 'The street light in front of number 12 has been off for three days.',
  category: { id: 'c', name: 'Street lighting' },
  location: { latitude: 36.7213, longitude: -4.4214, accuracy: 12.5 },
  reportedAt: '2026-11-02T09:58:31Z',
  thumbnailAttachmentId: null,
  incident: {
    place: {
      address: 'Calle Larios 12',
      addressStatus: 'AVAILABLE',
      addressSource: {
        name: 'OpenStreetMap',
        attribution: '© OpenStreetMap contributors',
        url: 'https://www.openstreetmap.org/copyright',
      },
      neighborhood: 'Centro Histórico',
      district: 'Centro',
      districtStatus: 'AVAILABLE',
      districtSource: {
        name: 'Open Data Málaga',
        attribution: 'Ayuntamiento de Málaga, datosabiertos.malaga.eu',
        url: 'https://datosabiertos.malaga.eu/',
      },
    },
    status: 'VALIDATED',
    category: { id: 'c', name: 'Street lighting' },
    reportedAt: '2026-11-02T09:58:31Z',
    updatedAt: '2026-11-02T11:00:00Z',
    closedAt: null,
  },
};

function withStatus(status: Report['incident']['status']): Report {
  return { ...REPORT, incident: { ...REPORT.incident, status } };
}

function withPlace(place: Partial<Report['incident']['place']>): Report {
  return {
    ...REPORT,
    incident: { ...REPORT.incident, place: { ...REPORT.incident.place, ...place } },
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

function change(
  id: string,
  previousStatus: StatusChange['previousStatus'],
  newStatus: StatusChange['newStatus'],
  reason: string | null = null,
): StatusChange {
  return { id, instant: '2026-11-02T10:00:00Z', previousStatus, newStatus, reason };
}

async function renderScreen(navigation = { navigate: jest.fn() }) {
  return renderWithQueries(
    <ReportDetailScreen
      navigation={navigation as unknown as Props['navigation']}
      route={{ key: 'ReportDetail', name: 'ReportDetail', params: { reportId: 'a' } }}
    />,
  );
}

beforeEach(() => {
  mockedGetReport.mockReset().mockResolvedValue(ok(REPORT));
  mockedListStatusChanges.mockReset().mockResolvedValue(ok(onePage([])));
  mockedListAttachments.mockReset().mockResolvedValue(ok([]));
  mockedGetContent.mockReset().mockResolvedValue(ok(new Blob(['x'])));
});

describe('ReportDetailScreen', () => {
  it('shows the data of the report and where it is', async () => {
    await renderScreen();

    expect(await screen.findByText('Street light off')).toBeOnTheScreen();
    expect(screen.getByText('Validated')).toBeOnTheScreen();
    expect(screen.getByText('Street lighting')).toBeOnTheScreen();
    expect(screen.getByText('Calle Larios 12')).toBeOnTheScreen();
    expect(screen.getByText('36.72130, -4.42140')).toBeOnTheScreen();
    expect(screen.getByText('± 13 m')).toBeOnTheScreen();
  });

  it('shows the history the API returns, oldest first, with its messages (#68 T4)', async () => {
    mockedGetReport.mockResolvedValue(ok(withStatus('REJECTED')));
    mockedListStatusChanges.mockResolvedValue(
      ok(
        onePage([
          change('1', null, 'REPORTED'),
          change('2', 'REPORTED', 'REPORTED', 'Which lamp post is it? Send its number.'),
          change('3', 'REPORTED', 'REJECTED', 'It is the same as another report.'),
        ]),
      ),
    );
    await renderScreen();

    const timeline = await screen.findByTestId('history-timeline');
    expect(
      within(timeline)
        .getAllByText(/^(Reported|Information requested|Rejected)$/)
        .map((entry) => entry.props.children),
    ).toEqual(['Reported', 'Information requested', 'Rejected']);
    expect(within(timeline).getByText('Message from the city council')).toBeOnTheScreen();
    expect(within(timeline).getByText('Which lamp post is it? Send its number.')).toBeOnTheScreen();
    expect(within(timeline).getByText('Reason')).toBeOnTheScreen();
    expect(within(timeline).getByText('It is the same as another report.')).toBeOnTheScreen();
  });

  // The same mark as the status above, so a status looks alike wherever it is shown.
  it('marks each entry with the icon and colour of its status, hidden from screen readers and scaled with the text', async () => {
    mockedListStatusChanges.mockResolvedValue(
      ok(onePage([change('1', null, 'REPORTED'), change('2', 'REPORTED', 'VALIDATED')])),
    );
    await renderScreen();

    const timeline = await screen.findByTestId('history-timeline');
    const [reported, validated] = within(timeline).getAllByTestId('history-entry-icon');
    expect(reported).toHaveStyle({ color: statusColor('REPORTED') });
    expect(validated).toHaveStyle({ color: statusColor('VALIDATED') });
    // Feather draws each icon as one glyph: the badge of the validated report draws the same one.
    const glyph = (icon: { props: Record<string, unknown> }) => String(icon.props.children);
    expect(glyph(validated)).toBe(glyph(screen.getByTestId('status-badge-icon')));
    expect(glyph(reported)).not.toBe(glyph(validated));
    for (const icon of [reported, validated]) {
      expect(icon).toHaveProp('accessible', false);
      expect(icon).toHaveProp('importantForAccessibility', 'no');
      // Icons do not follow the system text size by default; this one stays the size of its title.
      expect(icon).toHaveProp('allowFontScaling', true);
    }
  });

  it("shows the city council instead of a person, and the report as the citizen's (#170 T2)", async () => {
    mockedListStatusChanges.mockResolvedValue(
      ok(
        onePage([
          change('1', null, 'REPORTED'),
          // The API sends a citizen no actor; even if one came, no staff name is shown.
          {
            ...change('2', 'REPORTED', 'VALIDATED'),
            actor: { id: 'o', name: 'Lucía Martín', role: 'MUNICIPAL_OPERATOR' },
          },
        ]),
      ),
    );
    await renderScreen();

    const timeline = await screen.findByTestId('history-timeline');
    expect(within(timeline).getByText(/· You$/)).toBeOnTheScreen();
    expect(within(timeline).getByText(/· City council$/)).toBeOnTheScreen();
    expect(within(timeline).queryByText(/Lucía Martín/)).toBeNull();
  });

  it('keeps one order for entries of the same instant (#170 T11)', async () => {
    mockedListStatusChanges.mockResolvedValue(
      ok(
        onePage([
          change('9', 'REPORTED', 'VALIDATED'),
          change('1', 'REPORTED', 'REPORTED', 'Which?'),
        ]),
      ),
    );
    await renderScreen();

    const timeline = await screen.findByTestId('history-timeline');
    expect(
      within(timeline)
        .getAllByText(/^(Validated|Information requested)$/)
        .map((entry) => entry.props.children),
    ).toEqual(['Information requested', 'Validated']);
  });

  it('never asks for the classification changes, which are for staff (#170 T14)', async () => {
    mockedListStatusChanges.mockResolvedValue(ok(onePage([change('1', null, 'REPORTED')])));
    await renderScreen();

    await screen.findByTestId('history-timeline');
    expect(jest.mocked(listIncidentClassificationChanges)).not.toHaveBeenCalled();
    expect(screen.queryByText('Classification changed')).toBeNull();
  });

  it('shows "Not available" for an accuracy the device did not report (#68 T5)', async () => {
    mockedGetReport.mockResolvedValue(
      ok({ ...REPORT, location: { ...REPORT.location, accuracy: null } }),
    );
    await renderScreen();

    await screen.findByText('Street light off');
    expect(screen.getAllByText('Not available')).toHaveLength(1);
    expect(screen.getByText('36.72130, -4.42140')).toBeOnTheScreen();
  });

  it('shows "Not available" for the place data that is not known (#68 T5)', async () => {
    mockedGetReport.mockResolvedValue(
      ok(
        withPlace({
          address: null,
          addressStatus: 'UNAVAILABLE',
          addressSource: null,
          neighborhood: null,
          district: null,
          districtStatus: 'PENDING',
          districtSource: null,
        }),
      ),
    );
    await renderScreen();

    await screen.findByText('Street light off');
    expect(screen.getAllByText('Not available')).toHaveLength(3);
    expect(screen.getByText('36.72130, -4.42140')).toBeOnTheScreen();
    expect(
      screen.queryByText('Ayuntamiento de Málaga, datosabiertos.malaga.eu'),
    ).not.toBeOnTheScreen();
  });

  // #59: the district and neighbourhood, with the attribution the Málaga open data asks for.
  it('shows the district with its source', async () => {
    await renderScreen();

    await screen.findByText('Street light off');
    expect(
      screen.getByLabelText('District: Centro. Ayuntamiento de Málaga, datosabiertos.malaga.eu'),
    ).toBeOnTheScreen();
  });

  // #378, T4: the address resolved from the position, with the attribution OpenStreetMap asks for.
  it('shows the address with its source', async () => {
    await renderScreen();

    await screen.findByText('Street light off');
    expect(screen.getByText('Calle Larios 12')).toBeOnTheScreen();
    expect(screen.getByText('© OpenStreetMap contributors')).toBeOnTheScreen();
    expect(
      screen.getByLabelText('Address: Calle Larios 12. © OpenStreetMap contributors'),
    ).toBeOnTheScreen();
  });

  // #378, T4: without an address the citizen is told why, and no source is shown.
  it.each([
    ['PENDING', 'Looking up the address…'],
    ['OUTSIDE_AREA', 'No address: the position is outside Málaga'],
  ] as const)('says why there is no address when it is %s', async (addressStatus, text) => {
    mockedGetReport.mockResolvedValue(
      ok(withPlace({ address: null, addressStatus, addressSource: null })),
    );
    await renderScreen();

    await screen.findByText('Street light off');
    expect(screen.getByText(text)).toBeOnTheScreen();
    expect(screen.queryByText('© OpenStreetMap contributors')).not.toBeOnTheScreen();
    expect(screen.queryByText('Calle Larios 12')).not.toBeOnTheScreen();
  });

  // #436: the worker resolves the address some seconds after the report.
  describe('while the address is being looked up', () => {
    const PENDING_ADDRESS = withPlace({
      address: null,
      addressStatus: 'PENDING',
      addressSource: null,
    });

    beforeEach(() => {
      jest.useFakeTimers();
    });

    afterEach(() => {
      jest.useRealTimers();
    });

    async function advance(ms: number) {
      await act(async () => {
        await jest.advanceTimersByTimeAsync(ms);
      });
    }

    it('shows the address once the worker resolved it, and stops reading', async () => {
      mockedGetReport.mockResolvedValue(ok(PENDING_ADDRESS));
      await renderScreen();
      expect(await screen.findByText('Looking up the address…')).toBeOnTheScreen();

      mockedGetReport.mockResolvedValue(ok(REPORT));
      await advance(PENDING_POLL_INTERVAL_MS);

      expect(screen.getByText('Calle Larios 12')).toBeOnTheScreen();
      expect(screen.queryByText('Looking up the address…')).not.toBeOnTheScreen();
      const reads = mockedGetReport.mock.calls.length;
      await advance(PENDING_POLL_INTERVAL_MS * 4);
      expect(mockedGetReport).toHaveBeenCalledTimes(reads);
    });

    const NOT_ARRIVED = 'The address has not arrived yet. Pull down to check again.';

    it('stops on its own after two minutes, and says the address has not arrived', async () => {
      mockedGetReport.mockResolvedValue(ok(PENDING_ADDRESS));
      await renderScreen();
      await screen.findByText('Looking up the address…');

      await advance(PENDING_POLL_INTERVAL_MS * PENDING_POLL_CHECKS);
      expect(mockedGetReport).toHaveBeenCalledTimes(PENDING_POLL_CHECKS + 1);
      expect(screen.getByText(NOT_ARRIVED)).toBeOnTheScreen();
      expect(screen.queryByText('Looking up the address…')).not.toBeOnTheScreen();

      await advance(PENDING_POLL_INTERVAL_MS * 4);
      expect(mockedGetReport).toHaveBeenCalledTimes(PENDING_POLL_CHECKS + 1);
    });

    it('shows the address when a pull to refresh finds it after the wait', async () => {
      mockedGetReport.mockResolvedValue(ok(PENDING_ADDRESS));
      await renderScreen();
      await screen.findByText('Looking up the address…');
      await advance(PENDING_POLL_INTERVAL_MS * PENDING_POLL_CHECKS);
      expect(screen.getByText(NOT_ARRIVED)).toBeOnTheScreen();

      mockedGetReport.mockResolvedValue(ok(REPORT));
      await act(async () => {
        await screen.getByTestId('report-detail').props.refreshControl.props.onRefresh();
      });

      expect(screen.getByText('Calle Larios 12')).toBeOnTheScreen();
      expect(screen.queryByText(NOT_ARRIVED)).not.toBeOnTheScreen();
    });

    it('keeps the report when a read fails, and stops reading', async () => {
      mockedGetReport.mockResolvedValue(ok(PENDING_ADDRESS));
      await renderScreen();
      await screen.findByText('Looking up the address…');

      mockedGetReport.mockResolvedValue(failed({ kind: 'network' }));
      await advance(PENDING_POLL_INTERVAL_MS);

      expect(
        screen.getByText(/UrbanPulse cannot be reached. This is the report as loaded on/),
      ).toBeOnTheScreen();
      // It no longer reads the report, so it does not say the address is on its way.
      expect(screen.getByText(NOT_ARRIVED)).toBeOnTheScreen();
      expect(screen.queryByText('Looking up the address…')).not.toBeOnTheScreen();
      const reads = mockedGetReport.mock.calls.length;
      await advance(PENDING_POLL_INTERVAL_MS * 4);
      expect(mockedGetReport).toHaveBeenCalledTimes(reads);
    });
  });

  it('says the category is not set while the incident has none', async () => {
    mockedGetReport.mockResolvedValue(
      ok({ ...REPORT, category: null, incident: { ...REPORT.incident, category: null } }),
    );
    await renderScreen();

    expect(await screen.findByText('Not set yet')).toBeOnTheScreen();
  });

  // #339: after a merge the report keeps its own id and text, and shows the incident it belongs to.
  describe('when the report was joined to another report of the same problem', () => {
    const MERGED: Report = {
      ...REPORT,
      // The category the citizen chose, kept as they sent it.
      category: { id: 'c', name: 'Street lighting' },
      thumbnailAttachmentId: null,
      incident: {
        place: {
          address: 'Calle Larios 12',
          addressStatus: 'AVAILABLE',
          addressSource: {
            name: 'OpenStreetMap',
            attribution: '© OpenStreetMap contributors',
            url: 'https://www.openstreetmap.org/copyright',
          },
          neighborhood: 'Centro Histórico',
          district: 'Centro',
          districtStatus: 'AVAILABLE',
          districtSource: {
            name: 'Open Data Málaga',
            attribution: 'Ayuntamiento de Málaga, datosabiertos.malaga.eu',
            url: 'https://datosabiertos.malaga.eu/',
          },
        },
        status: 'IN_PROGRESS',
        // The category of the incident it belongs to now, set by the staff.
        category: { id: 'f', name: 'Urban furniture' },
        reportedAt: '2026-10-30T08:00:00Z',
        updatedAt: '2026-11-04T12:00:00Z',
        closedAt: null,
      },
    };

    beforeEach(() => {
      mockedGetReport.mockResolvedValue(ok(MERGED));
      mockedListStatusChanges.mockResolvedValue(
        ok(
          onePage([
            change('1', null, 'REPORTED'),
            change('2', 'REPORTED', 'VALIDATED'),
            change('3', 'VALIDATED', 'MERGED'),
            change('4', 'ASSIGNED', 'IN_PROGRESS'),
          ]),
        ),
      );
    });

    it('shows the status, category and dates of the incident it belongs to now', async () => {
      await renderScreen();

      expect(await screen.findByText('Street light off')).toBeOnTheScreen();
      expect(screen.getByText('In progress')).toBeOnTheScreen();
      expect(screen.getByText('Urban furniture')).toBeOnTheScreen();
      expect(screen.getByText(formatInstant('2026-11-04T12:00:00Z'))).toBeOnTheScreen();
      // The report keeps the date the citizen sent it, not that of the other incident.
      expect(screen.getByText(formatInstant('2026-11-02T09:58:31Z'))).toBeOnTheScreen();
      expect(screen.queryByText('Merged')).not.toBeOnTheScreen();
    });

    it('shows the merge in the timeline, between the entries of both incidents', async () => {
      await renderScreen();

      const timeline = await screen.findByTestId('history-timeline');
      expect(
        within(timeline)
          .getAllByText(
            /^(Reported|Validated|Joined to another report of the same problem|Work started)$/,
          )
          .map((entry) => entry.props.children),
      ).toEqual([
        'Reported',
        'Validated',
        'Joined to another report of the same problem',
        'Work started',
      ]);
      expect(within(timeline).queryByText('Reason')).not.toBeOnTheScreen();
    });

    it('reads only the report, never the incidents or another report', async () => {
      await renderScreen();
      await screen.findByTestId('history-timeline');

      expect(mockedGetReport).toHaveBeenCalledWith(expect.anything(), 'a');
      expect(mockedListStatusChanges).toHaveBeenCalledWith(expect.anything(), 'a', {
        page: 0,
        size: 100,
      });
      expect(mockedListAttachments).toHaveBeenCalledWith(expect.anything(), 'a');
      expect(jest.mocked(getIncident)).not.toHaveBeenCalled();
      expect(jest.mocked(listIncidentStatusChanges)).not.toHaveBeenCalled();
    });

    it('shows nothing of the other citizen, even if the API sent it', async () => {
      mockedGetReport.mockResolvedValue(
        ok({
          ...MERGED,
          incident: {
            ...MERGED.incident,
            // Properties the contract does not have; a screen that showed them would leak them.
            title: 'Lamp post broken',
            description: 'Written by another citizen.',
          } as Report['incident'],
        }),
      );
      await renderScreen();

      await screen.findByText('Street light off');
      expect(screen.queryByText('Lamp post broken')).not.toBeOnTheScreen();
      expect(screen.queryByText('Written by another citizen.')).not.toBeOnTheScreen();
    });

    it('offers no photos when the incident it belongs to is past REPORTED', async () => {
      await renderScreen();

      await screen.findByText('Street light off');
      expect(screen.queryByRole('button', { name: 'Add photos' })).not.toBeOnTheScreen();
    });
  });

  it('shows only a not found message for an incident the API does not return (#68 T6)', async () => {
    mockedGetReport.mockResolvedValue(failed({ kind: 'problem', status: 404, code: undefined }));
    await renderScreen();

    expect(await screen.findByText('This report was not found')).toBeOnTheScreen();
    expect(screen.queryByText('Street light off')).not.toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeOnTheScreen();
  });

  it('goes back to the list from the not found message', async () => {
    mockedGetReport.mockResolvedValue(failed({ kind: 'problem', status: 404, code: undefined }));
    const navigation = { navigate: jest.fn(), popTo: jest.fn() };
    await renderScreen(navigation as never);

    await fireEvent.press(await screen.findByRole('button', { name: 'Back to my reports' }));

    expect(navigation.popTo).toHaveBeenCalledWith('ReportList');
  });

  it('announces that the report was not found, on opening and after a refresh', async () => {
    const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility');
    mockedGetReport.mockResolvedValue(failed({ kind: 'problem', status: 404, code: undefined }));
    const queryClient = await renderScreen();
    await screen.findByText('This report was not found');
    expect(announce).toHaveBeenCalledWith('This report was not found');

    // A report that was there and is gone: the empty state replaces it.
    announce.mockClear();
    mockedGetReport.mockResolvedValue(ok(REPORT));
    await queryClient.invalidateQueries();
    await screen.findByText('Street light off');
    mockedGetReport.mockResolvedValue(failed({ kind: 'problem', status: 404, code: undefined }));
    await queryClient.invalidateQueries();
    await screen.findByText('This report was not found');

    expect(announce).toHaveBeenCalledWith('This report was not found');
    announce.mockRestore();
  });

  // #174
  it('draws the shape of the report while it loads', async () => {
    jest.useFakeTimers();
    try {
      mockedGetReport.mockReturnValue(new Promise(() => undefined));
      await renderScreen();

      expect(screen.getByRole('progressbar', { name: 'Loading the report' })).toBeOnTheScreen();
      await act(async () => {
        jest.advanceTimersByTime(SKELETON_DELAY_MS);
      });
      expect(within(screen.getByTestId('skeleton')).getByText('Location')).toBeOnTheScreen();
    } finally {
      jest.useRealTimers();
    }
  });

  // #174
  it('keeps the report when only its history fails, and offers to load it again', async () => {
    mockedListStatusChanges.mockResolvedValue(
      failed({ kind: 'problem', status: 500, code: undefined }),
    );
    await renderScreen();

    expect(await screen.findByText(/The history could not be loaded/)).toBeOnTheScreen();
    expect(screen.getByText('Street light off')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeOnTheScreen();
  });

  it('offers to try again when the report cannot be loaded (#68 T1)', async () => {
    mockedGetReport.mockResolvedValue(failed({ kind: 'problem', status: 500, code: undefined }));
    await renderScreen();

    expect(await screen.findByText(/The report could not be loaded/)).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeOnTheScreen();
  });

  it('keeps the loaded report on screen when a refresh fails', async () => {
    const queryClient = await renderScreen();
    await screen.findByText('Street light off');
    mockedGetReport.mockResolvedValue(failed({ kind: 'network' }));

    await queryClient.invalidateQueries();

    expect(await screen.findByText(/UrbanPulse cannot be reached/)).toBeOnTheScreen();
    expect(screen.getByText('Street light off')).toBeOnTheScreen();
  });

  describe('when a refresh fails with the report on screen', () => {
    const LOADED_AT = Date.parse('2026-11-02T09:00:00Z');
    const A_DAY_LATER = LOADED_AT + 24 * 60 * 60 * 1000;

    afterEach(() => jest.restoreAllMocks());

    it.each([
      [
        'the network is down',
        failed<never>({ kind: 'network' }),
        'UrbanPulse cannot be reached. This is the report as loaded on',
      ],
      [
        'the server fails',
        failed<never>({ kind: 'problem', status: 500, code: undefined }),
        'The report could not be refreshed. This is the version loaded on',
      ],
    ])('says when the report was loaded if %s', async (_case, failure, start) => {
      jest.spyOn(Date, 'now').mockReturnValue(LOADED_AT);
      const queryClient = await renderScreen();
      await screen.findByText('Street light off');
      jest.spyOn(Date, 'now').mockReturnValue(A_DAY_LATER);
      mockedGetReport.mockResolvedValue(failure);

      await queryClient.invalidateQueries();

      const when = formatInstant(new Date(LOADED_AT).toISOString());
      expect(await screen.findByText(`${start} ${when}.`)).toBeOnTheScreen();
      expect(screen.getByText('Street light off')).toBeOnTheScreen();
    });

    it('gives the time of the history that failed, not that of the fresher report', async () => {
      jest.spyOn(Date, 'now').mockReturnValue(LOADED_AT);
      const queryClient = await renderScreen();
      await screen.findByText('Street light off');
      await screen.findByText('History');
      // The report is read again a day later and the history is not.
      jest.spyOn(Date, 'now').mockReturnValue(A_DAY_LATER);
      mockedListStatusChanges.mockResolvedValue(
        failed({ kind: 'problem', status: 500, code: undefined }),
      );

      await queryClient.invalidateQueries();

      const historyTime = formatInstant(new Date(LOADED_AT).toISOString());
      expect(
        await screen.findByText(
          `The report could not be refreshed. This is the version loaded on ${historyTime}.`,
        ),
      ).toBeOnTheScreen();
    });

    it('gives the oldest time of the parts that failed, and says the network is down if one says so', async () => {
      const A_HOUR_LATER = LOADED_AT + 60 * 60 * 1000;
      jest.spyOn(Date, 'now').mockReturnValue(LOADED_AT);
      const queryClient = await renderScreen();
      await screen.findByText('History');
      // The report is read again an hour later; the history keeps its first time.
      jest.spyOn(Date, 'now').mockReturnValue(A_HOUR_LATER);
      await queryClient.invalidateQueries({ queryKey: reportKeys.detail('a'), exact: true });
      jest.spyOn(Date, 'now').mockReturnValue(A_DAY_LATER);
      mockedGetReport.mockResolvedValue(failed({ kind: 'problem', status: 500, code: undefined }));
      mockedListStatusChanges.mockResolvedValue(failed({ kind: 'network' }));

      await queryClient.invalidateQueries();

      const oldest = formatInstant(new Date(LOADED_AT).toISOString());
      expect(
        await screen.findByText(
          `UrbanPulse cannot be reached. This is the report as loaded on ${oldest}.`,
        ),
      ).toBeOnTheScreen();
    });
  });

  it('draws the shape of the history while it loads, not a spinner', async () => {
    mockedListStatusChanges.mockReturnValue(new Promise(() => undefined));
    await renderScreen();

    await screen.findByText('Street light off');
    expect(screen.getByRole('progressbar', { name: 'Loading the history' })).toBeOnTheScreen();
  });

  it('offers to add photos while the report waits for review (#193)', async () => {
    mockedGetReport.mockResolvedValue(ok(withStatus('REPORTED')));
    const navigation = { navigate: jest.fn() };
    await renderScreen(navigation);

    await fireEvent.press(await screen.findByRole('button', { name: 'Add photos' }));

    expect(navigation.navigate).toHaveBeenCalledWith('AddPhotos', { reportId: 'a' });
  });

  // #279, T1: the photos the API returns, nothing else.
  it('shows the photos of the report and asks only for those of this report (#279 T1)', async () => {
    mockedListAttachments.mockResolvedValue(ok([photo('p1'), photo('p2')]));
    await renderScreen();

    expect(await screen.findByLabelText('Photo 1 of 2')).toBeOnTheScreen();
    expect(screen.getByLabelText('Photo 2 of 2')).toBeOnTheScreen();
    expect(screen.getByText('Photos')).toBeOnTheScreen();
    expect(mockedListAttachments).toHaveBeenCalledWith(expect.anything(), 'a');
    expect(mockedGetContent.mock.calls.map(([, id]) => id).sort()).toEqual(['p1', 'p2']);
  });

  // #279, T3
  it('shows no gallery and no error when the report has no photos (#279 T3)', async () => {
    await renderScreen();

    await screen.findByText('Street light off');
    await screen.findByText('History');
    expect(mockedListAttachments).toHaveBeenCalled();
    expect(screen.queryByText('Photos')).not.toBeOnTheScreen();
    expect(screen.queryByText(/photos could not be loaded/)).not.toBeOnTheScreen();
    expect(mockedGetContent).not.toHaveBeenCalled();
  });

  // #279, T8
  it('keeps the report when the photos fail, and loads them again on retry (#279 T8)', async () => {
    mockedListAttachments.mockResolvedValue(
      failed({ kind: 'problem', status: 500, code: undefined }),
    );
    await renderScreen();

    expect(await screen.findByText(/The photos could not be loaded/)).toBeOnTheScreen();
    expect(screen.getByText('Street light off')).toBeOnTheScreen();

    mockedListAttachments.mockResolvedValue(ok([photo('p1')]));
    await fireEvent.press(screen.getByRole('button', { name: 'Try again' }));

    expect(await screen.findByLabelText('Photo 1 of 1')).toBeOnTheScreen();
    expect(screen.queryByText(/The photos could not be loaded/)).not.toBeOnTheScreen();
  });

  // #279, T7
  it('shows the photos that load when one fails, and tries only that one again (#279 T7)', async () => {
    mockedListAttachments.mockResolvedValue(ok([photo('p1'), photo('p2')]));
    mockedGetContent.mockImplementation(async (_api, id) =>
      id === 'p2' ? failed({ kind: 'problem', status: 500, code: undefined }) : ok(new Blob(['x'])),
    );
    await renderScreen();

    expect(await screen.findByLabelText('Photo 1 of 2')).toBeOnTheScreen();
    expect(await screen.findByText('This photo could not be loaded.')).toBeOnTheScreen();
    expect(screen.queryByLabelText('Photo 2 of 2')).not.toBeOnTheScreen();
    expect(screen.getByText('Street light off')).toBeOnTheScreen();

    mockedGetContent.mockClear().mockResolvedValue(ok(new Blob(['x'])));
    await fireEvent.press(screen.getByRole('button', { name: 'Try again' }));

    expect(await screen.findByLabelText('Photo 2 of 2')).toBeOnTheScreen();
    expect(mockedGetContent).toHaveBeenCalledTimes(1);
    expect(mockedGetContent).toHaveBeenCalledWith(expect.anything(), 'p2');
  });

  // #279, T12: the photo is gone, so trying again would get the same answer.
  it('says a photo is no longer available, without offering to try again (#279 T12)', async () => {
    mockedListAttachments.mockResolvedValue(ok([photo('p1'), photo('p2')]));
    mockedGetContent.mockImplementation(async (_api, id) =>
      id === 'p2' ? failed({ kind: 'problem', status: 404, code: undefined }) : ok(new Blob(['x'])),
    );
    await renderScreen();

    expect(await screen.findByText('This photo is no longer available.')).toBeOnTheScreen();
    expect(screen.getByLabelText('Photo 1 of 2')).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeOnTheScreen();
  });

  // #279, T3: no header while the list loads, so the layout does not jump.
  it('shows no Photos header while the list loads (#279 T3)', async () => {
    mockedListAttachments.mockReturnValue(new Promise(() => undefined));
    await renderScreen();

    await screen.findByText('History');
    expect(screen.queryByText('Photos')).not.toBeOnTheScreen();
    expect(screen.queryByLabelText('Loading the photos')).not.toBeOnTheScreen();
  });

  it('keeps the photos on screen when a refresh of the list fails, and says so', async () => {
    mockedListAttachments.mockResolvedValue(ok([photo('p1')]));
    const queryClient = await renderScreen();
    expect(await screen.findByLabelText('Photo 1 of 1')).toBeOnTheScreen();
    mockedListAttachments.mockResolvedValue(failed({ kind: 'network' }));

    await queryClient.invalidateQueries();

    expect(await screen.findByText(/UrbanPulse cannot be reached/)).toBeOnTheScreen();
    expect(screen.getByLabelText('Photo 1 of 1')).toBeOnTheScreen();
    expect(screen.queryByText(/The photos could not be loaded/)).not.toBeOnTheScreen();
  });

  it('replaces "Try again" with the loading of the photo while it loads again, with one request', async () => {
    mockedListAttachments.mockResolvedValue(ok([photo('p1')]));
    mockedGetContent.mockResolvedValue(failed({ kind: 'problem', status: 500, code: undefined }));
    await renderScreen();
    await screen.findByText('This photo could not be loaded.');
    mockedGetContent.mockClear().mockReturnValue(new Promise(() => undefined));

    await fireEvent.press(screen.getByRole('button', { name: 'Try again' }));

    expect(await screen.findByLabelText('Loading photo 1 of 1')).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeOnTheScreen();
    expect(mockedGetContent).toHaveBeenCalledTimes(1);
  });

  it('loads again a photo that failed when the citizen pulls to refresh', async () => {
    mockedListAttachments.mockResolvedValue(ok([photo('p1')]));
    mockedGetContent.mockResolvedValue(failed({ kind: 'problem', status: 500, code: undefined }));
    await renderScreen();
    expect(await screen.findByText('This photo could not be loaded.')).toBeOnTheScreen();

    mockedGetContent.mockResolvedValue(ok(new Blob(['x'])));
    await act(async () => {
      await screen.getByTestId('report-detail').props.refreshControl.props.onRefresh();
    });

    expect(await screen.findByLabelText('Photo 1 of 1')).toBeOnTheScreen();
  });

  it('does not offer photos once the report left REPORTED, as the API refuses them', async () => {
    await renderScreen();

    expect(await screen.findByText('Street light off')).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Add photos' })).not.toBeOnTheScreen();
  });
});
