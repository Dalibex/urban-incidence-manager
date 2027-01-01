import type { ApiClient } from './index';
import { callApi, isNetworkFailure, isProblem, type ApiFailure, type ApiResult } from './account';
import type { components, operations } from './schema';

type Category = components['schemas']['CategoryResponse'];
type IncidentResponse = components['schemas']['IncidentResponse'];
type UpdateIncidentRequest = components['schemas']['UpdateIncidentRequest'];
type Schemas = components['schemas'];

/** One invalid field of a `422` problem body (`Problem.errors` items). */
export type FieldError = components['schemas']['FieldError'];

/**
 * Result of a call that sends a form. A `422` carries `fieldErrors`, one entry per invalid field as
 * the contract defines in `Problem.errors`, so a form can show each message under its input.
 */
export type FormResult<T> =
  { ok: true; data: T } | { ok: false; failure: ApiFailure; fieldErrors: FieldError[] };

/**
 * Sets or corrects the category and the priority of an incident (#47). Send the `version` the
 * detail returned: a stale one answers `409` with `CONCURRENT_MODIFICATION`, and the incident must
 * be reloaded before deciding again.
 */
export function updateIncident(
  client: ApiClient,
  incidentId: string,
  body: UpdateIncidentRequest,
): Promise<FormResult<IncidentResponse>> {
  return callForm(
    () => client.PATCH('/incidents/{incidentId}', { params: { path: { incidentId } }, body }),
    'the incident',
  );
}

/**
 * The technician of the active assignment accepts the incident: `ASSIGNED` to `IN_PROGRESS`
 * (ADR-0020). A stale `version` answers `409` with `CONCURRENT_MODIFICATION`, a status that does not
 * allow it `409` with `INVALID_TRANSITION`, and an incident no longer assigned to them `404`.
 */
export function acceptIncident(
  client: ApiClient,
  incidentId: string,
  body: Schemas['IncidentActionRequest'],
): Promise<FormResult<IncidentResponse>> {
  return callForm(
    () =>
      client.POST('/incidents/{incidentId}/acceptance', {
        params: { path: { incidentId } },
        body,
      }),
    'the incident',
  );
}

/**
 * The technician of the active assignment resolves the incident: `IN_PROGRESS` to `RESOLVED`
 * (ADR-0020). `reason` holds the resolution notes, which the citizen never sees. It answers as
 * {@link acceptIncident} does, and `422` when the notes are missing.
 */
export function resolveIncident(
  client: ApiClient,
  incidentId: string,
  body: Schemas['IncidentReasonRequest'],
): Promise<FormResult<IncidentResponse>> {
  return callForm(
    () =>
      client.POST('/incidents/{incidentId}/resolution', {
        params: { path: { incidentId } },
        body,
      }),
    'the incident',
  );
}

/**
 * An operator or administrator validates a reported incident: `REPORTED` to `VALIDATED` (ADR-0020).
 * The category and the priority must be set first, or it answers `422` on `category` and
 * `priority`. A stale `version` answers `409` with `CONCURRENT_MODIFICATION` and a status that does
 * not allow it `409` with `INVALID_TRANSITION`.
 */
export function validateIncident(
  client: ApiClient,
  incidentId: string,
  body: Schemas['IncidentActionRequest'],
): Promise<FormResult<IncidentResponse>> {
  return callForm(
    () =>
      client.POST('/incidents/{incidentId}/validation', {
        params: { path: { incidentId } },
        body,
      }),
    'the incident',
  );
}

/**
 * An operator or administrator rejects a reported incident: `REPORTED` to `REJECTED`, which is
 * final (ADR-0020). The citizen sees `reason`, which is required. It answers as
 * {@link validateIncident} does, and `422` when the reason is missing.
 */
export function rejectIncident(
  client: ApiClient,
  incidentId: string,
  body: Schemas['IncidentReasonRequest'],
): Promise<FormResult<IncidentResponse>> {
  return callForm(
    () =>
      client.POST('/incidents/{incidentId}/rejection', {
        params: { path: { incidentId } },
        body,
      }),
    'the incident',
  );
}

