import type { ApiFailure } from '@urbanpulse/api-client';

import {
  categoriesMessage,
  PHOTO_LIMIT_REACHED,
  PHOTOS_NOT_ALLOWED,
  reportIncidentMessage,
  uploadPhotoMessage,
} from './messages';

const network: ApiFailure = { kind: 'network' };

function problem(status: number, code?: string): ApiFailure {
  return { kind: 'problem', status, code };
}

describe('reportIncidentMessage', () => {
  it('says the report was not sent and what was written is kept, on a network failure', () => {
    expect(reportIncidentMessage(network)).toBe(
      'UrbanPulse cannot be reached, so the report was not sent. What you wrote is kept: send it again when you have a connection.',
    );
  });

  it('asks to sign in again on a 401', () => {
    expect(reportIncidentMessage(problem(401))).toMatch(/Sign in again/);
  });

  it('says the account cannot report on a 403', () => {
    expect(reportIncidentMessage(problem(403))).toMatch(/cannot report incidents/);
  });

  it('asks to wait on a 429, keeping what was written', () => {
    const message = reportIncidentMessage(problem(429));
    expect(message).toMatch(/Too many attempts/);
    expect(message).toMatch(/wait a few minutes/);
  });

  it('says it can be tried again on a 500, keeping what was written', () => {
    const message = reportIncidentMessage(problem(500));
    expect(message).toMatch(/could not be reported/);
    expect(message).toMatch(/What you wrote is kept/);
  });
});

describe('uploadPhotoMessage', () => {
  it('says the report is saved and to try again, on a network failure', () => {
    const message = uploadPhotoMessage(network);
    expect(message).toMatch(/Your report is saved without it/);
    expect(message).toMatch(/try again/);
  });

  it('gives a 500 the same message as a network failure', () => {
    expect(uploadPhotoMessage(problem(500))).toBe(uploadPhotoMessage(network));
  });

  it('says the account cannot add photos on a 403', () => {
    expect(uploadPhotoMessage(problem(403))).toBe('This account cannot add photos.');
  });

  it('says the report was not found on a 404', () => {
    expect(uploadPhotoMessage(problem(404))).toMatch(/report was not found/);
  });

  it('says the photo is too large on a 413', () => {
    expect(uploadPhotoMessage(problem(413))).toBe('The photo is too large. Choose another one.');
  });

  it('means the photo limit on a 422', () => {
    expect(uploadPhotoMessage(problem(422))).toBe(PHOTO_LIMIT_REACHED);
  });

  it('says photos can no longer be added on a 409 ATTACHMENT_NOT_ALLOWED', () => {
    expect(uploadPhotoMessage(problem(409, 'ATTACHMENT_NOT_ALLOWED'))).toBe(PHOTOS_NOT_ALLOWED);
  });

  it('asks to wait on a 429', () => {
    expect(uploadPhotoMessage(problem(429))).toMatch(/Too many attempts/);
  });

  it('falls back to a message that keeps the report saved for any other status', () => {
    expect(uploadPhotoMessage(problem(400))).toBe(
      'The photo could not be uploaded. Your report is saved without it.',
    );
  });
});

describe('categoriesMessage', () => {
  it('says the server cannot be reached, and that the report can go without one, on a network failure', () => {
    const message = categoriesMessage(network);
    expect(message).toMatch(/cannot be reached/);
    expect(message).toMatch(/report without one/);
  });

  it('says the categories could not be loaded for any other failure', () => {
    const message = categoriesMessage(problem(500));
    expect(message).toMatch(/could not be loaded/);
    expect(message).toMatch(/report without one/);
    expect(message).not.toMatch(/cannot be reached/);
  });
});
