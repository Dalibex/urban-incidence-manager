import { describe, expect, it } from 'vitest';

import { INCIDENT_STATUSES, type IncidentStatus } from './incident-status';
import {
  availableTransitions,
  FINAL_STATUSES,
  OPEN_STATUSES,
  type TransitionActor,
} from './incident-transition';
import { ROLES } from './role';

type Who = 'OPERATOR' | 'ASSIGNED_TECHNICIAN';

// ADR-0020, "Transition table", written out again so a change in INCIDENT_TRANSITIONS that the ADR
// does not have makes these tests fail: the 11 allowed pairs; the other 70 are forbidden.
const ADR_0020: readonly (readonly [IncidentStatus, IncidentStatus, Who])[] = [
  ['REPORTED', 'REPORTED', 'OPERATOR'],
  ['REPORTED', 'VALIDATED', 'OPERATOR'],
  ['REPORTED', 'REJECTED', 'OPERATOR'],
  ['VALIDATED', 'ASSIGNED', 'OPERATOR'],
  ['REOPENED', 'ASSIGNED', 'OPERATOR'],
  ['ASSIGNED', 'ASSIGNED', 'OPERATOR'],
  ['ASSIGNED', 'IN_PROGRESS', 'ASSIGNED_TECHNICIAN'],
  ['IN_PROGRESS', 'RESOLVED', 'ASSIGNED_TECHNICIAN'],
  ['RESOLVED', 'CLOSED', 'OPERATOR'],
  ['RESOLVED', 'REOPENED', 'OPERATOR'],
  // ADR-0029: the merge, one action from two statuses.
  ['REPORTED', 'MERGED', 'OPERATOR'],
  ['VALIDATED', 'MERGED', 'OPERATOR'],
];

function allowedBy(who: Who | undefined, actor: TransitionActor): boolean {
  switch (who) {
    case 'OPERATOR':
      return actor.role === 'MUNICIPAL_OPERATOR' || actor.role === 'ADMINISTRATOR';
    case 'ASSIGNED_TECHNICIAN':
      return actor.role === 'TECHNICIAN' && actor.isAssignedTechnician;
    case undefined:
      return false;
  }
}

const pairs = INCIDENT_STATUSES.flatMap((from) =>
  INCIDENT_STATUSES.map((to) => [from, to] as const),
);
const actors: TransitionActor[] = ROLES.flatMap((role) => [
  { role, isAssignedTechnician: false },
  { role, isAssignedTechnician: true },
]);

function allows(from: IncidentStatus, to: IncidentStatus, actor: TransitionActor): boolean {
  return availableTransitions(from, actor).some((transition) => transition.to === to);
}

describe('availableTransitions', () => {
  it.each(pairs)('%s -> %s is allowed only to whom ADR-0020 says', (from, to) => {
    const who = ADR_0020.find(([adrFrom, adrTo]) => adrFrom === from && adrTo === to)?.[2];

    for (const actor of actors) {
      expect(allows(from, to, actor), `${actor.role}, assigned ${actor.isAssignedTechnician}`).toBe(
        allowedBy(who, actor),
      );
    }
  });

  it('lets only the assigned technician accept and resolve, not any technician', () => {
    const otherTechnician = { role: 'TECHNICIAN', isAssignedTechnician: false } as const;
    const assignedTechnician = { role: 'TECHNICIAN', isAssignedTechnician: true } as const;

    expect(allows('ASSIGNED', 'IN_PROGRESS', otherTechnician)).toBe(false);
    expect(allows('ASSIGNED', 'IN_PROGRESS', assignedTechnician)).toBe(true);
    expect(allows('IN_PROGRESS', 'RESOLVED', otherTechnician)).toBe(false);
    expect(allows('IN_PROGRESS', 'RESOLVED', assignedTechnician)).toBe(true);
  });

  it('lists the actions of a status in the order of the table', () => {
    const operator = { role: 'MUNICIPAL_OPERATOR', isAssignedTechnician: false } as const;
    const analyst = { role: 'ANALYST', isAssignedTechnician: false } as const;

    expect(availableTransitions('REPORTED', operator).map(({ name }) => name)).toEqual([
      'INFORMATION_REQUEST',
      'VALIDATION',
      'REJECTION',
      'MERGE',
    ]);
    expect(availableTransitions('REPORTED', analyst)).toEqual([]);
  });

  it('keeps REJECTED, CLOSED and MERGED final', () => {
    const administrator = { role: 'ADMINISTRATOR', isAssignedTechnician: false } as const;

    for (const to of INCIDENT_STATUSES) {
      expect(allows('REJECTED', to, administrator)).toBe(false);
      expect(allows('CLOSED', to, administrator)).toBe(false);
      expect(allows('MERGED', to, administrator)).toBe(false);
    }
  });
});

describe('FINAL_STATUSES and OPEN_STATUSES', () => {
  it('make REJECTED, CLOSED and MERGED the only final states, as ADR-0020 says', () => {
    expect(FINAL_STATUSES).toEqual(['REJECTED', 'CLOSED', 'MERGED']);
  });

  it('split every status into exactly one of the two groups', () => {
    expect([...OPEN_STATUSES, ...FINAL_STATUSES].sort()).toEqual([...INCIDENT_STATUSES].sort());
    expect(OPEN_STATUSES).toContain('RESOLVED');
  });
});
