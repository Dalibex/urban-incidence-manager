import { describe, expect, it } from 'vitest';

import { AUDIT_ACTIONS, type AuditAction } from './audit-labels';
import {
  ACTION_GROUP,
  changesPerDay,
  formatDuration,
  otherActorsCount,
  type AuditActionGroup,
} from './audit-statistics';

const ANA = { id: '7c2e4b1a-9d3f-4e8a-b6c5-1f0a2d3e4b5c', name: 'Ana Admin' };

describe('ACTION_GROUP', () => {
  it.each<[AuditAction, AuditActionGroup]>([
    ['CLASSIFY_INCIDENT', 'INCIDENTS'],
    ['CHANGE_INCIDENT_STATUS', 'INCIDENTS'],
    ['ASSIGN_INCIDENT', 'INCIDENTS'],
    ['REQUEST_INCIDENT_INFORMATION', 'INCIDENTS'],
    ['COMMENT_INCIDENT', 'INCIDENTS'],
    ['CREATE_USER', 'USERS'],
    ['UPDATE_USER', 'USERS'],
    ['CHANGE_ROLE', 'USERS'],
    ['DISABLE_USER', 'USERS'],
    ['ENABLE_USER', 'USERS'],
    ['CHANGE_PASSWORD', 'SECURITY'],
    ['ENROLL_MFA', 'SECURITY'],
    ['RESET_MFA', 'SECURITY'],
    ['LOCK_MFA', 'SECURITY'],
  ])('puts %s in the %s group', (action, group) => {
    // Arrange & Act
    const actual = ACTION_GROUP[action];

    // Assert
    expect(actual).toBe(group);
  });

  it('has a group for every action the filter offers', () => {
    // Arrange & Act
    const withoutGroup = AUDIT_ACTIONS.filter((action) => ACTION_GROUP[action] === undefined);

    // Assert
    expect(withoutGroup).toEqual([]);
  });
});

describe('changesPerDay', () => {
  it('adds two actions of one group on one day', () => {
    // Arrange
    const byDay = [
      { day: '2026-11-02', action: 'CLASSIFY_INCIDENT' as const, count: 5 },
      { day: '2026-11-02', action: 'ASSIGN_INCIDENT' as const, count: 3 },
    ];

    // Act
    const days = changesPerDay(byDay);

    // Assert
    expect(days).toEqual([{ day: '2026-11-02', INCIDENTS: 8, USERS: 0, SECURITY: 0 }]);
  });

  it('counts each group of a day apart, with 0 for the group that has no entries', () => {
    // Arrange
    const byDay = [
      { day: '2026-11-02', action: 'CHANGE_ROLE' as const, count: 4 },
      { day: '2026-11-02', action: 'LOCK_MFA' as const, count: 1 },
    ];

    // Act
    const days = changesPerDay(byDay);

    // Assert
    expect(days).toEqual([{ day: '2026-11-02', INCIDENTS: 0, USERS: 4, SECURITY: 1 }]);
  });

  // An action the client does not know yet (the API got ahead of the client): the day keeps the
  // counts of the actions it knows, and no count turns into NaN.
  it('counts an action the client does not know in no group and keeps the known counts', () => {
    // Arrange
    const byDay = [
      { day: '2026-11-02', action: 'CLASSIFY_INCIDENT' as const, count: 5 },
      { day: '2026-11-02', action: 'NEW_ACTION' as AuditAction, count: 7 },
      { day: '2026-11-02', action: 'CHANGE_ROLE' as const, count: 4 },
    ];

    // Act
    const [day] = changesPerDay(byDay);

    // Assert
    expect(day).toEqual({ day: '2026-11-02', INCIDENTS: 5, USERS: 4, SECURITY: 0 });
    expect(Object.values(day!).filter((value) => Number.isNaN(value))).toEqual([]);
  });

  it('puts the days oldest first when the API sends them unsorted', () => {
    // Arrange
    const byDay = [
      { day: '2026-11-05', action: 'CREATE_USER' as const, count: 1 },
      { day: '2026-11-02', action: 'CREATE_USER' as const, count: 2 },
      { day: '2026-11-03', action: 'CREATE_USER' as const, count: 3 },
    ];

    // Act
    const days = changesPerDay(byDay);

    // Assert
    expect(days.map((day) => day.day)).toEqual(['2026-11-02', '2026-11-03', '2026-11-05']);
  });

  it('does not add the days between two days that have entries', () => {
    // Arrange
    const byDay = [
      { day: '2026-11-02', action: 'CREATE_USER' as const, count: 1 },
      { day: '2026-11-05', action: 'CREATE_USER' as const, count: 1 },
    ];

    // Act
    const days = changesPerDay(byDay);

    // Assert
    expect(days).toHaveLength(2);
  });

  it('gives no days when there are no entries', () => {
    // Arrange & Act
    const days = changesPerDay([]);

    // Assert
    expect(days).toEqual([]);
  });
});

describe('otherActorsCount', () => {
  it('is the total minus the entries of the listed actors', () => {
    // Arrange
    const byActor = [
      { actor: ANA, count: 12 },
      { actor: { ...ANA, id: 'other' }, count: 6 },
    ];

    // Act
    const other = otherActorsCount(21, byActor);

    // Assert
    expect(other).toBe(3);
  });

  it('is 0 when the first 10 actors cover every entry', () => {
    // Arrange
    const byActor = [{ actor: ANA, count: 21 }];

    // Act
    const other = otherActorsCount(21, byActor);

    // Assert
    expect(other).toBe(0);
  });

  it('is 0 when there are no actors and no entries', () => {
    // Arrange & Act
    const other = otherActorsCount(0, []);

    // Assert
    expect(other).toBe(0);
  });
});

describe('formatDuration', () => {
  it.each([
    [0, '< 1 min'],
    [45, '< 1 min'],
    [60, '1 min'],
    [125, '2 min'],
    [3600, '1 h'],
    [3660, '1 h 1 min'],
    [86400, '1 d'],
    [93600, '1 d 2 h'],
    [90061, '1 d 1 h'],
  ])('writes %i seconds as "%s"', (seconds, text) => {
    // Arrange & Act
    const actual = formatDuration(seconds);

    // Assert
    expect(actual).toBe(text);
  });
});
