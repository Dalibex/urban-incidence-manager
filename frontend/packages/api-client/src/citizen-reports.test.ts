import { describe, expect, it } from 'vitest';

import {
  createApiClient,
  createReport,
  getReport,
  listReportAttachments,
  listReports,
  listReportStatusChanges,
  type SessionTokens,
  type TokenStore,
} from './index';
import type { components } from './schema';

const BASE_URL = 'https://api.test/api/v1';
const REPORT_ID = '0193a3c4-5d6e-7f80-9a1b-2c3d4e5f6a7b';

const TOKENS: SessionTokens = {
  tokenType: 'Bearer',
  accessToken: 'access-1',
  accessTokenExpiresAt: '2999-01-01T00:00:00Z',
  refreshToken: 'refresh-1',
  refreshTokenExpiresAt: '2999-01-14T00:00:00Z',
};

const REPORT: components['schemas']['ReportResponse'] = {
  id: REPORT_ID,
  title: 'Street light off',
  description: 'It has been off for three days.',
  category: null,
  location: { latitude: 36.7213, longitude: -4.4214, accuracy: 12.5 },
  reportedAt: '2026-11-02T09:58:31Z',
  thumbnailAttachmentId: null,
  place: {
    address: null,
    addressStatus: 'PENDING',
    addressSource: null,
    neighborhood: null,
    district: null,
    districtStatus: 'PENDING',
    districtSource: null,
  },
  incident: {
    status: 'ASSIGNED',
    category: { id: '16fff6f7-e8ab-4841-ae3e-9dff80314c01', name: 'Street lighting' },
    reportedAt: '2026-11-01T08:00:00Z',
    updatedAt: '2026-11-03T08:00:00Z',
    closedAt: null,
  },
};

function memoryStore(): TokenStore {
  let tokens: SessionTokens | null = TOKENS;
  return {
    load: async () => tokens,
    save: async (next) => {
      tokens = next;
    },
    clear: async () => {
      tokens = null;
    },
  };
}

/** A client whose fetch answers `body` with `status` and records each request. */
function setUp(status: number, body: unknown) {
  const sent: Request[] = [];
  const fetch = async (input: Request) => {
    sent.push(input.clone());
    return new Response(JSON.stringify(body), {
      status,
      headers: { 'Content-Type': 'application/json' },
    });
  };
  return { client: createApiClient(BASE_URL, { tokenStore: memoryStore(), fetch }), sent };
}

describe('citizen reports (ADR-0029)', () => {
  it('lists the citizen reports with the page asked for', async () => {
    const page = {
      content: [REPORT],
      page: { number: 1, size: 100, totalElements: 101, totalPages: 2 },
    };
    const { client, sent } = setUp(200, page);

    const result = await listReports(client, { page: 1, size: 100 });

    expect(result).toEqual({ ok: true, data: page });
    expect(sent[0]?.url).toBe(`${BASE_URL}/reports?page=1&size=100`);
    expect(sent[0]?.headers.get('Authorization')).toBe('Bearer access-1');
  });

  it('sends the statuses of the incidents as one status parameter each', async () => {
    const { client, sent } = setUp(200, { content: [], page: {} });

    await listReports(client, { page: 0, size: 20, status: ['RESOLVED', 'CLOSED'] });

    expect(sent[0]?.url).toBe(`${BASE_URL}/reports?page=0&size=20&status=RESOLVED&status=CLOSED`);
  });

  it('reads one report, its timeline and its photos by the id of the report', async () => {
    const { client, sent } = setUp(200, REPORT);

    expect(await getReport(client, REPORT_ID)).toEqual({ ok: true, data: REPORT });
    await listReportStatusChanges(client, REPORT_ID, { page: 0, size: 100 });
    await listReportAttachments(client, REPORT_ID);

    expect(sent.map((request) => request.url)).toEqual([
      `${BASE_URL}/reports/${REPORT_ID}`,
      `${BASE_URL}/reports/${REPORT_ID}/status-changes?page=0&size=100`,
      `${BASE_URL}/reports/${REPORT_ID}/attachments`,
    ]);
  });

  it('answers a 404 of another citizen report as a problem', async () => {
    const { client } = setUp(404, { status: 404, code: 'NOT_FOUND' });

    const result = await getReport(client, REPORT_ID);

    expect(result.ok).toBe(false);
    expect(!result.ok && result.failure).toMatchObject({ kind: 'problem', status: 404 });
  });

  it('sends a report with its idempotency key and returns the report', async () => {
    const { client, sent } = setUp(201, REPORT);
    const body = {
      title: 'Street light off',
      description: 'It has been off for three days.',
      location: { latitude: 36.7213, longitude: -4.4214, accuracy: 12.5 },
    };

    const result = await createReport(client, body, 'b3c1f0d2-6a1e-4f5b-9c8d-7e6f5a4b3c2d');

    expect(result).toEqual({ ok: true, data: REPORT });
    expect(sent[0]?.method).toBe('POST');
    expect(sent[0]?.url).toBe(`${BASE_URL}/reports`);
    expect(sent[0]?.headers.get('Idempotency-Key')).toBe('b3c1f0d2-6a1e-4f5b-9c8d-7e6f5a4b3c2d');
    expect(await sent[0]?.json()).toEqual(body);
  });
});
