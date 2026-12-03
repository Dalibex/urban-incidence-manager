import type { ApiClient } from './index';
import { callApi, isProblem, type ApiFailure, type ApiResult } from './account';
import type { components } from './schema';
import {
  hasSessionEnded,
  markSession,
  withoutTrailingSlashes,
  type SessionMark,
  type SessionTokens,
  type TokenStore,
} from './session';

type Attachment = components['schemas']['AttachmentResponse'];

/**
 * A file part as React Native's `FormData` takes it: the device reads the bytes from `uri`, so the
 * photo is never loaded into JavaScript memory. `name` is only shown; the server never uses it.
 */
export interface LocalFile {
  uri: string;
  name: string;
  type: string;
}

export interface UploadOptions {
  /** The same base URL the client was created with. */
  baseUrl: string;
  /** The same token store the client was created with. */
  tokenStore: TokenStore;
  /**
   * The session the upload belongs to, from `markSession` on the same store: by default, the one
   * the store holds when it is called. A caller that tries the same upload again passes the mark of
   * the first attempt, so a retry is never sent with a session that started later (#259).
   */
  session?: SessionMark;
  /** Fraction of the file sent so far, from 0 to 1. */
  onProgress?: (fraction: number) => void;
  /** Replaces `XMLHttpRequest`, for tests. */
  createRequest?: () => XMLHttpRequest;
  /** Replaces the clock that tells whether the access token has expired, for tests. */
  now?: () => Date;
}

/**
 * How long an upload may go without sending a byte or receiving the answer. A photo on a slow
 * mobile network may take minutes and still be moving, so there is no limit for the whole upload;
 * only a stalled one ends in an error.
 */
const STALL_TIMEOUT_MS = 60_000;

type Reply = { kind: 'network' } | { kind: 'response'; status: number; body: unknown };

// An upload whose session ended before the photo was sent answers as the API answers a request
// without a session: a `401`, which no caller retries, unlike a network failure.
const SESSION_ENDED: ApiResult<Attachment> = {
  ok: false,
  failure: { kind: 'problem', status: 401, code: undefined },
};

/**
 * Uploads one photo to an incident (`createIncidentAttachment`). It uses `XMLHttpRequest` instead
 * of the client's `fetch` because only XHR reports upload progress in React Native.
 *
 * A retry with the same content is safe: the API stores it once and answers `200` with the existing
 * attachment. The client owns the refresh (session.ts): an access token that has already expired is
 * refreshed with a small request before sending the photo, so the photo is not sent twice; if the
 * API still answers `401` (a clock that runs late), the session is refreshed and the upload is
 * repeated once. The photo is only ever sent with the session of `options.session`: once that
 * session has ended, by a sign-out or a rejected refresh, it is not sent with whatever the store
 * holds by then (#259).
 */
export function uploadIncidentAttachment(
  client: ApiClient,
  incidentId: string,
  file: LocalFile,
  options: UploadOptions,
): Promise<ApiResult<Attachment>> {
  return upload(client, `/incidents/${encodeURIComponent(incidentId)}/attachments`, file, options);
}

/**
 * Uploads one photo to one of the citizen's reports (`createReportAttachment`, ADR-0029), with the
 * same progress, retry and session rules as {@link uploadIncidentAttachment}. The photo counts
 * against the incident the report belongs to now, which must be `REPORTED`.
 */
export function uploadReportAttachment(
  client: ApiClient,
  reportId: string,
  file: LocalFile,
  options: UploadOptions,
): Promise<ApiResult<Attachment>> {
  return upload(client, `/reports/${encodeURIComponent(reportId)}/attachments`, file, options);
}

async function upload(
  client: ApiClient,
  path: string,
  file: LocalFile,
  options: UploadOptions,
): Promise<ApiResult<Attachment>> {
  const url = `${withoutTrailingSlashes(options.baseUrl)}${path}`;
  const now = options.now ?? (() => new Date());
  const session = options.session ?? markSession(options.tokenStore);
  let tokens = await options.tokenStore.load();
  // A retry whose first attempt belonged to a session that has ended sends nothing.
  if (hasSessionEnded(session)) {
    return SESSION_ENDED;
  }
  if (tokens && hasExpired(tokens, now())) {
    const failure = await refreshThroughClient(client);
    // Nothing was sent: the caller sees why the refresh failed. A retry after a network failure
    // sends nothing either if the session has ended meanwhile.
    if (failure) {
      return { ok: false, failure };
    }
    tokens = await options.tokenStore.load();
    if (hasSessionEnded(session)) {
      return SESSION_ENDED;
    }
  }
  let reply = await send(url, file, tokens, options);
  if (reply.kind === 'response' && reply.status === 401 && tokens && !hasSessionEnded(session)) {
    const failure = await refreshThroughClient(client);
    const fresh = await options.tokenStore.load();
    if (hasSessionEnded(session)) {
      return toResult(reply);
    }
    if (failure?.kind === 'network') {
      return { ok: false, failure: { kind: 'network' } };
    }
    if (fresh && fresh.accessToken !== tokens.accessToken) {
      // The whole photo is sent again, so the bar starts again instead of staying at 100%.
      options.onProgress?.(0);
      reply = await send(url, file, fresh, options);
    }
  }
  return toResult(reply);
}

