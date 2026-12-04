import type { ApiClient } from './index';
import { callApi, type ApiResult } from './account';
import { callForm, type FormResult } from './incidents';
import type { components, operations } from './schema';

type Schemas = components['schemas'];

/** Query of `listReports`: `page` starts at 0; omitted values take the contract's defaults. */
export type ReportListQuery = NonNullable<operations['listReports']['parameters']['query']>;

/** Query of `listReportStatusChanges`: `page` starts at 0, `size` is 20 when omitted. */
export type ReportStatusChangeQuery = NonNullable<
  operations['listReportStatusChanges']['parameters']['query']
>;

/**
 * Sends a report (ADR-0029): the report and the incident it opens, with the same body, rules and
 * `Idempotency-Key` as `createIncident`, which it replaces. A retry with the same key and body
 * returns the report as it is now, also after an operator merged its incident (#289).
 */
export function createReport(
  client: ApiClient,
  body: Schemas['CreateIncidentRequest'],
  idempotencyKey: string,
): Promise<FormResult<Schemas['ReportResponse']>> {
  return callForm(
    () =>
      client.POST('/reports', {
        params: { header: { 'Idempotency-Key': idempotencyKey } },
        body,
      }),
    'the created report',
  );
}

/**
 * A page of the citizen's own reports, newest first, each with the incident it belongs to now;
 * `status` keeps those whose incident is now in one of those statuses.
 */
export function listReports(
  client: ApiClient,
  query: ReportListQuery = {},
): Promise<ApiResult<Schemas['ReportPageResponse']>> {
  return callApi(() => client.GET('/reports', { params: { query } }));
}

/** One of the citizen's reports. Another citizen's report answers `404`. */
export function getReport(
  client: ApiClient,
  reportId: string,
): Promise<ApiResult<Schemas['ReportResponse']>> {
  return callApi(() => client.GET('/reports/{reportId}', { params: { path: { reportId } } }));
}

/**
 * A page of the timeline of a report, oldest first: the history of every incident it belonged to,
 * each while it belonged to it, with one `MERGED` entry where it joined another report.
 */
export function listReportStatusChanges(
  client: ApiClient,
  reportId: string,
  query: ReportStatusChangeQuery = {},
): Promise<ApiResult<Schemas['StatusChangePageResponse']>> {
  return callApi(() =>
    client.GET('/reports/{reportId}/status-changes', { params: { path: { reportId }, query } }),
  );
}

/** The metadata of the photos the citizen uploaded to the report; they follow it after a merge. */
export function listReportAttachments(
  client: ApiClient,
  reportId: string,
): Promise<ApiResult<Schemas['AttachmentResponse'][]>> {
  return callApi(() =>
    client.GET('/reports/{reportId}/attachments', { params: { path: { reportId } } }),
  );
}
