import {
  acceptIncident,
  assignIncident,
  closeIncident,
  createIncidentComment,
  getAttachmentContent,
  getIncident,
  getIncidentStatistics,
  getIncidentUrbanContext,
  hasSessionEnded,
  listCategories,
  listDepartments,
  listDistricts,
  listIncidentAttachments,
  listIncidentClassificationChanges,
  listIncidentComments,
  listIncidentLocations,
  listIncidentMergeSuggestions,
  listIncidentReports,
  listIncidents,
  listIncidentStatusChanges,
  listTechnicians,
  mergeIncident,
  readPages,
  rejectIncident,
  reopenIncident,
  requestIncidentInformation,
  resolveIncident,
  updateIncident,
  validateIncident,
  type ApiClient,
  type ApiResult,
  type components,
  type FormResult,
  type PageOf,
} from '@urbanpulse/api-client';
import {
  hashKey,
  keepPreviousData,
  useIsFetching,
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
  type QueryState,
} from '@tanstack/react-query';

import { dataOf } from '../query-client';
import { useSession } from '../session/SessionContext';
import { toListQuery, type IncidentFilters } from './filters/incident-filters';

/** Rows per page of the inbox; the API allows up to 100 (docs/api.md, "Listings"). */
export const INBOX_PAGE_SIZE = 20;

/** How often the map reads the positions again, so a new incident appears without a reload. */
export const MAP_REFRESH_INTERVAL_MS = 15_000;

/**
 * The most pages of positions the map reads for one view: the 1,000 newest incidents, which the
 * map clusters well. With more in the view, the map says so and asks to zoom in instead of sending
 * a request per hundred incidents of the whole city (#360).
 */
export const MAP_MAX_PAGES = 10;

/** The part of the map on screen, as the bounding box of `listIncidentLocations` (WGS 84). */
export interface MapArea {
  minLatitude: number;
  minLongitude: number;
  maxLatitude: number;
  maxLongitude: number;
}

type Incident = components['schemas']['IncidentResponse'];
type UpdateIncidentRequest = components['schemas']['UpdateIncidentRequest'];
type IncidentActionRequest = components['schemas']['IncidentActionRequest'];
type IncidentReasonRequest = components['schemas']['IncidentReasonRequest'];
type CreateAssignmentRequest = components['schemas']['CreateAssignmentRequest'];
type MergeIncidentRequest = components['schemas']['MergeIncidentRequest'];

const incidentKeys = {
  page: (page: number, filters: IncidentFilters) => ['incidents', 'page', page, filters] as const,
  locations: (filters: IncidentFilters, area: MapArea | undefined) =>
    ['incidents', 'locations', filters, area ?? null] as const,
  statistics: (filters: IncidentFilters) => ['incidents', 'statistics', filters] as const,
  latest: (filters: IncidentFilters) => ['incidents', 'latest', filters] as const,
  detail: (incidentId: string) => ['incidents', incidentId] as const,
  history: (incidentId: string) => ['incidents', incidentId, 'status-changes'] as const,
  classificationChanges: (incidentId: string) =>
    ['incidents', incidentId, 'classification-changes'] as const,
  attachments: (incidentId: string) => ['incidents', incidentId, 'attachments'] as const,
  comments: (incidentId: string) => ['incidents', incidentId, 'comments'] as const,
  urbanContext: (incidentId: string) => ['incidents', incidentId, 'urban-context'] as const,
  reports: (incidentId: string, page: number) =>
    ['incidents', incidentId, 'reports', page] as const,
  mergeSuggestions: (incidentId: string) => ['incidents', incidentId, 'merge-suggestions'] as const,
  categories: ['categories'] as const,
};

/**
 * One page of the incidents the user may see that match `filters`, newest first (the API's default
 * order, with `id` as the tie-break, so no row appears on two pages).
 *
 * @param page starting at 0, as in the API
 */
export function useIncidentPage(page: number, filters: IncidentFilters) {
  const { api } = useSession();
  return useQuery({
    queryKey: incidentKeys.page(page, filters),
    queryFn: () =>
      dataOf(listIncidents(api, { page, size: INBOX_PAGE_SIZE, ...toListQuery(filters) })),
    // The current rows stay on screen while the next page loads, so the table does not jump.
    placeholderData: keepPreviousData,
  });
}