function hasExpired(tokens: SessionTokens, now: Date): boolean {
  return Date.parse(tokens.accessTokenExpiresAt) <= now.getTime();
}

/**
 * Any call through the client refreshes the session when its access token is rejected. Returns why
 * it failed, or `null` when the call succeeded.
 */
async function refreshThroughClient(client: ApiClient): Promise<ApiFailure | null> {
  const result = await callApi(() => client.GET('/users/me'));
  return result.ok ? null : result.failure;
}

function send(
  url: string,
  file: LocalFile,
  tokens: SessionTokens | null,
  { onProgress, createRequest }: UploadOptions,
): Promise<Reply> {
  return new Promise((resolve) => {
    const request = createRequest ? createRequest() : new XMLHttpRequest();
    let stallTimer: ReturnType<typeof setTimeout> | undefined;
    const settle = (reply: Reply) => {
      clearTimeout(stallTimer);
      resolve(reply);
    };
    const restartStallTimer = () => {
      clearTimeout(stallTimer);
      stallTimer = setTimeout(() => {
        settle({ kind: 'network' });
        request.abort();
      }, STALL_TIMEOUT_MS);
    };

    request.open('POST', url);
    request.setRequestHeader('Accept', 'application/json');
    if (tokens) {
      request.setRequestHeader('Authorization', `${tokens.tokenType} ${tokens.accessToken}`);
    }
    request.upload.onprogress = (event) => {
      restartStallTimer();
      if (event.lengthComputable && event.total > 0) {
        // React Native on Android can report more bytes sent than the total; a fraction stays <= 1.
        onProgress?.(Math.min(event.loaded / event.total, 1));
      }
    };
    request.onload = () =>
      settle({ kind: 'response', status: request.status, body: parseJson(request.responseText) });
    const failed = () => settle({ kind: 'network' });
    request.onerror = failed;
    request.ontimeout = failed;
    request.onabort = failed;

    const form = new FormData();
    // React Native reads a `{ uri, name, type }` part from the device; the DOM typings only know Blob.
    // No Content-Type header: XHR sets it with the multipart boundary.
    form.append('file', file as unknown as Blob);
    restartStallTimer();
    request.send(form);
  });
}

function toResult(reply: Reply): ApiResult<Attachment> {
  if (reply.kind === 'network') {
    return { ok: false, failure: { kind: 'network' } };
  }
  // 201 when stored, 200 when the same content was already attached.
  if (reply.status === 200 || reply.status === 201) {
    // The contract always carries the attachment; anything else is an implementation bug.
    if (!isAttachment(reply.body)) {
      throw new Error('The API did not return the attachment.');
    }
    return { ok: true, data: reply.body };
  }
  const code = isProblem(reply.body) ? reply.body.code : undefined;
  return { ok: false, failure: { kind: 'problem', status: reply.status, code } };
}

function isAttachment(value: unknown): value is Attachment {
  return typeof value === 'object' && value !== null && 'id' in value;
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

/**
 * The metadata of the photos of an incident. The files themselves come from `getAttachmentContent`,
 * and their small versions from `getAttachmentThumbnail`.
 */
export function listIncidentAttachments(
  client: ApiClient,
  incidentId: string,
): Promise<ApiResult<Attachment[]>> {
  return callApi(() =>
    client.GET('/incidents/{incidentId}/attachments', { params: { path: { incidentId } } }),
  );
}

/**
 * The file of a photo, downloaded with the session's access token. There is no public URL for it:
 * a client shows the `Blob` through an object URL of its own.
 */
export function getAttachmentContent(
  client: ApiClient,
  attachmentId: string,
): Promise<ApiResult<Blob>> {
  return callApi(() =>
    client.GET('/attachments/{attachmentId}/content', {
      params: { path: { attachmentId } },
      parseAs: 'blob',
    }),
  );
}

/**
 * The small version of a photo, a JPEG of at most 256 px, for the thumbnails of a list (#423).
 * Downloaded like `getAttachmentContent`; a photo without one answers the photo itself, so the
 * `Blob` is always an image.
 */
export function getAttachmentThumbnail(
  client: ApiClient,
  attachmentId: string,
): Promise<ApiResult<Blob>> {
  return callApi(() =>
    client.GET('/attachments/{attachmentId}/thumbnail', {
      params: { path: { attachmentId } },
      parseAs: 'blob',
    }),
  );
}