/**
 * An operator or administrator asks the citizen for more information on a reported incident. It
 * stays `REPORTED` with a new `version`, and `reason`, the message the citizen sees, is one more
 * entry of its history (ADR-0020). It answers as {@link rejectIncident} does.
 */
export function requestIncidentInformation(
  client: ApiClient,
  incidentId: string,
  body: Schemas['IncidentReasonRequest'],
): Promise<FormResult<IncidentResponse>> {
  return callForm(
    () =>
      client.POST('/incidents/{incidentId}/information-requests', {
        params: { path: { incidentId } },
        body,
      }),
    'the incident',
  );
}

/**
 * An operator or administrator assigns a `VALIDATED` or `REOPENED` incident to an active department
 * and, optionally, an active technician and a team, or reassigns an `ASSIGNED` one (ADR-0020). It
 * answers as {@link closeIncident} does, and `422` for a department or technician that is not active.
 */
export function assignIncident(
  client: ApiClient,
  incidentId: string,
  body: Schemas['CreateAssignmentRequest'],
): Promise<FormResult<IncidentResponse>> {
  return callForm(
    () =>
      client.POST('/incidents/{incidentId}/assignments', {
        params: { path: { incidentId } },
        body,
      }),
    'the incident',
  );
}

/**
 * An operator or administrator closes a resolved incident: `RESOLVED` to `CLOSED`, which is final
 * and sets `closedAt` (ADR-0020). A stale `version` answers `409` with `CONCURRENT_MODIFICATION`
 * and a status that does not allow it `409` with `INVALID_TRANSITION`.
 */
export function closeIncident(
  client: ApiClient,
  incidentId: string,
  body: Schemas['IncidentActionRequest'],
): Promise<FormResult<IncidentResponse>> {
  return callForm(
    () =>
      client.POST('/incidents/{incidentId}/closure', {
        params: { path: { incidentId } },
        body,
      }),
    'the incident',
  );
}

/** Query of `listIncidentComments`: `page` starts at 0, `size` is at most 100. */
export type CommentQuery = NonNullable<operations['listIncidentComments']['parameters']['query']>;

/**
 * A page of the internal comments of an incident, oldest first (#50). Only staff who may see the
 * incident read them; a citizen gets `403`.
 */
export function listIncidentComments(
  client: ApiClient,
  incidentId: string,
  query: CommentQuery = {},
): Promise<ApiResult<Schemas['CommentPageResponse']>> {
  return callApi(() =>
    client.GET('/incidents/{incidentId}/comments', { params: { path: { incidentId }, query } }),
  );
}

/**
 * An operator or administrator reopens a resolved incident: `RESOLVED` to `REOPENED`, after which
 * it can be assigned again (ADR-0020). `reason` is required and only staff see it. It answers as
 * {@link closeIncident} does, and `422` when the reason is missing.
 */
export function reopenIncident(
  client: ApiClient,
  incidentId: string,
  body: Schemas['IncidentReasonRequest'],
): Promise<FormResult<IncidentResponse>> {
  return callForm(
    () =>
      client.POST('/incidents/{incidentId}/reopening', {
        params: { path: { incidentId } },
        body,
      }),
    'the incident',
  );
}

/**
 * An operator or administrator merges a duplicate incident into another one: `REPORTED` or
 * `VALIDATED` to `MERGED`, which is final (ADR-0029). Its reports move to `targetIncidentId`, which
 * remains. `version` and `targetVersion` are the versions of both incidents as the client read them:
 * either one stale answers `409` with `CONCURRENT_MODIFICATION`, a status rule `409` with
 * `INVALID_TRANSITION`, and a missing reason or a target equal to the incident `422`.
 */
export function mergeIncident(
  client: ApiClient,
  incidentId: string,
  body: Schemas['MergeIncidentRequest'],
): Promise<FormResult<IncidentResponse>> {
  return callForm(
    () =>
      client.POST('/incidents/{incidentId}/merge', {
        params: { path: { incidentId } },
        body,
      }),
    'the incident',
  );
}