/**
 * The positions of the incidents the user may see that match `filters` inside `area`, for the map
 * (#196, #360): every page of the area, newest first, up to {@link MAP_MAX_PAGES}, with
 * `totalElements` telling how many match in all. Nothing is read until the map reports its area, so
 * opening the map does not read the whole city first and then the part on screen.
 *
 * The pages are not a snapshot: an incident reported or changed between two pages can repeat a
 * position, which is dropped by its id, so the map draws one marker per incident and counts it once.
 *
 * They are read again every {@link MAP_REFRESH_INTERVAL_MS}. A page that fails, the first or one in
 * the middle, fails the whole read: the last complete positions (`data`) stay next to the error, so
 * the map never draws half of an area as if it were all of it.
 */
export function useIncidentLocations(filters: IncidentFilters, area: MapArea | undefined) {
  const { api } = useSession();
  return useQuery({
    queryKey: incidentKeys.locations(filters, area),
    queryFn: async () => {
      const read = await dataOf(
        readPages(
          (page) => listIncidentLocations(api, { ...toListQuery(filters), ...area, ...page }),
          MAP_MAX_PAGES,
        ),
      );
      return { ...read, items: withoutRepeats(read.items) };
    },
    enabled: area !== undefined,
    refetchInterval: MAP_REFRESH_INTERVAL_MS,
    // The markers stay on the map while other filters or another area load, instead of emptying.
    placeholderData: keepPreviousData,
  });
}

/** The items in their order, each id only the first time it comes. */
function withoutRepeats<T extends { id: string }>(items: T[]): T[] {
  const seen = new Set<string>();
  return items.filter((item) => !seen.has(item.id) && seen.add(item.id));
}

/**
 * The counts of the dashboard beside the map (#177), with the same filters and read on the same
 * interval as {@link useIncidentLocations}. They are two requests with their own timers, so for a
 * few seconds a new incident may be on the map and not yet counted, or the reverse. A failed
 * refresh keeps the last counts (`data`) next to the error, as the map does.
 */
export function useIncidentStatistics(filters: IncidentFilters) {
  const { api } = useSession();
  return useQuery({
    queryKey: incidentKeys.statistics(filters),
    queryFn: () => dataOf(getIncidentStatistics(api, toListQuery(filters))),
    refetchInterval: MAP_REFRESH_INTERVAL_MS,
    placeholderData: keepPreviousData,
  });
}

/** How many of the latest incidents the dashboard of the map lists. */
export const LATEST_COUNT = 5;

/**
 * The latest incidents reported that match the filters of the map (#177): the first page of
 * `listIncidents`, newest first, read again with the map.
 */
export function useLatestIncidents(filters: IncidentFilters) {
  const { api } = useSession();
  return useQuery({
    queryKey: incidentKeys.latest(filters),
    queryFn: () =>
      dataOf(listIncidents(api, { page: 0, size: LATEST_COUNT, ...toListQuery(filters) })),
    refetchInterval: MAP_REFRESH_INTERVAL_MS,
    placeholderData: keepPreviousData,
  });
}

/**
 * The queries the map screen reads together for `filters`, to read them again as one: the
 * positions of `area`, the counts and the latest incidents. A part the screen does not show (a hidden panel)
 * has no observer and is left alone, so it does not start asking; one already being read is not
 * restarted.
 */
export function useMapQueries(filters: IncidentFilters, area?: MapArea) {
  const queryClient = useQueryClient();
  const keys = {
    locations: incidentKeys.locations(filters, area),
    statistics: incidentKeys.statistics(filters),
    latest: incidentKeys.latest(filters),
  };
  const refetch = (...queryKeys: (readonly unknown[])[]) =>
    Promise.all(
      queryKeys.map((queryKey) =>
        queryClient.refetchQueries(
          { queryKey, exact: true, type: 'active' },
          { cancelRefetch: false },
        ),
      ),
    );
  const hashes = new Set(Object.values(keys).map((key) => hashKey(key)));
  // Whether any of the three is being read, whoever asked.
  const isFetching = useIsFetching({ predicate: (query) => hashes.has(query.queryHash) }) > 0;

  return {
    isFetching,
    refetchAll: () => refetch(keys.locations, keys.statistics, keys.latest),
    refetchSummary: () => refetch(keys.statistics, keys.latest),
    /** When the oldest of the parts on screen was read: what the page shows is not newer. */
    oldestReadAt: () =>
      Math.min(
        ...Object.values(keys)
          .map((queryKey) => queryClient.getQueryCache().find({ queryKey, exact: true }))
          .filter(
            (query) => query && query.getObserversCount() > 0 && query.state.dataUpdatedAt > 0,
          )
          .map((query) => query!.state.dataUpdatedAt),
      ),
  };
}

