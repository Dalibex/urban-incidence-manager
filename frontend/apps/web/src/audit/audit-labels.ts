import type { components } from '@urbanpulse/api-client';
import { STATUS_LABELS } from '@urbanpulse/ui';

import { PRIORITY_LABELS } from '../incidents/labels';
import { ROLE_LABELS } from '../layout/role-labels';

export type AuditAction = components['schemas']['AuditAction'];
type AuditValue = components['schemas']['AuditValue'];

/** What each action did, in the words of the screen. A `Record`, so a new action needs a label. */
export const ACTION_LABELS: Record<AuditAction, string> = {
  CREATE_USER: 'Account created',
  UPDATE_USER: 'Account updated',
  CHANGE_ROLE: 'Role changed',
  DISABLE_USER: 'Account deactivated',
  ENABLE_USER: 'Account reactivated',
  CHANGE_PASSWORD: 'Password changed',
  CLASSIFY_INCIDENT: 'Incident classified',
  CHANGE_INCIDENT_STATUS: 'Incident status changed',
  ASSIGN_INCIDENT: 'Incident assigned',
  REQUEST_INCIDENT_INFORMATION: 'Information requested',
  COMMENT_INCIDENT: 'Comment added',
  MERGE_INCIDENT: 'Incidents merged',
  ENROLL_MFA: 'Second factor set up',
  RESET_MFA: 'Second factor reset',
  LOCK_MFA: 'Second factor locked',
};

/** Every action, in the order the filter shows them. */
export const AUDIT_ACTIONS = Object.keys(ACTION_LABELS) as readonly AuditAction[];

export function isAuditAction(value: string): value is AuditAction {
  return (AUDIT_ACTIONS as readonly string[]).includes(value);
}

/** A recorded value as text: a field that had no value says so instead of showing nothing. */
export function formatAuditValue(value: AuditValue): string {
  if (value === null) {
    return 'none';
  }
  if (typeof value === 'boolean') {
    return value ? 'yes' : 'no';
  }
  return String(value);
}

/** One changed field: its value before (absent when the change created it) and after. */
export interface FieldChange {
  field: string;
  before?: AuditValue;
  after?: AuditValue;
}

/** The id fields of an assignment, each with the field that holds the current name of its record. */
const NAME_OF_ID_FIELD: Record<string, string> = {
  departmentId: 'departmentName',
  technicianId: 'technicianName',
};

/** What an id field of an assignment shows when its name is absent: the record is gone. */
const NO_LONGER_EXISTS = 'No longer exists';

/**
 * The fields of an entry's details, each once: the ones it replaced first, in their order, then
 * the ones only the change set. An id whose name is in the details is not listed: the name says it.
 * One whose name is absent is listed, and shows as {@link NO_LONGER_EXISTS}.
 */
export function fieldChanges(details: components['schemas']['AuditDetails']): FieldChange[] {
  const fields = [
    ...new Set([...Object.keys(details.before), ...Object.keys(details.after)]),
  ].filter((field) => {
    const name = NAME_OF_ID_FIELD[field];
    return name === undefined || !(name in details.before || name in details.after);
  });
  return fields.map((field) => ({
    field,
    ...(field in details.before && { before: details.before[field] }),
    ...(field in details.after && { after: details.after[field] }),
  }));
}

/**
 * The fields the backend records, by the name the screens give them. A field missing here shows
 * by its key, so a new one is still readable before it gets a name.
 */
const FIELD_LABELS: Record<string, string> = {
  role: 'Role',
  enabled: 'Status',
  passwordChangeRequired: 'Password change required',
  name: 'Name',
  origin: 'Origin',
  consecutiveWrongCodes: 'Consecutive wrong codes',
  reason: 'Reason',
  categoryId: 'Category',
  priority: 'Priority',
  priorityReason: 'Priority reason',
  status: 'Incident status',
  reasonGiven: 'Reason given',
  departmentId: 'Department',
  departmentName: 'Department',
  technicianId: 'Technician',
  technicianName: 'Technician',
  teamGiven: 'Team given',
  internal: 'Internal note',
};

/** The field that records the category of an incident, by its id. */
export const CATEGORY_FIELD = 'categoryId';

/** How the first administrator was created: the only origin the backend records. */
const ORIGIN_LABELS: Record<string, string> = {
  BOOTSTRAP: 'First administrator set-up',
};

/** The name of a recorded field, or its key when the screen does not know it. */
export function fieldLabel(field: string): string {
  return FIELD_LABELS[field] ?? field;
}

/** A category the screen can name. */
export interface NamedCategory {
  id: string;
  name: string;
}

function labelOf(labels: Record<string, string>, value: string): string {
  return Object.hasOwn(labels, value) ? labels[value]! : value;
}

/**
 * A recorded value as the screens name it: a role, a priority or a status by its label, a category
 * by its name. `categories` are the ones the screen could load: without them a category is only
 * "a category", and one that is not among them is no longer available. A field the screen does not
 * know shows as {@link formatAuditValue} writes it. An assignment id reaches here only when its
 * name is absent, so the record no longer exists.
 */
export function formatFieldValue(
  field: string,
  value: AuditValue,
  categories?: readonly NamedCategory[],
): string {
  if (value === null) {
    return formatAuditValue(value);
  }
  if (field === 'enabled' && typeof value === 'boolean') {
    return value ? 'Active' : 'Deactivated';
  }
  if (typeof value !== 'string') {
    return formatAuditValue(value);
  }
  switch (field) {
    case 'role':
      return labelOf(ROLE_LABELS, value);
    case 'priority':
      return labelOf(PRIORITY_LABELS, value);
    case 'status':
      return labelOf(STATUS_LABELS, value);
    case 'origin':
      return labelOf(ORIGIN_LABELS, value);
    case 'departmentId':
    case 'technicianId':
      return NO_LONGER_EXISTS;
    case CATEGORY_FIELD:
      if (categories === undefined) {
        return 'a category';
      }
      return (
        categories.find((category) => category.id === value)?.name ??
        'a category no longer available'
      );
    default:
      return value;
  }
}
