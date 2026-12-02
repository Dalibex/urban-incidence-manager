import { describe, expect, it } from 'vitest';

import {
  filtersFrom,
  hasFilters,
  toListQuery,
  withDefaultPeriod,
  withFilters,
} from './audit-filters';

const ACTOR = '7c2e4b1a-9d3f-4e8a-b6c5-1f0a2d3e4b5c';
const INCIDENT = '2b8d4f6a-1c3e-4a5b-9d7f-0e2c4a6b8d1f';

describe('audit log filters', () => {
  it('reads every filter of the address', () => {
    const params = new URLSearchParams(
      `action=CHANGE_ROLE&action=CREATE_USER&actorId=${ACTOR}&from=2026-11-01&to=2026-11-05`,
    );

    expect(filtersFrom(params)).toEqual({
      action: ['CREATE_USER', 'CHANGE_ROLE'],
      actorId: ACTOR,
      from: '2026-11-01',
      to: '2026-11-05',
    });
  });

  it('drops the values the API would reject instead of sending them', () => {
    const params = new URLSearchParams('action=NOPE&actorId=not-a-uuid&from=2026-02-30');

    expect(filtersFrom(params)).toEqual({});
  });

  it('drops a range whose first day is after its last one', () => {
    const params = new URLSearchParams('from=2026-11-05&to=2026-11-01&action=CREATE_USER');

    expect(filtersFrom(params)).toEqual({ action: ['CREATE_USER'] });
  });

  it('writes the filters back to the address, keeping the other parameters', () => {
    const params = withFilters(new URLSearchParams('page=2&from=2026-01-01'), {
      action: ['CREATE_USER', 'CHANGE_ROLE'],
      actorId: ACTOR,
    });

    expect(params.get('page')).toBe('2');
    expect(params.has('from')).toBe(false);
    expect(params.getAll('action')).toEqual(['CREATE_USER', 'CHANGE_ROLE']);
    expect(params.get('actorId')).toBe(ACTOR);
  });

  // Málaga is UTC+1 in November; the API excludes `to`, so the last day ends at the next one.
  it('turns the days into the instants the API filters by', () => {
    expect(toListQuery({ from: '2026-11-01', to: '2026-11-05' })).toEqual({
      from: '2026-10-31T23:00:00.000Z',
      to: '2026-11-05T23:00:00.000Z',
    });
  });

  it('sends one day as a range the API accepts', () => {
    const { from, to } = toListQuery({ from: '2026-11-03', to: '2026-11-03' });

    expect(from! < to!).toBe(true);
  });

  it('tells whether any filter is used', () => {
    expect(hasFilters({})).toBe(false);
    expect(hasFilters({ actorId: ACTOR })).toBe(true);
  });

  it('keeps the incident of the address when it is a UUID', () => {
    const params = new URLSearchParams(`incidentId=${INCIDENT}`);

    expect(filtersFrom(params)).toEqual({ incidentId: INCIDENT });
  });

  it('drops an incident that is not a UUID instead of sending it', () => {
    const params = new URLSearchParams('incidentId=42&action=CREATE_USER');

    expect(filtersFrom(params)).toEqual({ action: ['CREATE_USER'] });
  });

  it('sends the incident to the API as incidentId', () => {
    expect(toListQuery({ incidentId: INCIDENT })).toEqual({ incidentId: INCIDENT });
  });

  it('writes the incident back to the address', () => {
    const params = withFilters(new URLSearchParams(), { incidentId: INCIDENT });

    expect(params.get('incidentId')).toBe(INCIDENT);
  });

  describe('default period', () => {
    it('is the 30 days ending today, today included', () => {
      expect(withDefaultPeriod({}, '2026-11-12')).toEqual({ from: '2026-10-14', to: '2026-11-12' });
    });

    it('crosses a month boundary', () => {
      expect(withDefaultPeriod({}, '2026-03-05')).toEqual({ from: '2026-02-04', to: '2026-03-05' });
    });

    it('keeps the other filters', () => {
      expect(withDefaultPeriod({ actorId: ACTOR }, '2026-11-12')).toEqual({
        actorId: ACTOR,
        from: '2026-10-14',
        to: '2026-11-12',
      });
    });

    it('is not applied to an incident, which shows its whole history', () => {
      // Arrange
      const filters = { incidentId: INCIDENT };

      // Act
      const result = withDefaultPeriod(filters, '2026-11-12');

      // Assert
      expect(result).toEqual(filters);
    });

    it.each([
      ['only a first day', { from: '2026-11-01' }],
      ['only a last day', { to: '2026-11-05' }],
    ])('is not applied when the address sets %s', (_name, filters) => {
      expect(withDefaultPeriod(filters, '2026-11-12')).toEqual(filters);
    });
  });
});