/** Query of `listIncidentReports`: `page` starts at 0, `size` is at most 100. */
export type IncidentReportListQuery = NonNullable<
  operations['listIncidentReports']['parameters']['query']
>;

/**
 * A page of the citizen reports an incident unifies, oldest first (ADR-0029): the one that opened
 * it and those of the incidents merged into it, never who sent them. Staff who may not see the
 * incident get `404`.
 */
export function listIncidentReports(
  client: ApiClient,
  incidentId: string,
  query: IncidentReportListQuery = {},
): Promise<ApiResult<Schemas['IncidentReportEntryPageResponse']>> {
  return callApi(() =>
    client.GET('/incidents/{incidentId}/reports', { params: { path: { incidentId }, query } }),
  );
}

/**
 * The incidents an incident may be merged into, closest first and at most a few (ADR-0029, #337).
 * An incident that cannot be merged gets an empty list. Only operators and administrators ask.
 */
export function listIncidentMergeSuggestions(
  client: ApiClient,
  incidentId: string,
): Promise<ApiResult<Schemas['MergeSuggestionResponse'][]>> {
  return callApi(() =>
    client.GET('/incidents/{incidentId}/merge-suggestions', { params: { path: { incidentId } } }),
  );
}

/**
 * Adds an internal comment to an incident (#50). Citizens never see it. Staff who may not see the
 * incident, such as a technician it is no longer assigned to, get `404`.
 */
export function createIncidentComment(
  client: ApiClient,
  incidentId: string,
  body: Schemas['CreateCommentRequest'],
): Promise<FormResult<Schemas['CommentResponse']>> {
  return callForm(
    () =>
      client.POST('/incidents/{incidentId}/comments', {
        params: { path: { incidentId } },
        body,
      }),
    'the created comment',
  );
}

/** `what` names the resource of a success; leave it out for a call that answers `204`, with none. */
export async function callForm<T>(
  call: () => Promise<{ data?: T; error?: unknown; response: Response }>,
  what?: string,
): Promise<FormResult<T>> {
  let result: { data?: T; error?: unknown; response: Response };
  try {
    result = await call();
  } catch (error) {
    if (isNetworkFailure(error)) {
      return { ok: false, failure: { kind: 'network' }, fieldErrors: [] };
    }
    throw error;
  }
  if (result.response.ok) {
    // The contract always returns the resource on success; anything else is an implementation bug.
    if (what !== undefined && !result.data) {
      throw new Error(`The API did not return ${what}.`);
    }
    return { ok: true, data: result.data as T };
  }
  const problem = isProblem(result.error) ? result.error : undefined;
  return {
    ok: false,
    failure: { kind: 'problem', status: result.response.status, code: problem?.code },
    fieldErrors: problem?.errors ?? [],
  };
}

/** The active categories, ordered by name, for the category choice of the report form. */
export function listCategories(client: ApiClient): Promise<ApiResult<Category[]>> {
  return callApi(() => client.GET('/categories'));
}

/** The active departments, ordered by name, for the department filter of staff listings. */
export function listDepartments(
  client: ApiClient,
): Promise<ApiResult<Schemas['DepartmentResponse'][]>> {
  return callApi(() => client.GET('/departments'));
}

/**
 * The districts of Málaga by their official names, ordered by name, for the district filter of
 * staff listings (#59). Empty while the backend has not loaded the boundaries yet.
 */
export function listDistricts(
  client: ApiClient,
): Promise<ApiResult<Schemas['DistrictResponse'][]>> {
  return callApi(() => client.GET('/districts'));
}

/** Query of `listTechnicians`: `page` starts at 0; omitted values take the contract's defaults. */
export type TechnicianQuery = NonNullable<operations['listTechnicians']['parameters']['query']>;

/** A page of the active technicians, ordered by name and then by id, for the assignment form. */
export function listTechnicians(
  client: ApiClient,
  query: TechnicianQuery = {},
): Promise<ApiResult<Schemas['TechnicianPageResponse']>> {
  return callApi(() => client.GET('/technicians', { params: { query } }));
}