/**
 * One incident. While its address is `PENDING`, it is read again every 15 s, up to two minutes, so
 * the address the worker resolves after the report replaces *Looking up the address…* (#436); then
 * {@link useIncidentDetail} tells the page that it stopped.
 *
 * @param refetchInterval how often to read it again while it is shown, in ms, whatever its address;
 *   the map's summary reads it with the markers, so it never shows an older status than its marker
 *   (#287)
 */
export function useIncident(incidentId: string, refetchInterval?: number) {
  const { api } = useSession();
  return useQuery({
    queryKey: incidentKeys.detail(incidentId),
    queryFn: () => dataOf(getIncident(api, incidentId)),
    refetchInterval:
      refetchInterval ??
      ((query) =>
        waitingFor(query, addressPending, ADDRESS_POLL_CHECKS) === 'polling'
          ? ADDRESS_POLL_INTERVAL_MS
          : false),
  });
}

/**
 * The incident of its detail page, and whether the page stopped reading it on its own while its
 * address is still `PENDING`: after the last check, or after a failed read. The page then says the
 * address has not arrived yet and offers to check again, instead of a progress it no longer
 * follows (#436).
 */
export function useIncidentDetail(incidentId: string) {
  const queryClient = useQueryClient();
  const incident = useIncident(incidentId);
  // Read again on every answer and every failure (each changes one of the two), so the count and
  // the status are current.
  const query =
    incident.dataUpdatedAt > 0 || incident.errorUpdatedAt > 0
      ? queryClient
          .getQueryCache()
          .find<Incident>({ queryKey: incidentKeys.detail(incidentId), exact: true })
      : undefined;
  return { incident, addressWaitEnded: query ? addressWaitEnded(query) : false };
}

function addressPending(incident: Incident): boolean {
  return incident.location.addressStatus === 'PENDING';
}

function addressWaitEnded(query: CachedQuery<Incident>): boolean {
  const { data } = query.state;
  return (
    data !== undefined &&
    addressPending(data) &&
    waitingFor(query, addressPending, ADDRESS_POLL_CHECKS) !== 'polling'
  );
}

/** How often a pending address is read again: its worker runs every 30 s (#375). */
export const ADDRESS_POLL_INTERVAL_MS = 15_000;

/** Reads of a pending address before the screen stops on its own: two minutes in all. */
export const ADDRESS_POLL_CHECKS = 8;

/**
 * How often a pending weather is read again. The weather comes from a grid taken every 30 minutes
 * (ADR-0028), so a read a minute is enough.
 */
export const WEATHER_POLL_INTERVAL_MS = 60_000;

/**
 * Reads of a pending weather before the screen stops on its own: 45 minutes in all, the most the
 * weather of a new report can take (ADR-0028).
 */
export const WEATHER_POLL_CHECKS = 45;

/**
 * The urban context of an incident. While it is `PENDING`, it is read again every minute, up to 45
 * minutes; then the section offers to check again instead of polling for ever.
 */
export function useIncidentUrbanContext(incidentId: string) {
  const { api } = useSession();
  const queryClient = useQueryClient();
  const queryKey = incidentKeys.urbanContext(incidentId);
  const context = useQuery({
    queryKey,
    queryFn: () => dataOf(getIncidentUrbanContext(api, incidentId)),
    refetchInterval: (query) =>
      waitingFor(query, weatherPending, WEATHER_POLL_CHECKS) === 'polling'
        ? WEATHER_POLL_INTERVAL_MS
        : false,
  });
  // Read again on every answer (dataUpdatedAt changes with each one), so the count is current.
  const query =
    context.dataUpdatedAt > 0
      ? queryClient
          .getQueryCache()
          .find<components['schemas']['UrbanContextResponse']>({ queryKey, exact: true })
      : undefined;
  return {
    context,
    stoppedWaiting: query
      ? waitingFor(query, weatherPending, WEATHER_POLL_CHECKS) === 'stopped'
      : false,
  };
}

