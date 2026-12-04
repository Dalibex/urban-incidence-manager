import {
  getReport,
  listReportAttachments,
  listReports,
  listReportStatusChanges,
  type components,
  type ReportListQuery,
} from '@urbanpulse/api-client';
import { fireEvent, screen, within } from '@testing-library/react-native';
import type { ComponentProps } from 'react';

import { ok, onePage, renderWithQueries } from '../test-utils';
import { ReportDetailScreen } from './ReportDetailScreen';
import { MyReportsScreen } from './MyReportsScreen';

/**
 * Acceptance cases of #68 that the developer tests of #45 leave open: an unknown accuracy (T5), a
 * history whose reasons the citizen does not receive (T4), and which statuses each filter asks for
 * when the citizen switches it (T3). They go through the screens with a mocked API, like the tests
 * next to them.
 */

jest.mock('@urbanpulse/api-client', () => ({
  // The real reading of the pages, over the mocked calls.
  readPages: jest.requireActual('@urbanpulse/api-client').readPages,
  listReports: jest.fn(),
  getReport: jest.fn(),
  listReportStatusChanges: jest.fn(),
  listReportAttachments: jest.fn(),
}));
jest.mock('../session/SessionContext', () => ({ useSession: () => ({ api: {} }) }));
jest.mock('@react-navigation/native', () => ({ useFocusEffect: jest.fn() }));
jest.mock('@expo/vector-icons', () => ({ Feather: () => null, Ionicons: () => null }));

type Report = components['schemas']['ReportResponse'];
type StatusChange = components['schemas']['StatusChangeResponse'];
type ListNavigation = ComponentProps<typeof MyReportsScreen>['navigation'];
type DetailNavigation = ComponentProps<typeof ReportDetailScreen>['navigation'];

const mockedListReports = jest.mocked(listReports);
const mockedGetReport = jest.mocked(getReport);
const mockedListStatusChanges = jest.mocked(listReportStatusChanges);

/** Text that means a missing value leaked to the screen instead of "Not available". */
const LEAKED_VALUE = /\b(null|undefined|NaN)\b/;

// What the API returns to a citizen: no priority, version, actor or visibleToCitizen.
const FOUNTAIN: Report = {
  id: '0193a3c4-5d6e-7f80-9a1b-2c3d4e5f6a14',
  title: 'Leaking fountain',
  description: 'Water is leaking from the base of the fountain.',
  category: { id: '16fff6f7-e8ab-4841-ae3e-9dff80314c01', name: 'Urban furniture' },
  location: { latitude: 36.721, longitude: -4.4208, accuracy: 8 },
  reportedAt: '2026-10-20T11:00:00Z',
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
    status: 'REOPENED',
    category: { id: '16fff6f7-e8ab-4841-ae3e-9dff80314c01', name: 'Urban furniture' },
    reportedAt: '2026-10-20T11:00:00Z',
    updatedAt: '2026-10-23T09:15:00Z',
    closedAt: null,
  },
};

function change(
  id: string,
  instant: string,
  previousStatus: StatusChange['previousStatus'],
  newStatus: StatusChange['newStatus'],
): StatusChange {
  // The citizen never receives the reason of a resolution or a reopening (ADR-0020): it is null.
  return { id, instant, previousStatus, newStatus, reason: null };
}

function report(id: string, title: string, status: Report['incident']['status']): Report {
  return {
    ...FOUNTAIN,
    id,
    title,
    incident: { ...FOUNTAIN.incident, status, category: null },
  };
}
function screenText(): string {
  return screen
    .getAllByText(/./)
    .map((node) => String(node.props.children))
    .join(' | ');
}

async function renderDetail() {
  return renderWithQueries(
    <ReportDetailScreen
      navigation={{} as DetailNavigation}
      route={{ key: 'ReportDetail', name: 'ReportDetail', params: { reportId: FOUNTAIN.id } }}
    />,
  );
}

async function renderList() {
  return renderWithQueries(
    <MyReportsScreen
      navigation={{ navigate: jest.fn() } as unknown as ListNavigation}
      route={{ key: 'ReportList', name: 'ReportList' }}
    />,
  );
}

