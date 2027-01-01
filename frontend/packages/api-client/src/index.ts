import createClient from 'openapi-fetch';

import type { paths } from './schema';
import { createSessionFetch, type SessionOptions } from './session';

// schema.d.ts is generated from docs/api/openapi.yml with `pnpm generate:api` and committed.
// Never edit it by hand: the `contract` CI job fails when it differs from the contract.
export type { components, paths } from './schema';
export type {
  RefreshLock,
  SessionMark,
  SessionOptions,
  SessionTokens,
  TokenStore,
} from './session';
export { hasSessionEnded, markSession } from './session';
export {
  callApi,
  changePassword,
  enrollMfa,
  getCurrentUser,
  restoreSession,
  signIn,
  signOut,
  signUp,
  verifyMfa,
  type ApiFailure,
  type ApiResult,
  type MfaChallenge,
  type RefreshTokenTransport,
  type RestoredSession,
} from './account';
export {
  deletePushToken,
  getNotificationSettings,
  registerPushToken,
  updateNotificationSettings,
} from './notifications';
export {
  getAuditStatistics,
  listAuditEntries,
  type AuditEntryListQuery,
  type AuditStatisticsQuery,
} from './audit';
export { createUser, listUsers, resetUserMfa, updateUser, type UserListQuery } from './users';
export {
  acceptIncident,
  assignIncident,
  closeIncident,
  createIncidentComment,
  getIncident,
  getIncidentStatistics,
  getIncidentUrbanContext,
  listCategories,
  listDepartments,
  listDistricts,
  listIncidentClassificationChanges,
  listIncidentComments,
  listIncidentLocations,
  listIncidentMergeSuggestions,
  listIncidentReports,
  listIncidents,
  listIncidentStatusChanges,
  listTechnicians,
  mergeIncident,
  rejectIncident,
  reopenIncident,
  requestIncidentInformation,
  resolveIncident,
  updateIncident,
  validateIncident,
  type ClassificationChangeQuery,
  type CommentQuery,
  type FieldError,
  type FormResult,
  type IncidentListQuery,
  type IncidentLocationQuery,
  type IncidentReportListQuery,
  type IncidentStatisticsQuery,
  type StatusChangeQuery,
  type TechnicianQuery,
} from './incidents';
export { MAX_PAGE_SIZE, readPages, type PageOf, type ReadPages } from './pages';
export {
  getAttachmentContent,
  getAttachmentThumbnail,
  listIncidentAttachments,
  uploadReportAttachment,
  type LocalFile,
  type UploadOptions,
} from './attachments';
export {
  createReport,
  getReport,
  listReportAttachments,
  listReports,
  listReportStatusChanges,
  type ReportListQuery,
  type ReportStatusChangeQuery,
} from './citizen-reports';
export { listPlaces, type Place } from './places';
export {
  downloadIncidentReport,
  getIncidentReport,
  type IncidentReport,
  type IncidentReportQuery,
} from './reports';

/**
 * Creates a client whose paths, parameters and responses are typed from the contract. Each app
 * passes the base URL from its own configuration, never a hard-coded host, and its token store:
 * the client sends the access token and refreshes the session on its own.
 */
export function createApiClient(baseUrl: string, session: SessionOptions) {
  return createClient<paths>({ baseUrl, fetch: createSessionFetch(baseUrl, session) });
}

export type ApiClient = ReturnType<typeof createApiClient>;
