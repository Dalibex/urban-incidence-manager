import type { ApiFailure } from '@urbanpulse/api-client';

const NETWORK = 'UrbanPulse cannot be reached. Check your connection and try again.';
const TOO_MANY = 'Too many attempts. Wait a few minutes and try again.';

export const UNEXPECTED_ERROR = 'Something went wrong. Try again in a moment.';

/** Messages chosen from the problem `code` and status, never from its text. */
export function signInMessage(failure: ApiFailure): string {
  if (failure.kind === 'network') {
    return NETWORK;
  }
  switch (failure.code) {
    case 'INVALID_CREDENTIALS':
      return 'The email or the password is not correct.';
    case 'ACCOUNT_DISABLED':
      return 'This account is disabled. Contact the city council.';
    case 'PASSWORD_CHANGE_REQUIRED':
      // Only a staff account created by an administrator gets it, and its screens are on the web.
      return 'This account must change its password first. Sign in on the UrbanPulse website to change it.';
  }
  if (failure.status === 202) {
    // The API asks a staff account for the second factor, which has no screen on the phone.
    return 'Staff accounts sign in on the UrbanPulse website. The mobile app is for citizens.';
  }
  return failure.status === 429 ? TOO_MANY : 'Sign-in failed. Try again in a moment.';
}

export function signUpMessage(failure: ApiFailure): string {
  if (failure.kind === 'network') {
    return NETWORK;
  }
  if (failure.code === 'EMAIL_ALREADY_EXISTS') {
    return 'An account with this email already exists. Sign in instead.';
  }
  switch (failure.status) {
    case 400:
    case 422:
      return 'Check your name, a valid email and a password of at least 8 characters.';
    case 429:
      return TOO_MANY;
    default:
      return 'The account could not be created. Try again in a moment.';
  }
}

/** The category is optional, so the message says the report can still be sent. */
export function categoriesMessage(failure: ApiFailure): string {
  if (failure.kind === 'network') {
    return 'UrbanPulse cannot be reached, so the categories are not loaded. You can report without one or try again.';
  }
  return 'The categories could not be loaded. You can report without one or try again.';
}

export const ADDRESS_SEARCH_FAILED =
  'The address could not be searched. Move the map to put the pin on the incident.';

/**
 * Why the address search found nothing to show. The pin never depends on it (RF26), so every
 * message but the network one says how to place it by hand.
 */
export function placeSearchMessage(failure: ApiFailure): string {
  if (failure.kind === 'network') {
    return NETWORK;
  }
  if (failure.status === 429) {
    // The citizen's own limit, which lasts up to a minute, or Nominatim busy with other searches.
    return 'The address search is busy. Wait a minute and search again, or move the map to the incident.';
  }
  if (failure.code === 'GEOCODING_UNAVAILABLE') {
    return 'The address search is not available now. Move the map to put the pin on the incident.';
  }
  return ADDRESS_SEARCH_FAILED;
}

/**
 * Only for failures without per-field errors: a `422` is shown next to the invalid fields. The form
 * keeps what was written after every failure, so the messages that can be retried say so.
 */
export function reportIncidentMessage(failure: ApiFailure): string {
  if (failure.kind === 'network') {
    return 'UrbanPulse cannot be reached, so the report was not sent. What you wrote is kept: send it again when you have a connection.';
  }
  switch (failure.status) {
    case 401:
      return 'Your session has ended, so the report was not sent. Sign in again to report the incident.';
    case 403:
      return 'This account cannot report incidents. Sign in with a citizen account to report one.';
    case 429:
      return 'Too many attempts, so the report was not sent. What you wrote is kept: wait a few minutes and send it again.';
    default:
      return 'The incident could not be reported. What you wrote is kept: try again in a moment.';
  }
}

export const PHOTO_LIMIT_REACHED = 'This report already has the most photos it can have.';
export const PHOTOS_NOT_ALLOWED = 'This report was reviewed, so photos can no longer be added.';

/**
 * Why a photo was not uploaded. The report is saved before any upload, so a failure that may pass
 * on its own says so: the citizen can try again or leave the report without the photo.
 */
export function uploadPhotoMessage(failure: ApiFailure): string {
  if (failure.kind === 'network' || failure.status >= 500) {
    return 'The photo could not be uploaded. Your report is saved without it; try again when you have a better connection.';
  }
  if (failure.code === 'ATTACHMENT_NOT_ALLOWED') {
    return PHOTOS_NOT_ALLOWED;
  }
  switch (failure.status) {
    case 403:
      return 'This account cannot add photos.';
    case 404:
      return 'This report was not found. It may have been removed, or it is not one of yours.';
    case 413:
      return 'The photo is too large. Choose another one.';
    case 422:
      // The app only sends a resized JPEG with a generated name (`photo-picker.ts`), so the type and
      // name checks of a `422` cannot fail: it is the photo limit, which the API does not publish.
      return PHOTO_LIMIT_REACHED;
    case 429:
      return TOO_MANY;
    default:
      return 'The photo could not be uploaded. Your report is saved without it.';
  }
}

/** The saved session could not be checked at start-up; the session is kept. */
export function sessionCheckMessage(failure: ApiFailure): string {
  if (failure.kind === 'network') {
    return NETWORK;
  }
  return 'Your session could not be checked. Try again in a moment.';
}
