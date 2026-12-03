import {
  getAttachmentContent,
  getAttachmentThumbnail,
  getReport,
  listCategories,
  listReportAttachments,
  listReports,
  listReportStatusChanges,
  readPages,
} from '@urbanpulse/api-client';
import { useQuery, type QueryClient } from '@tanstack/react-query';

import { blobToDataUri } from '../attachments/blob-uri';
import { dataOf } from '../query-client';
import { useSession } from '../session/SessionContext';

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

/** One of the citizen's reports, with the status, category and dates of its incident now. */
export function useReport(reportId: string) {
  const { api } = useSession();
  return useQuery({
    queryKey: reportKeys.detail(reportId),
    queryFn: () => dataOf(getReport(api, reportId)),
  });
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
