import type { components } from '@urbanpulse/api-client';

import { chartHeight } from '../map/dashboard-data';
import type { AuditAction } from './audit-labels';

type AuditDayCount = components['schemas']['AuditDayCount'];
type AuditActorCount = components['schemas']['AuditActorCount'];

/** The groups that stack the bars of the changes per day. */
export type AuditActionGroup = 'INCIDENTS' | 'USERS' | 'SECURITY';

/** The groups in the order of the stack, with the words of the screen. */
export const GROUP_LABELS: Record<AuditActionGroup, string> = {
  INCIDENTS: 'Incidents',
  USERS: 'Users',
  SECURITY: 'Security',
};

/** The group of each action. A `Record`, so a new action needs a group. */
export const ACTION_GROUP: Record<AuditAction, AuditActionGroup> = {
  CLASSIFY_INCIDENT: 'INCIDENTS',
  CHANGE_INCIDENT_STATUS: 'INCIDENTS',
  ASSIGN_INCIDENT: 'INCIDENTS',
  REQUEST_INCIDENT_INFORMATION: 'INCIDENTS',
  COMMENT_INCIDENT: 'INCIDENTS',
  MERGE_INCIDENT: 'INCIDENTS',
  CREATE_USER: 'USERS',
  UPDATE_USER: 'USERS',
  CHANGE_ROLE: 'USERS',
  DISABLE_USER: 'USERS',
  ENABLE_USER: 'USERS',
  CHANGE_PASSWORD: 'SECURITY',
  ENROLL_MFA: 'SECURITY',
  RESET_MFA: 'SECURITY',
  LOCK_MFA: 'SECURITY',
};

/** The changes of one day (a calendar day in Málaga), counted per group. */
export interface DayChanges {
  /** `YYYY-MM-DD`, as the API sends it. */
  day: string;
  INCIDENTS: number;
  USERS: number;
  SECURITY: number;
}

/** The days of `byDay`, oldest first, each with its counts added up per group. */
export function changesPerDay(byDay: readonly AuditDayCount[]): DayChanges[] {
  const days = new Map<string, DayChanges>();
  for (const { day, action, count } of byDay) {
    // An action the client does not know yet (a newer API) has no bar to add to.
    if ((ACTION_GROUP[action] as AuditActionGroup | undefined) === undefined) {
      continue;
    }
    const changes = days.get(day) ?? { day, INCIDENTS: 0, USERS: 0, SECURITY: 0 };
    changes[ACTION_GROUP[action]] += count;
    days.set(day, changes);
  }
  // `YYYY-MM-DD` sorts as text in date order.
  return [...days.values()].sort((a, b) => a.day.localeCompare(b.day));
}

/** The entries of the actors outside the first 10: `total` minus the counts of `byActor`. */
export function otherActorsCount(total: number, byActor: readonly AuditActorCount[]): number {
  return total - byActor.reduce((sum, { count }) => sum + count, 0);
}

const SECONDS_PER_MINUTE = 60;
const SECONDS_PER_HOUR = 3600;
const SECONDS_PER_DAY = 86400;

/** From the largest unit down; a duration shows its first unit that fits and the one after it. */
const DURATION_UNITS = [
  { seconds: SECONDS_PER_DAY, name: 'd' },
  { seconds: SECONDS_PER_HOUR, name: 'h' },
  { seconds: SECONDS_PER_MINUTE, name: 'min' },
] as const;

/** A duration in whole seconds, in the largest two units that fit: "1 d 2 h", "2 min". */
export function formatDuration(seconds: number): string {
  if (seconds < SECONDS_PER_MINUTE) {
    return '< 1 min';
  }
  const first = DURATION_UNITS.findIndex((unit) => seconds >= unit.seconds);
  let rest = seconds;
  return DURATION_UNITS.slice(first, first + 2)
    .map(({ seconds: size, name }) => {
      const count = Math.floor(rest / size);
      rest -= count * size;
      return count > 0 ? `${count} ${name}` : '';
    })
    .filter(Boolean)
    .join(' ');
}

/** Height of the chart of the days, which has no bands to count. */
export const DAYS_CHART_HEIGHT_PX = 240;

/** Under the bars of the time in each status: the ticks of the axis and its title. */
export const HOURS_AXIS_PX = 48;

/** The bars of the actors: one per actor, and one for the others when there are any. */
export function actorBars(actors: readonly AuditActorCount[], other: number): number {
  return actors.length + (other > 0 ? 1 : 0);
}

/** Above the bars of the time in each status: the header of the durations. */
export const DURATIONS_HEADER_PX = 24;

/** The height of the chart of the time in each status: its header, its bars and the axis of hours. */
export function statusChartHeight(statuses: number): number {
  return DURATIONS_HEADER_PX + chartHeight(statuses) + HOURS_AXIS_PX;
}