/** Query of `listIncidents`: `page` starts at 0; omitted values take the contract's defaults. */
export type IncidentListQuery = NonNullable<operations['listIncidents']['parameters']['query']>;

/** A page of incidents the caller may see, newest first unless `sort` says otherwise. */
export function listIncidents(
  client: ApiClient,
  query: IncidentListQuery = {},
): Promise<ApiResult<Schemas['IncidentPageResponse']>> {
  return callApi(() => client.GET('/incidents', { params: { query } }));
}

/**
 * Query of `listIncidentLocations`: the filters of `listIncidents`, an optional bounding box, and
 * `page` and `size`.
 */
export type IncidentLocationQuery = NonNullable<
  operations['listIncidentLocations']['parameters']['query']
>;

/**
 * A page of the positions of the incidents the caller may see, for the map, the newest reported
 * first. The pages are not a snapshot: an incident reported, or one that changes status or priority,
 * between two pages can make a position repeat or be skipped. Not cached by the API.
 */
export function listIncidentLocations(
  client: ApiClient,
  query: IncidentLocationQuery = {},
): Promise<ApiResult<Schemas['IncidentPositionPageResponse']>> {
  return callApi(() => client.GET('/incident-locations', { params: { query } }));
}

/** Query of `getIncidentStatistics`: the filters of `listIncidents`, the same as the map's. */
export type IncidentStatisticsQuery = NonNullable<
  operations['getIncidentStatistics']['parameters']['query']
>;

/**
 * How many incidents the caller may see match the filters, by status, priority, category and
 * department, with no cap: the dashboard beside the map (#177). Not cached by the API.
 */
export function getIncidentStatistics(
  client: ApiClient,
  query: IncidentStatisticsQuery = {},
): Promise<ApiResult<Schemas['IncidentStatisticsResponse']>> {
  return callApi(() => client.GET('/incident-statistics', { params: { query } }));
}

/** The full incident. Someone else's incident answers `404`, the same as one that does not exist. */
export function getIncident(
  client: ApiClient,
  incidentId: string,
): Promise<ApiResult<Schemas['IncidentResponse']>> {
  return callApi(() => client.GET('/incidents/{incidentId}', { params: { path: { incidentId } } }));
}

/**
 * The urban context of an incident, for staff: today its weather from Open-Meteo (ADR-0018). An
 * incident the caller may not see answers `404`, and a role that may not read it `403`.
 */
export function getIncidentUrbanContext(
  client: ApiClient,
  incidentId: string,
): Promise<ApiResult<Schemas['UrbanContextResponse']>> {
  return callApi(() =>
    client.GET('/incidents/{incidentId}/urban-context', { params: { path: { incidentId } } }),
  );
}

/** Query of `listIncidentClassificationChanges`: `page` starts at 0, `size` is at most 100. */
export type ClassificationChangeQuery = NonNullable<
  operations['listIncidentClassificationChanges']['parameters']['query']
>;

/**
 * A page of the classification changes of an incident, oldest first (#47). Only staff may read
 * them; a citizen gets `403`.
 */
export function listIncidentClassificationChanges(
  client: ApiClient,
  incidentId: string,
  query: ClassificationChangeQuery = {},
): Promise<ApiResult<Schemas['ClassificationChangePageResponse']>> {
  return callApi(() =>
    client.GET('/incidents/{incidentId}/classification-changes', {
      params: { path: { incidentId }, query },
    }),
  );
}

/** Query of `listIncidentStatusChanges`: `page` starts at 0, `size` is 20 when omitted. */
export type StatusChangeQuery = NonNullable<
  operations['listIncidentStatusChanges']['parameters']['query']
>;

/** A page of the status history of an incident, oldest first. */
export function listIncidentStatusChanges(
  client: ApiClient,
  incidentId: string,
  query: StatusChangeQuery = {},
): Promise<ApiResult<Schemas['StatusChangePageResponse']>> {
  return callApi(() =>
    client.GET('/incidents/{incidentId}/status-changes', {
      params: { path: { incidentId }, query },
    }),
  );
}