function weatherPending(context: components['schemas']['UrbanContextResponse']): boolean {
  return context.status === 'PENDING';
}

/**
 * Whether data a worker has still to fill in is read again on its own. Only successful reads
 * count, not the answers of the operator's actions, and a failed read stops it too: the screen
 * then shows the failure with *Try again*, never a poll that keeps failing. The count belongs to
 * the cached query, so it survives a navigation while it is kept.
 */
function waitingFor<T>(
  query: CachedQuery<T>,
  pending: (data: T) => boolean,
  checks: number,
): 'polling' | 'stopped' | 'no' {
  const { state } = query;
  if (state.status !== 'success' || state.data === undefined || !pending(state.data)) {
    return 'no';
  }
  const reads = state.dataUpdateCount - (actionAnswers.get(query) ?? 0);
  return reads <= checks ? 'polling' : 'stopped';
}

/**
 * How many answers of an action {@link afterIncidentChange} put in each cached incident. They
 * raise `dataUpdateCount` as a read does, but they are not one of the reads of a pending address.
 * Kept per query, so the entry goes when the cache drops the query.
 */
const actionAnswers = new WeakMap<object, number>();

/** A query of the cache: its state, and its identity, which keys {@link actionAnswers}. */
interface CachedQuery<T> {
  readonly state: QueryState<T>;
}

/** Every status change of the incident, oldest first, read page after page (#360). */
export function useIncidentHistory(incidentId: string) {
  const { api } = useSession();
  return useQuery({
    queryKey: incidentKeys.history(incidentId),
    queryFn: () => readAllPages((query) => listIncidentStatusChanges(api, incidentId, query)),
  });
}

/** Every item of a paged listing, read page after page until the last one. */
async function readAllPages<T>(
  readPage: (query: { page: number; size: number }) => Promise<ApiResult<PageOf<T>>>,
): Promise<T[]> {
  return (await dataOf(readPages(readPage))).items;
}

/** Every classification change of the incident, oldest first, for the timeline of staff (#169). */
export function useClassificationChanges(incidentId: string) {
  const { api } = useSession();
  return useQuery({
    queryKey: incidentKeys.classificationChanges(incidentId),
    queryFn: () =>
      readAllPages((query) => listIncidentClassificationChanges(api, incidentId, query)),
  });
}

/** Every internal comment of the incident, oldest first, for the timeline of staff (#50). */
export function useIncidentComments(incidentId: string) {
  const { api } = useSession();
  return useQuery({
    queryKey: incidentKeys.comments(incidentId),
    queryFn: () => readAllPages((query) => listIncidentComments(api, incidentId, query)),
  });
}

/** Reports per page of the *Reports* section of the detail (ADR-0029). */
export const REPORTS_PAGE_SIZE = 10;

/**
 * One page of the reports of the incident (ADR-0029, #338): the one that opened it and those of the
 * incidents merged into it, oldest first, never who sent them.
 *
 * @param page starting at 0, as in the API
 */
export function useIncidentReports(incidentId: string, page: number) {
  const { api } = useSession();
  return useQuery({
    queryKey: incidentKeys.reports(incidentId, page),
    queryFn: () => dataOf(listIncidentReports(api, incidentId, { page, size: REPORTS_PAGE_SIZE })),
    // The current reports stay on screen while the next page loads, so the section does not jump.
    placeholderData: keepPreviousData,
  });
}

/**
 * The incidents this one may be merged into, closest first (ADR-0029, #337), each with the
 * `version` the merge sends back. Only operators ask for them, and only while the incident can be
 * merged: `enabled` is false otherwise, so a technician never asks for a list the API forbids them.
 */
export function useMergeSuggestions(incidentId: string, enabled: boolean) {
  const { api } = useSession();
  return useQuery({
    queryKey: incidentKeys.mergeSuggestions(incidentId),
    queryFn: () => dataOf(listIncidentMergeSuggestions(api, incidentId)),
    enabled,
  });
}