beforeEach(() => {
  mockedListReports.mockReset();
  mockedGetReport.mockReset().mockResolvedValue(ok(FOUNTAIN));
  jest.mocked(listReportAttachments).mockReset().mockResolvedValue(ok([]));
  mockedListStatusChanges.mockReset().mockResolvedValue(ok(onePage([])));
});

describe('citizen reports (#68)', () => {
  // T5: the contract also sends a null accuracy when the device did not report it.
  it('shows an unknown accuracy, address, neighbourhood and district as "Not available"', async () => {
    mockedGetReport.mockResolvedValue(
      ok({ ...FOUNTAIN, location: { ...FOUNTAIN.location, accuracy: null } }),
    );
    await renderDetail();

    await screen.findByText('Leaking fountain');
    expect(screen.getAllByText('Not available')).toHaveLength(4);
    expect(screenText()).not.toMatch(LEAKED_VALUE);
  });

  // T4: every entry is shown, and an entry without a reason shows no empty reason.
  it('shows the whole visible history without empty reasons when the API hides them', async () => {
    mockedListStatusChanges.mockResolvedValue(
      ok(
        onePage([
          change('1', '2026-10-20T11:00:00Z', null, 'REPORTED'),
          change('2', '2026-10-20T12:00:00Z', 'REPORTED', 'VALIDATED'),
          change('3', '2026-10-20T12:20:00Z', 'VALIDATED', 'ASSIGNED'),
          change('4', '2026-10-21T08:30:00Z', 'ASSIGNED', 'IN_PROGRESS'),
          change('5', '2026-10-21T12:00:00Z', 'IN_PROGRESS', 'RESOLVED'),
          change('6', '2026-10-23T09:15:00Z', 'RESOLVED', 'REOPENED'),
        ]),
      ),
    );
    await renderDetail();

    const timeline = await screen.findByTestId('history-timeline');
    expect(
      within(timeline)
        .getAllByText(/^(Reported|Validated|Assigned|Work started|Resolved|Reopened)$/)
        .map((entry) => entry.props.children),
    ).toEqual(['Reported', 'Validated', 'Assigned', 'Work started', 'Resolved', 'Reopened']);
    expect(within(timeline).queryByText('Reason')).not.toBeOnTheScreen();
    expect(within(timeline).queryByText('Message from the city council')).not.toBeOnTheScreen();
    expect(screenText()).not.toMatch(LEAKED_VALUE);
  });

  // T3: "Open" holds what can still change, a resolved report too; "Closed" only the final ones.
  // The API filters by the status of the incident each report belongs to now, so a report joined
  // to an open incident is open.
  it('asks each filter for its statuses from the first page, after scrolling the other', async () => {
    mockedListReports.mockImplementation(async (_api, query: ReportListQuery = {}) => {
      const closed = query.status?.includes('CLOSED') ?? false;
      const page = query.page ?? 0;
      return ok({
        content: closed
          ? [report('z', 'Graffiti cleaned', 'CLOSED')]
          : [report(`open-${page}`, `Open report ${page + 1}`, 'RESOLVED')],
        page: { number: page, size: 20, totalElements: closed ? 1 : 2, totalPages: closed ? 1 : 2 },
      });
    });
    await renderList();
    await screen.findByText('Open report 1');
    await fireEvent(screen.getByTestId('my-reports-list'), 'endReached');
    await screen.findByText('Open report 2');

    await fireEvent.press(screen.getByRole('tab', { name: 'Closed' }));
    await screen.findByText('Graffiti cleaned');

    const [openQuery] = mockedListReports.mock.calls[0]!.slice(1) as [ReportListQuery];
    const [closedQuery] = mockedListReports.mock.lastCall!.slice(1) as [ReportListQuery];
    expect([...(openQuery.status ?? [])].sort()).toEqual([
      'ASSIGNED',
      'IN_PROGRESS',
      'REOPENED',
      'REPORTED',
      'RESOLVED',
      'VALIDATED',
    ]);
    expect([...(closedQuery.status ?? [])].sort()).toEqual(['CLOSED', 'MERGED', 'REJECTED']);
    expect(closedQuery.page ?? 0).toBe(0);
    expect(screen.queryByText('Open report 1')).not.toBeOnTheScreen();
    expect(screen.queryByText('Open report 2')).not.toBeOnTheScreen();
  });
});
