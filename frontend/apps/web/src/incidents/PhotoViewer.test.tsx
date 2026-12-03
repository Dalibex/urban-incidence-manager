import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { components } from '@urbanpulse/api-client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { incidentPath } from '../routing/access';
import { fakeApi, json, onePage, renderApp } from '../test-utils';

type Attachment = components['schemas']['AttachmentResponse'];

/** The enlarged view of the photos of the staff detail (#383). */

const INCIDENT: components['schemas']['IncidentResponse'] = {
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
};

function attachment(id: string, fileName: string): Attachment {
  return {
    id,
    fileName,
    contentType: 'image/jpeg',
    size: 1024,
    uploadedAt: '2026-11-02T10:00:00Z',
  };
}

const LAMP = attachment('c4d5e6f7-a8b9-4c0d-9e1f-2a3b4c5d6e7f', 'street-light.jpg');
const POLE = attachment('d5e6f7a8-b9c0-4d1e-8f2a-3b4c5d6e7f80', 'pole.jpg');
const CROSSING = attachment('e6f7a8b9-c0d1-4e2f-9a3b-4c5d6e7f8091', 'crossing.jpg');
// A name that cannot break at a space, as a phone gives it.
const LONG_NAME = `IMG_${'0123456789'.repeat(12)}.jpg`;
const LONG = attachment('f7a8b9c0-d1e2-4f3a-8b4c-5d6e7f8091a2', LONG_NAME);

function photo(): Response {
  return new Response(new Uint8Array([0xff, 0xd8, 0xff]), {
    status: 200,
    headers: { 'Content-Type': 'image/jpeg' },
  });
}

function detailApi(list: Attachment[], content: (id: string) => Response = photo) {
  const downloads = Object.fromEntries(
    list.map((item) => [`GET /attachments/${item.id}/content`, () => content(item.id)]),
  );
  return fakeApi({
    [`GET /incidents/${INCIDENT.id}`]: () => json(200, INCIDENT),
    [`GET /incidents/${INCIDENT.id}/status-changes`]: () => json(200, onePage([])),
    [`GET /incidents/${INCIDENT.id}/classification-changes`]: () =>
      json(200, { content: [], page: { number: 0, size: 100, totalElements: 0, totalPages: 0 } }),
    [`GET /incidents/${INCIDENT.id}/comments`]: () =>
      json(200, { content: [], page: { number: 0, size: 100, totalElements: 0, totalPages: 0 } }),
    [`GET /incidents/${INCIDENT.id}/attachments`]: () => json(200, list),
    [`GET /incidents/${INCIDENT.id}/urban-context`]: () =>
      json(200, { status: 'UNAVAILABLE', capturedAt: null, weather: null }),
    ...downloads,
  });
}

function viewer(): HTMLElement | null {
  return document.querySelector<HTMLElement>('dialog[open]');
}

async function open(list: Attachment[], position = 1) {
  renderApp(incidentPath(INCIDENT.id), { role: 'MUNICIPAL_OPERATOR', fetch: detailApi(list) });
  await userEvent.click(
    await screen.findByRole('button', { name: `Enlarge photo ${position} of ${list.length}` }),
  );
  return within(viewer()!);
}