/** The metadata of the photos of an incident. */
export function useIncidentAttachments(incidentId: string) {
  const { api } = useSession();
  return useQuery({
    queryKey: incidentKeys.attachments(incidentId),
    queryFn: () => dataOf(listIncidentAttachments(api, incidentId)),
  });
}

/** The file of one photo, downloaded with the session's token, never through a public URL. */
export function useAttachmentContent(attachmentId: string) {
  const { api } = useSession();
  return useQuery({
    queryKey: ['attachments', attachmentId, 'content'],
    queryFn: () => dataOf(getAttachmentContent(api, attachmentId)),
    // A stored photo never changes (the API has no way to edit one), so it is not downloaded again.
    staleTime: Infinity,
  });
}

/**
 * The active categories, ordered by name: the options of the category filter and of the
 * classification panel. They change rarely.
 */
export function useCategories() {
  const { api } = useSession();
  return useQuery({
    queryKey: incidentKeys.categories,
    queryFn: () => dataOf(listCategories(api)),
    staleTime: 5 * 60_000,
  });
}

/** The active departments, ordered by name: the options of the department filter and the assignment. */
export function useDepartments() {
  const { api } = useSession();
  return useQuery({
    queryKey: ['departments'],
    queryFn: () => dataOf(listDepartments(api)),
  });
}

/**
 * The districts of Málaga, ordered by name, as the options of the district filter (#59): the id of
 * each one is its official name, which is also its value in the address and in the API. Empty until
 * the backend loads the boundaries.
 */
export function useDistricts() {
  const { api } = useSession();
  return useQuery({
    queryKey: ['districts'],
    queryFn: () => dataOf(listDistricts(api)),
    select: (districts) => districts.map(({ name }) => ({ id: name, name })),
  });
}

/**
 * Every active technician, ordered by name: the options of the assignment form (#185), read page
 * after page (#360).
 */
export function useTechnicians() {
  const { api } = useSession();
  return useQuery({
    queryKey: ['technicians'],
    queryFn: () => readAllPages((query) => listTechnicians(api, query)),
  });
}

/** The lists that a change of any incident can alter: the inbox, the map and its dashboard. */
const INCIDENT_LISTS: readonly unknown[] = ['page', 'locations', 'statistics', 'latest'];

/**
 * What every change of an incident does to the cache, so the screens show it without reloading:
 * the detail takes the incident the API answered, with its new `version`, and the inbox pages, the
 * map, its dashboard and the parts of this incident read separately (its history, for example) are
 * read again. Every mutation of the web calls it on success (#47 leaves the pattern for the
 * lifecycle actions).
 *
 * A reload of the detail still in flight is cancelled first: it was sent before the change, and
 * answering after it, it would bring back the old status and `version` (#287).
 */
export async function afterIncidentChange(
  queryClient: QueryClient,
  incident: Incident,
): Promise<void> {
  const detail = incidentKeys.detail(incident.id);
  await queryClient.cancelQueries({ queryKey: detail, exact: true });
  // Counted before it is set: setting it already decides whether the address is read again.
  const query = queryClient
    .getQueryCache()
    .build(queryClient, queryClient.defaultQueryOptions({ queryKey: detail }));
  actionAnswers.set(query, (actionAnswers.get(query) ?? 0) + 1);
  queryClient.setQueryData(detail, incident);
  await queryClient.invalidateQueries({
    predicate: ({ queryKey }) =>
      (queryKey[0] === 'incidents' && INCIDENT_LISTS.includes(queryKey[1])) ||
      (queryKey[0] === 'incidents' && queryKey[1] === incident.id && queryKey.length > 2),
  });
}

/**
 * A change of the incident sent from a form. The call resolves with the API's answer, a failure
 * included, so the form can show it next to its fields; only an unexpected bug rejects.
 */
function useIncidentChange<TBody>(
  send: (api: ApiClient, body: TBody) => Promise<FormResult<Incident>>,
) {
  const { api, markSession } = useSession();
  const queryClient = useQueryClient();
  return useMutation({
    // The session that sends the change, kept as the mutation's context.
    onMutate: () => markSession(),
    mutationFn: (body: TBody) => send(api, body),
    onSuccess: (result, _body, session) => {
      // After a sign-out the cache belongs to nobody, or to the next user: the answer stays out.
      if (result.ok && !hasSessionEnded(session)) {
        // Not awaited: the form answers as soon as the API does, while the lists reload.
        void afterIncidentChange(queryClient, result.data);
      }
    },
  });
}

