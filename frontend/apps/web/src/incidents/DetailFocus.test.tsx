import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { components } from '@urbanpulse/api-client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { incidentPath } from '../routing/access';
import { fakeApi, json, onePage, renderApp, reportOf } from '../test-utils';

type Incident = components['schemas']['IncidentResponse'];
type Attachment = components['schemas']['AttachmentResponse'];

/**
 * The focus is never lost (frontend/DESIGN.md, rule 5): a retry button that goes away when it works
 * hands the focus to what appears, and a form that shows what is wrong stops showing it once fixed
 * (#383).
 */

const INCIDENT: Incident = {
  id: '3f1c2a9e-7b4d-4c1a-9e2f-5d6b7a8c9d0e',
  title: 'Street light off',
  description: 'It has been off for three days.',
  status: 'REPORTED',
  priority: null,
  category: null,
  location: {
    latitude: 36.7213,
    longitude: -4.4214,
    accuracy: 12.5,
    address: null,
    addressStatus: 'UNAVAILABLE' as const,
    addressSource: null,
    neighborhood: null,
    district: null,
    districtStatus: 'PENDING',
    districtSource: null,
  },
  reportedAt: '2026-11-02T09:58:31Z',
  updatedAt: '2026-11-02T09:58:31Z',
  closedAt: null,
  mergedIntoId: null,
  version: 2,
};

const LAMP: Attachment = {
  id: 'c4d5e6f7-a8b9-4c0d-9e1f-2a3b4c5d6e7f',
  fileName: 'street-light.jpg',
  contentType: 'image/jpeg',
  size: 1024,
  uploadedAt: '2026-11-02T10:00:00Z',
};
const POLE: Attachment = {
  ...LAMP,
  id: 'd5e6f7a8-b9c0-4d1e-8f2a-3b4c5d6e7f80',
  fileName: 'pole.jpg',
};

const EMPTY_PAGE = { content: [], page: { number: 0, size: 100, totalElements: 0, totalPages: 0 } };

function photo(): Response {
  return new Response(new Uint8Array([0xff, 0xd8, 0xff]), {
    status: 200,
    headers: { 'Content-Type': 'image/jpeg' },
  });
}

function detailApi(extra: Record<string, (request: Request) => Response | Promise<Response>> = {}) {
  return fakeApi({
    [`GET /incidents/${INCIDENT.id}`]: () => json(200, INCIDENT),
    [`GET /incidents/${INCIDENT.id}/status-changes`]: () => json(200, onePage([])),
    [`GET /incidents/${INCIDENT.id}/classification-changes`]: () => json(200, EMPTY_PAGE),
    [`GET /incidents/${INCIDENT.id}/comments`]: () => json(200, EMPTY_PAGE),
    [`GET /incidents/${INCIDENT.id}/attachments`]: () => json(200, []),
    [`GET /incidents/${INCIDENT.id}/reports`]: () => json(200, onePage([reportOf(INCIDENT)])),
    [`GET /incidents/${INCIDENT.id}/merge-suggestions`]: () => json(200, []),
    [`GET /incidents/${INCIDENT.id}/urban-context`]: () =>
      json(200, { status: 'UNAVAILABLE', capturedAt: null, weather: null }),
    'GET /categories': () => json(200, []),
    ...extra,
  });
}

const REFUSED = () => json(403, { status: 403, code: 'FORBIDDEN', title: 'Forbidden' });

function openViewer(): HTMLElement {
  return document.querySelector<HTMLElement>('dialog[open]')!;
}

