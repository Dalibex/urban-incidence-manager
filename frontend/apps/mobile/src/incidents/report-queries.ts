import {
  getAttachmentContent,
  getAttachmentThumbnail,
  getReport,
  listCategories,
  listReportAttachments,
  listReports,
  listReportStatusChanges,
  readPages,
  type components,
} from '@urbanpulse/api-client';
import { useQuery, useQueryClient, type QueryClient, type QueryState } from '@tanstack/react-query';

import { blobToDataUri } from '../attachments/blob-uri';
import { dataOf } from '../query-client';
import { useSession } from '../session/SessionContext';

type Report = components['schemas']['ReportResponse'];

export const categoryKeys = {
  active: ['categories'] as const,
};

/**
 * The citizen's reports (ADR-0029). A report keeps its own id through a merge, so the screens follow
 * it by that id, never by the incident it belongs to.
 */
export const reportKeys = {
  all: ['reports'] as const,
  mine: ['reports', 'mine'] as const,
  detail: (reportId: string) => ['reports', reportId] as const,
  history: (reportId: string) => ['reports', reportId, 'status-changes'] as const,
  // Under `all`, so refreshing the reports refreshes the photos too.
  attachments: (reportId: string) => ['reports', reportId, 'attachments'] as const,
};

export const attachmentKeys = {
  all: ['attachments'] as const,
  content: (attachmentId: string) => ['attachments', attachmentId, 'content'] as const,
  thumbnail: (attachmentId: string) => ['attachments', attachmentId, 'thumbnail'] as const,
};

/**
 * Every report of the citizen, newest first, read page after page (#360). `GET /reports` has no
 * status filter, so *My reports* splits them into open and closed by the status of the incident
 * each one belongs to now: a report merged into an open incident stays open. A page that fails
 * fails the whole read, so the list never shows reports missing without saying so.
 */
export function useMyReports() {
  const { api } = useSession();
  return useQuery({
    queryKey: reportKeys.mine,
    queryFn: async () => (await dataOf(readPages((query) => listReports(api, query)))).items,
  });
}

/** How often a pending address is read again: the backend's worker runs every 30 s (#375). */
export const PENDING_POLL_INTERVAL_MS = 15_000;

/** Reads of a pending address before the screen stops on its own: two minutes in all. */
export const PENDING_POLL_CHECKS = 8;

/**
 * One of the citizen's reports, with the status, category, dates and place of its incident now.
 * While the address of that incident is `PENDING`, it is read again every 15 s, up to two minutes,
 * so the address the worker resolves replaces *Looking up the address…* (#436); later, a pull to
 * refresh or coming back to the app reads it, and {@link useReportDetail} tells the screen that it
 * stopped.
 */
export function useReport(reportId: string) {
  const { api } = useSession();
  return useQuery({
    queryKey: reportKeys.detail(reportId),
    queryFn: () => dataOf(getReport(api, reportId)),
    refetchInterval: (query) => (waitingForAddress(query.state) ? PENDING_POLL_INTERVAL_MS : false),
  });
}

/**
 * The report of its detail screen, and whether the screen stopped reading it on its own while its
 * address is still `PENDING`: after the last check, or after a failed read. The screen then says
 * the address has not arrived yet, instead of a progress it no longer follows (#436).
 */
export function useReportDetail(reportId: string) {
  const queryClient = useQueryClient();
  const report = useReport(reportId);
  // Read again on every answer and every failure (each changes one of the two), so the count and
  // the status are current.
  const state =
    report.dataUpdatedAt > 0 || report.errorUpdatedAt > 0
      ? queryClient.getQueryState<Report>(reportKeys.detail(reportId))
      : undefined;
  return {
    report,
    addressWaitEnded:
      state?.data?.incident.place.addressStatus === 'PENDING' && !waitingForAddress(state),
  };
}

/**
 * Only successful reads count, and a failed read stops it too: the screen keeps the report with
 * its notice, never a poll that keeps failing. The count belongs to the cached query, so it
 * survives a navigation while it is kept.
 */
function waitingForAddress(state: QueryState<Report>): boolean {
  return (
    state.status === 'success' &&
    state.data?.incident.place.addressStatus === 'PENDING' &&
    state.dataUpdateCount <= PENDING_POLL_CHECKS
  );
}

/**
 * The timeline of the report, read page after page (#360): the history of every incident it
 * belonged to, each while it belonged to it, with one entry where it joined another report of the
 * same problem. The API leaves out the internal entries and the reasons written for another
 * citizen. A page that fails fails the whole read, so the timeline is never shown with entries
 * missing.
 */
export function useReportHistory(reportId: string) {
  const { api } = useSession();
  return useQuery({
    queryKey: reportKeys.history(reportId),
    queryFn: async () =>
      (await dataOf(readPages((query) => listReportStatusChanges(api, reportId, query)))).items,
  });
}

/** The photos the citizen uploaded to the report; they follow it after a merge. */
export function useReportAttachments(reportId: string) {
  const { api } = useSession();
  return useQuery({
    queryKey: reportKeys.attachments(reportId),
    queryFn: () => dataOf(listReportAttachments(api, reportId)),
  });
}

/**
 * The file of one photo as a URI for `Image`, downloaded with the session's token, never through a
 * public URL.
 */
export function useAttachmentContent(attachmentId: string) {
  const { api } = useSession();
  return useQuery({
    queryKey: attachmentKeys.content(attachmentId),
    queryFn: async () => blobToDataUri(await dataOf(getAttachmentContent(api, attachmentId))),
    // A stored photo never changes, so it is not downloaded again.
    staleTime: Infinity,
  });
}

/**
 * The small version of one photo (#423) as a URI for `Image`, for the thumbnails of *My reports*:
 * a few KB instead of the whole photo. Kept apart from {@link useAttachmentContent}, so the detail
 * still shows the whole photo.
 */
export function useAttachmentThumbnail(attachmentId: string) {
  const { api } = useSession();
  return useQuery({
    queryKey: attachmentKeys.thumbnail(attachmentId),
    queryFn: async () => blobToDataUri(await dataOf(getAttachmentThumbnail(api, attachmentId))),
    // Not downloaded again while the app runs. A photo without a thumbnail answers the photo
    // itself, which is then kept until the app starts again, even if the one-off process of the
    // deployment generates its thumbnail meanwhile.
    staleTime: Infinity,
  });
}

/**
 * Downloads again the photos that failed. They live outside {@link reportKeys}, so a pull to
 * refresh does not reach them; a photo already loaded never changes and is left alone.
 */
export function refetchFailedPhotos(queryClient: QueryClient): Promise<void> {
  return queryClient.refetchQueries({
    queryKey: attachmentKeys.all,
    predicate: (query) => query.state.status === 'error',
  });
}

/** The active categories, for the optional category of the report form. */
export function useCategories() {
  const { api } = useSession();
  return useQuery({
    queryKey: categoryKeys.active,
    queryFn: () => dataOf(listCategories(api)),
  });
}