/** Classifies the incident (#47). */
export function useUpdateIncident(incidentId: string) {
  return useIncidentChange((api, body: UpdateIncidentRequest) =>
    updateIncident(api, incidentId, body),
  );
}

/** The technician accepts the incident assigned to them (#187). */
export function useAcceptIncident(incidentId: string) {
  return useIncidentChange((api, body: IncidentActionRequest) =>
    acceptIncident(api, incidentId, body),
  );
}

/** The technician resolves the incident, with the resolution notes (#187). */
export function useResolveIncident(incidentId: string) {
  return useIncidentChange((api, body: IncidentReasonRequest) =>
    resolveIncident(api, incidentId, body),
  );
}

/** The operator validates the reported incident once it is classified (#189). */
export function useValidateIncident(incidentId: string) {
  return useIncidentChange((api, body: IncidentActionRequest) =>
    validateIncident(api, incidentId, body),
  );
}

/** The operator asks the citizen for more information on the reported incident (#189). */
export function useRequestIncidentInformation(incidentId: string) {
  return useIncidentChange((api, body: IncidentReasonRequest) =>
    requestIncidentInformation(api, incidentId, body),
  );
}

/** The operator rejects the reported incident, with the reason the citizen sees (#189). */
export function useRejectIncident(incidentId: string) {
  return useIncidentChange((api, body: IncidentReasonRequest) =>
    rejectIncident(api, incidentId, body),
  );
}

/** The operator assigns the incident, or reassigns an assigned one (#185). */
export function useAssignIncident(incidentId: string) {
  return useIncidentChange((api, body: CreateAssignmentRequest) =>
    assignIncident(api, incidentId, body),
  );
}

/** The operator closes the resolved incident after checking the work (#52). */
export function useCloseIncident(incidentId: string) {
  return useIncidentChange((api, body: IncidentActionRequest) =>
    closeIncident(api, incidentId, body),
  );
}

/** The operator reopens the resolved incident, with the reason the API requires (#52). */
export function useReopenIncident(incidentId: string) {
  return useIncidentChange((api, body: IncidentReasonRequest) =>
    reopenIncident(api, incidentId, body),
  );
}

/**
 * The operator merges the incident into another one (ADR-0029, #338). Besides the merged incident,
 * the target changes too: its reports, its photos and its history get those of the merged one, so
 * everything read of it is read again.
 */
export function useMergeIncident(incidentId: string) {
  const queryClient = useQueryClient();
  const merge = useIncidentChange((api, body: MergeIncidentRequest) =>
    mergeIncident(api, incidentId, body),
  );
  return {
    ...merge,
    mutateAsync: async (body: MergeIncidentRequest) => {
      const result = await merge.mutateAsync(body);
      if (result.ok) {
        void queryClient.invalidateQueries({
          queryKey: incidentKeys.detail(body.targetIncidentId),
        });
      }
      return result;
    },
  };
}

/**
 * Adds an internal comment (#50). Like the changes of the incident, it resolves with the API's
 * answer, a failure included. A comment does not change the incident, so only the comments of the
 * timeline are read again.
 */
export function useAddComment(incidentId: string) {
  const { api } = useSession();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (text: string) => createIncidentComment(api, incidentId, { text }),
    onSuccess: (result) => {
      if (result.ok) {
        void queryClient.invalidateQueries({ queryKey: incidentKeys.comments(incidentId) });
      }
    },
  });
}

/**
 * Reads the incident again, for example after a `409` that says it changed meanwhile. It resolves
 * with the incident as the cache then holds it: the one just read, or the earlier one if it could
 * not be read.
 */
export function useReloadIncident(incidentId: string) {
  const queryClient = useQueryClient();
  return async (): Promise<Incident | undefined> => {
    await queryClient.invalidateQueries({ queryKey: incidentKeys.detail(incidentId) });
    return queryClient.getQueryData<Incident>(incidentKeys.detail(incidentId));
  };
}