describe('enlarged photos of the staff detail (#383)', () => {
  beforeEach(() => {
    let urls = 0;
    vi.spyOn(URL, 'createObjectURL').mockImplementation(() => `blob:photo-${++urls}`);
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('stays closed until a photo is enlarged', async () => {
    renderApp(incidentPath(INCIDENT.id), {
      role: 'MUNICIPAL_OPERATOR',
      fetch: detailApi([LAMP, POLE]),
    });

    await screen.findByRole('button', { name: 'Enlarge photo 1 of 2' });

    expect(viewer()).toBeNull();
  });

  it('opens on the photo that was pressed, with its position and file name', async () => {
    const photos = await open([LAMP, POLE, CROSSING], 2);

    expect(photos.getByRole('heading', { name: 'Photo 2 of 3' })).toBeTruthy();
    expect(photos.getByText('pole.jpg')).toBeTruthy();
    expect(await photos.findByRole('img', { name: 'Photo 2 of 3 from the report' })).toBeTruthy();
    expect(screen.getByRole('dialog', { name: 'Photos of the report' })).toBeTruthy();
  });

  it('says the position and the name in a polite live region, to be read again on each photo', async () => {
    const photos = await open([LAMP, POLE]);

    const region = photos.getByRole('heading', { name: 'Photo 1 of 2' }).closest('[aria-live]');
    expect(region?.getAttribute('aria-live')).toBe('polite');
    expect(region?.textContent).toContain('street-light.jpg');
  });

  it('goes to the next and the previous photo with the buttons', async () => {
    const photos = await open([LAMP, POLE, CROSSING]);

    await userEvent.click(photos.getByRole('button', { name: 'Next' }));
    expect(photos.getByRole('heading', { name: 'Photo 2 of 3' })).toBeTruthy();
    expect(photos.getByText('pole.jpg')).toBeTruthy();

    await userEvent.click(photos.getByRole('button', { name: 'Previous' }));
    expect(photos.getByRole('heading', { name: 'Photo 1 of 3' })).toBeTruthy();
    expect(photos.getByText('street-light.jpg')).toBeTruthy();
  });

  it('goes to the next and the previous photo with the arrow keys', async () => {
    const photos = await open([LAMP, POLE, CROSSING]);

    await userEvent.keyboard('{ArrowRight}');
    expect(photos.getByRole('heading', { name: 'Photo 2 of 3' })).toBeTruthy();
    await userEvent.keyboard('{ArrowRight}');
    expect(photos.getByRole('heading', { name: 'Photo 3 of 3' })).toBeTruthy();
    await userEvent.keyboard('{ArrowLeft}');
    expect(photos.getByRole('heading', { name: 'Photo 2 of 3' })).toBeTruthy();
  });

  it('disables Previous on the first photo, and ignores ArrowLeft there', async () => {
    const photos = await open([LAMP, POLE]);

    expect(photos.getByRole('button', { name: 'Previous' }).getAttribute('aria-disabled')).toBe(
      'true',
    );
    expect(photos.getByRole('button', { name: 'Next' }).getAttribute('aria-disabled')).toBeNull();
    await userEvent.keyboard('{ArrowLeft}');
    expect(photos.getByRole('heading', { name: 'Photo 1 of 2' })).toBeTruthy();
    await userEvent.click(photos.getByRole('button', { name: 'Previous' }));
    expect(photos.getByRole('heading', { name: 'Photo 1 of 2' })).toBeTruthy();
  });

  it('disables Next on the last photo, and ignores ArrowRight and Next there', async () => {
    const photos = await open([LAMP, POLE], 2);

    expect(photos.getByRole('button', { name: 'Next' }).getAttribute('aria-disabled')).toBe('true');
    expect(
      photos.getByRole('button', { name: 'Previous' }).getAttribute('aria-disabled'),
    ).toBeNull();
    await userEvent.keyboard('{ArrowRight}');
    expect(photos.getByRole('heading', { name: 'Photo 2 of 2' })).toBeTruthy();
    await userEvent.click(photos.getByRole('button', { name: 'Next' }));
    expect(photos.getByRole('heading', { name: 'Photo 2 of 2' })).toBeTruthy();
  });

  it('offers no way to move when the report has one photo', async () => {
    const photos = await open([LAMP]);

    expect(photos.getByRole('heading', { name: 'Photo 1 of 1' })).toBeTruthy();
    expect(photos.queryByRole('button', { name: 'Previous' })).toBeNull();
    expect(photos.queryByRole('button', { name: 'Next' })).toBeNull();
    await userEvent.keyboard('{ArrowRight}{ArrowLeft}');
    expect(photos.getByRole('heading', { name: 'Photo 1 of 1' })).toBeTruthy();
  });

  it('closes with Escape, as the browser asks it with a cancel event', async () => {
    await open([LAMP, POLE]);

    const notPrevented = fireEvent(
      viewer()!,
      new Event('cancel', { bubbles: false, cancelable: true }),
    );

    // The parent closes it, so the browser must not.
    expect(notPrevented).toBe(false);
    await waitFor(() => expect(viewer()).toBeNull());
  });

  it('closes with the Close button, and opens again on another photo', async () => {
    const photos = await open([LAMP, POLE]);

    await userEvent.click(photos.getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(viewer()).toBeNull());
    await userEvent.click(screen.getByRole('button', { name: 'Enlarge photo 2 of 2' }));

    expect(within(viewer()!).getByRole('heading', { name: 'Photo 2 of 2' })).toBeTruthy();
  });

  it('closes on a click on its backdrop but not on the photo', async () => {
    const photos = await open([LAMP, POLE]);

    await userEvent.click(await photos.findByRole('img', { name: 'Photo 1 of 2 from the report' }));
    expect(viewer()).not.toBeNull();

    await userEvent.click(viewer()!);
    await waitFor(() => expect(viewer()).toBeNull());
  });

  it('stays open on the second press of a double click on a thumbnail', async () => {
    await open([LAMP, POLE]);

    // In a browser the second press lands on the backdrop of the viewer the first one opened.
    fireEvent.mouseDown(viewer()!, { detail: 2 });
    fireEvent.click(viewer()!, { detail: 2 });

    expect(viewer()).not.toBeNull();
  });

  it('gives the thumbnails and the enlarged photo the same text', async () => {
    renderApp(incidentPath(INCIDENT.id), {
      role: 'MUNICIPAL_OPERATOR',
      fetch: detailApi([LAMP, POLE]),
    });
    await waitFor(() =>
      expect(
        screen
          .getAllByRole('img', { name: /^Photo \d of 2 from the report$/ })
          .map((image) => image.getAttribute('alt')),
      ).toEqual(['Photo 1 of 2 from the report', 'Photo 2 of 2 from the report']),
    );

    await userEvent.click(screen.getByRole('button', { name: 'Enlarge photo 2 of 2' }));

    expect(
      await within(viewer()!).findByRole('img', { name: 'Photo 2 of 2 from the report' }),
    ).toBeTruthy();
  });

  it('shows a very long file name without losing it', async () => {
    const photos = await open([LONG]);

    expect(photos.getByText(LONG_NAME)).toBeTruthy();
  });

  it('shows the failure of the enlarged photo with a retry, while the others stay', async () => {
    let fails = true;
    renderApp(incidentPath(INCIDENT.id), {
      role: 'MUNICIPAL_OPERATOR',
      fetch: detailApi([LAMP, POLE], (id) =>
        id === POLE.id && fails ? json(500, { status: 500 }) : photo(),
      ),
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Enlarge photo 1 of 2' }));
    const photos = within(viewer()!);

    await userEvent.click(photos.getByRole('button', { name: 'Next' }));

    expect((await photos.findByRole('alert')).textContent).toContain(
      'This photo could not be loaded.',
    );
    expect(photos.getByRole('button', { name: 'Previous' })).toBeTruthy();

    fails = false;
    await userEvent.click(photos.getByRole('button', { name: 'Try again' }));
    expect(await photos.findByRole('img', { name: 'Photo 2 of 2 from the report' })).toBeTruthy();
  });
});