describe('the focus after a retry that works (#383)', () => {
  beforeEach(() => {
    let urls = 0;
    vi.spyOn(URL, 'createObjectURL').mockImplementation(() => `blob:photo-${++urls}`);
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('goes to the weather section when its Try again works', async () => {
    let works = false;
    renderApp(incidentPath(INCIDENT.id), {
      role: 'MUNICIPAL_OPERATOR',
      fetch: detailApi({
        [`GET /incidents/${INCIDENT.id}/urban-context`]: () =>
          works
            ? json(200, { status: 'UNAVAILABLE', capturedAt: null, weather: null })
            : json(500, { status: 500, code: 'INTERNAL_ERROR' }),
      }),
    });
    const context = within(await screen.findByRole('region', { name: 'Context' }));
    const retry = await context.findByRole('button', { name: 'Try again' });

    works = true;
    retry.focus();
    await userEvent.click(retry);

    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Context' })),
    );
  });

  it('goes to the enlarge button of a photo when its Try again works', async () => {
    let works = false;
    renderApp(incidentPath(INCIDENT.id), {
      role: 'MUNICIPAL_OPERATOR',
      fetch: detailApi({
        [`GET /incidents/${INCIDENT.id}/attachments`]: () => json(200, [LAMP]),
        [`GET /attachments/${LAMP.id}/content`]: () => (works ? photo() : REFUSED()),
      }),
    });
    const retry = await screen.findByRole('button', { name: 'Try again' });

    works = true;
    retry.focus();
    await userEvent.click(retry);

    const enlarge = await screen.findByRole('button', { name: 'Enlarge photo 1 of 1' });
    await waitFor(() => expect(document.activeElement).toBe(enlarge));
  });

  it('goes to the title of the viewer when the Try again inside it works', async () => {
    let works = false;
    renderApp(incidentPath(INCIDENT.id), {
      role: 'MUNICIPAL_OPERATOR',
      fetch: detailApi({
        [`GET /incidents/${INCIDENT.id}/attachments`]: () => json(200, [LAMP, POLE]),
        [`GET /attachments/${LAMP.id}/content`]: () => photo(),
        [`GET /attachments/${POLE.id}/content`]: () => (works ? photo() : REFUSED()),
      }),
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Enlarge photo 1 of 2' }));
    const viewer = within(openViewer());
    await userEvent.click(viewer.getByRole('button', { name: 'Next' }));
    const retry = await viewer.findByRole('button', { name: 'Try again' });

    works = true;
    retry.focus();
    await userEvent.click(retry);

    const title = viewer.getByRole('heading', { name: 'Photo 2 of 2' });
    await waitFor(() => expect(document.activeElement).toBe(title));
    await viewer.findByRole('img', { name: 'Photo 2 of 2 from the report' });
  });

  it('keeps the focus in the viewer when an arrow leaves a failed photo', async () => {
    renderApp(incidentPath(INCIDENT.id), {
      role: 'MUNICIPAL_OPERATOR',
      fetch: detailApi({
        [`GET /incidents/${INCIDENT.id}/attachments`]: () => json(200, [LAMP, POLE]),
        [`GET /attachments/${LAMP.id}/content`]: () => photo(),
        [`GET /attachments/${POLE.id}/content`]: () => REFUSED(),
      }),
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Enlarge photo 1 of 2' }));
    const viewer = within(openViewer());
    await userEvent.click(viewer.getByRole('button', { name: 'Next' }));
    const retry = await viewer.findByRole('button', { name: 'Try again' });
    retry.focus();

    await userEvent.keyboard('{ArrowLeft}');

    const title = viewer.getByRole('heading', { name: 'Photo 1 of 2' });
    expect(document.activeElement).toBe(title);
    // The arrows still work from there.
    await userEvent.keyboard('{ArrowRight}');
    expect(viewer.getByRole('heading', { name: 'Photo 2 of 2' })).toBeTruthy();
  });

  it('starts on Close when the viewer opens, not on the unavailable Previous', async () => {
    renderApp(incidentPath(INCIDENT.id), {
      role: 'MUNICIPAL_OPERATOR',
      fetch: detailApi({
        [`GET /incidents/${INCIDENT.id}/attachments`]: () => json(200, [LAMP, POLE]),
        [`GET /attachments/${LAMP.id}/content`]: () => photo(),
        [`GET /attachments/${POLE.id}/content`]: () => photo(),
      }),
    });

    await userEvent.click(await screen.findByRole('button', { name: 'Enlarge photo 1 of 2' }));

    const viewer = within(openViewer());
    expect(document.activeElement).toBe(viewer.getByRole('button', { name: 'Close' }));
  });
});

describe('the form of an action stops saying what was wrong once it is fixed (#383)', () => {
  const REASON = 'This streetlight belongs to a private estate.';
  const TOO_LONG = 'The reason can have at most 2000 characters.';

  function rejectApi(answer?: () => Response) {
    return detailApi({
      [`POST /incidents/${INCIDENT.id}/rejection`]: () =>
        answer ? answer() : json(200, { ...INCIDENT, status: 'REJECTED', version: 3 }),
    });
  }

  async function rejectForm() {
    const actions = within(await screen.findByRole('region', { name: 'Actions' }));
    return within(actions.getByRole('form', { name: 'Reject' }));
  }

  it('drops the message of a missing reason when the user types', async () => {
    renderApp(incidentPath(INCIDENT.id), { role: 'MUNICIPAL_OPERATOR', fetch: rejectApi() });
    const reject = await rejectForm();

    await userEvent.click(reject.getByRole('button', { name: 'Reject the incident' }));
    const field = reject.getByLabelText(/^Reason for the citizen/);
    expect(await reject.findByText('Write why it is rejected.')).toBeTruthy();
    expect(field.getAttribute('aria-invalid')).toBe('true');

    await userEvent.type(field, 'a');

    expect(reject.queryByText('Write why it is rejected.')).toBeNull();
    expect(field.getAttribute('aria-invalid')).toBeNull();
  });

  it('drops the message of a reason that was too long when it is cut', async () => {
    renderApp(incidentPath(INCIDENT.id), { role: 'MUNICIPAL_OPERATOR', fetch: rejectApi() });
    const reject = await rejectForm();
    const field = reject.getByLabelText(/^Reason for the citizen/);

    await userEvent.click(field);
    await userEvent.paste('a'.repeat(2050));
    await userEvent.click(reject.getByRole('button', { name: 'Reject the incident' }));
    expect(await reject.findByText(TOO_LONG)).toBeTruthy();

    await userEvent.type(field, '{Backspace>100/}');

    expect(reject.getByText('1950 / 2000')).toBeTruthy();
    expect(reject.queryByText(TOO_LONG)).toBeNull();
    expect(field.getAttribute('aria-invalid')).toBeNull();
  });

  it('keeps the notice of an earlier answer when the question is cancelled', async () => {
    renderApp(incidentPath(INCIDENT.id), {
      role: 'MUNICIPAL_OPERATOR',
      fetch: rejectApi(() =>
        json(409, { status: 409, code: 'CONCURRENT_MODIFICATION', title: 'Conflict' }),
      ),
    });
    const reject = await rejectForm();
    await userEvent.type(reject.getByLabelText(/^Reason for the citizen/), REASON);

    await userEvent.click(reject.getByRole('button', { name: 'Reject the incident' }));
    await userEvent.click(
      within(await screen.findByRole('dialog', { name: 'Reject this incident?' })).getByRole(
        'button',
        { name: 'Reject the incident' },
      ),
    );
    const notice = /The incident changed since you opened it/;
    expect(await reject.findByText(notice)).toBeTruthy();

    await userEvent.click(reject.getByRole('button', { name: 'Reject the incident' }));
    await userEvent.click(
      within(await screen.findByRole('dialog', { name: 'Reject this incident?' })).getByRole(
        'button',
        { name: 'Cancel' },
      ),
    );

    expect(reject.getByText(notice)).toBeTruthy();
    expect(reject.getByRole('button', { name: 'Reload the incident' })).toBeTruthy();
  });
});
