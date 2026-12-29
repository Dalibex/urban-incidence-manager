import type { IncidentStatus, Role } from '@urbanpulse/domain';

import { historyEventLabel } from './incident-labels';

/**
 * Who appears as the author of a change a citizen sees. The API never sends a citizen the actor of
 * a status change (ADR-0020), so the city council stands for whoever made it.
 */
export const CITY_COUNCIL = 'City council';

/** A status change as the API returns it, staff and citizen alike: staff also get the actor. */
export interface TimelineStatusChange {
  id: string;
  instant: string;
  previousStatus: IncidentStatus | null;
  newStatus: IncidentStatus;
  reason: string | null;
  actor?: { name: string; role: Role } | null;
  visibleToCitizen?: boolean;
}

/** The category and priority of an incident before or after a classification change. */
export interface TimelineClassificationValues {
  category?: { name: string } | null;
  priority?: string | null;
  priorityReason?: string | null;
}

/** A classification change, which only staff read (`listIncidentClassificationChanges`, #47). */
export interface TimelineClassificationChange {
  id: string;
  instant: string;
  actor: { name: string };
  before: TimelineClassificationValues;
  after: TimelineClassificationValues;
}

/** An internal comment, which only staff read (`listIncidentComments`, #50). */
export interface TimelineComment {
  id: string;
  createdAt: string;
  author: { name: string; role: Role };
  text: string;
}

/** One value of a classification change, with what it was and what it became. */
export interface ClassificationValueChange {
  field: 'category' | 'priority' | 'priorityReason';
  before: string | null;
  after: string | null;
}

interface EntryBase {
  /** Unique across every kind, for the keys of a list. */
  key: string;
  instant: string;
  title: string;
}

export interface StatusTimelineEntry extends EntryBase {
  kind: 'status';
  /** `null` for the report, the first entry. */
  previousStatus: IncidentStatus | null;
  /** The status the change left the incident in, for its colour. */
  status: IncidentStatus;
  /** `null` when the caller does not receive the actor: a citizen. */
  actor: { name: string; role: Role } | null;
  reason: string | null;
  /** Only staff see internal entries; a citizen never receives them. */
  internal: boolean;
}

export interface ClassificationTimelineEntry extends EntryBase {
  kind: 'classification';
  actor: { name: string };
  /** Only what changed, in the order category, priority, justification. */
  changes: ClassificationValueChange[];
}

export interface CommentTimelineEntry extends EntryBase {
  kind: 'comment';
  actor: { name: string; role: Role };
  text: string;
}

/** One event of the timeline. */
export type TimelineEntry =
  StatusTimelineEntry | ClassificationTimelineEntry | CommentTimelineEntry;

const KIND_ORDER: Record<TimelineEntry['kind'], number> = {
  status: 0,
  classification: 1,
  comment: 2,
};

/**
 * The history of an incident as one timeline, oldest first: the status changes and, for staff, the
 * classification changes (#169) and the internal comments (#50) among them. Entries of the same
 * instant keep one order on every load: status changes, then classification changes, then
 * comments, each by id.
 */
export function buildTimeline(
  statusChanges: readonly TimelineStatusChange[],
  classificationChanges: readonly TimelineClassificationChange[] = [],
  comments: readonly TimelineComment[] = [],
): TimelineEntry[] {
  const entries: TimelineEntry[] = [
    ...statusChanges.map(statusEntry),
    ...classificationChanges.map(classificationEntry),
    ...comments.map(commentEntry),
  ];
  return entries.sort(
    (one, other) =>
      Date.parse(one.instant) - Date.parse(other.instant) ||
      KIND_ORDER[one.kind] - KIND_ORDER[other.kind] ||
      (one.key < other.key ? -1 : one.key > other.key ? 1 : 0),
  );
}

/**
 * What the staff history of the incident a merge joined says (ADR-0029, #338). Its entry keeps the
 * status, so its pair can be the same as an information request's or a reassignment's; it is told
 * apart because it is the only entry the citizen does not see.
 */
export const REPORTS_MERGED_LABEL = 'Reports of another incident merged in';

/**
 * What the staff history of a merged incident says (ADR-0029, #338). The citizen reads the same
 * entry as their report joining another one (`historyEventLabel`).
 */
export const MERGED_LABEL = 'Merged into another incident';

function statusTitle(change: TimelineStatusChange): string {
  if (change.visibleToCitizen === false && change.previousStatus === change.newStatus) {
    return REPORTS_MERGED_LABEL;
  }
  // The API sends `visibleToCitizen` to staff only.
  if (change.visibleToCitizen !== undefined && change.newStatus === 'MERGED') {
    return MERGED_LABEL;
  }
  return historyEventLabel(change.previousStatus, change.newStatus);
}

function statusEntry(change: TimelineStatusChange): StatusTimelineEntry {
  return {
    kind: 'status',
    key: `status-${change.id}`,
    instant: change.instant,
    title: statusTitle(change),
    previousStatus: change.previousStatus,
    status: change.newStatus,
    actor: change.actor ?? null,
    reason: change.reason,
    internal: change.visibleToCitizen === false,
  };
}

function classificationEntry(change: TimelineClassificationChange): ClassificationTimelineEntry {
  const { before, after } = change;
  const changes: ClassificationValueChange[] = [];
  const category = [before.category?.name ?? null, after.category?.name ?? null] as const;
  if (category[0] !== category[1]) {
    changes.push({ field: 'category', before: category[0], after: category[1] });
  }
  const priority = [before.priority ?? null, after.priority ?? null] as const;
  if (priority[0] !== priority[1]) {
    changes.push({ field: 'priority', before: priority[0], after: priority[1] });
  }
  const reason = [before.priorityReason ?? null, after.priorityReason ?? null] as const;
  if (reason[0] !== reason[1]) {
    changes.push({ field: 'priorityReason', before: reason[0], after: reason[1] });
  }
  return {
    kind: 'classification',
    key: `classification-${change.id}`,
    instant: change.instant,
    title: 'Classification changed',
    actor: change.actor,
    changes,
  };
}

function commentEntry(comment: TimelineComment): CommentTimelineEntry {
  return {
    kind: 'comment',
    key: `comment-${comment.id}`,
    instant: comment.createdAt,
    title: 'Comment',
    actor: comment.author,
    text: comment.text,
  };
}
