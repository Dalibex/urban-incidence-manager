import type { components } from '@urbanpulse/api-client';

type AuditStatistics = components['schemas']['AuditStatisticsResponse'];

const ANA = { id: '7c2e4b1a-9d3f-4e8a-b6c5-1f0a2d3e4b5c', name: 'Ana Admin' };
const SERGIO = { id: '6e7f8091-a2b3-4c4d-9e5f-5b6c7d8e9fa0', name: 'Sergio Molina' };

/**
 * A valid answer of `GET /audit-statistics`. The counts add up to `total` (21): the two actors
 * hold 18, so 3 entries belong to other actors.
 */
export const STATISTICS: AuditStatistics = {
  total: 21,
  byDay: [
    { day: '2026-11-02', action: 'CLASSIFY_INCIDENT', count: 5 },
    { day: '2026-11-02', action: 'CHANGE_INCIDENT_STATUS', count: 3 },
    { day: '2026-11-02', action: 'CHANGE_ROLE', count: 4 },
    { day: '2026-11-03', action: 'CREATE_USER', count: 1 },
    { day: '2026-11-03', action: 'ASSIGN_INCIDENT', count: 6 },
    { day: '2026-11-03', action: 'CHANGE_PASSWORD', count: 2 },
  ],
  byActor: [
    { actor: ANA, count: 12 },
    { actor: SERGIO, count: 6 },
  ],
  timeInStatus: [
    { status: 'REPORTED', stays: 10, medianSeconds: 3600, p90Seconds: 93600 },
    { status: 'ASSIGNED', stays: 4, medianSeconds: 125, p90Seconds: 90061 },
  ],
  rejectedIncidents: 4,
  reopenedIncidents: 2,
};

/** The answer when no entry matches the filters. */
export const EMPTY_STATISTICS: AuditStatistics = {
  total: 0,
  byDay: [],
  byActor: [],
  timeInStatus: [],
  rejectedIncidents: 0,
  reopenedIncidents: 0,
};
