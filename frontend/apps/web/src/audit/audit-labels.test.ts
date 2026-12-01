import { describe, expect, it } from 'vitest';

import {
  ACTION_LABELS,
  AUDIT_ACTIONS,
  fieldChanges,
  fieldLabel,
  formatAuditValue,
  formatFieldValue,
} from './audit-labels';

describe('audit details', () => {
  it('pairs the value each field had with the one it got', () => {
    expect(fieldChanges({ before: { role: 'TECHNICIAN' }, after: { role: 'ANALYST' } })).toEqual([
      { field: 'role', before: 'TECHNICIAN', after: 'ANALYST' },
    ]);
  });

  it('has no before for a field the change created', () => {
    expect(
      fieldChanges({ before: {}, after: { role: 'ADMINISTRATOR', origin: 'BOOTSTRAP' } }),
    ).toEqual([
      { field: 'role', after: 'ADMINISTRATOR' },
      { field: 'origin', after: 'BOOTSTRAP' },
    ]);
  });

  // A field without value is recorded as null: it is a value, not a missing side.
  it('keeps a null value apart from a missing one', () => {
    expect(fieldChanges({ before: { priority: null }, after: { priority: 'HIGH' } })).toEqual([
      { field: 'priority', before: null, after: 'HIGH' },
    ]);
    expect(formatAuditValue(null)).toBe('none');
  });

  it('writes booleans and numbers as text', () => {
    expect(formatAuditValue(true)).toBe('yes');
    expect(formatAuditValue(false)).toBe('no');
    expect(formatAuditValue(2)).toBe('2');
  });
});

describe('action labels', () => {
  it('names the second-factor actions and offers them in the filter', () => {
    expect(ACTION_LABELS.ENROLL_MFA).toBe('Second factor set up');
    expect(ACTION_LABELS.RESET_MFA).toBe('Second factor reset');
    expect(ACTION_LABELS.LOCK_MFA).toBe('Second factor locked');
    expect(AUDIT_ACTIONS).toEqual(expect.arrayContaining(['ENROLL_MFA', 'RESET_MFA', 'LOCK_MFA']));
  });
});

describe('field names and values (#382)', () => {
  const CATEGORIES = [{ id: 'c1', name: 'Street lighting' }];

  it('names the fields the backend records', () => {
    expect(fieldLabel('priority')).toBe('Priority');
    expect(fieldLabel('categoryId')).toBe('Category');
    expect(fieldLabel('priorityReason')).toBe('Priority reason');
    expect(fieldLabel('role')).toBe('Role');
    expect(fieldLabel('enabled')).toBe('Status');
    expect(fieldLabel('passwordChangeRequired')).toBe('Password change required');
    expect(fieldLabel('consecutiveWrongCodes')).toBe('Consecutive wrong codes');
  });

  it('writes priorities, roles, statuses and the origin by their names', () => {
    expect(formatFieldValue('priority', 'MEDIUM')).toBe('Medium');
    expect(formatFieldValue('role', 'MUNICIPAL_OPERATOR')).toBe('Municipal operator');
    expect(formatFieldValue('enabled', false)).toBe('Deactivated');
    expect(formatFieldValue('enabled', true)).toBe('Active');
    expect(formatFieldValue('origin', 'BOOTSTRAP')).toBe('First administrator set-up');
    expect(formatFieldValue('priority', null)).toBe('none');
  });

  it('names a category by the loaded ones, and says when it is not among them', () => {
    expect(formatFieldValue('categoryId', 'c1', CATEGORIES)).toBe('Street lighting');
    expect(formatFieldValue('categoryId', 'c2', CATEGORIES)).toBe('a category no longer available');
    // Before the categories arrive, or when they fail, the id is never shown.
    expect(formatFieldValue('categoryId', 'c1')).toBe('a category');
    expect(formatFieldValue('categoryId', null, CATEGORIES)).toBe('none');
  });

  it('shows an unknown field and value as recorded', () => {
    expect(fieldLabel('colour')).toBe('colour');
    expect(formatFieldValue('colour', 'RED')).toBe('RED');
    expect(formatFieldValue('priority', 'URGENT')).toBe('URGENT');
    expect(formatFieldValue('passwordChangeRequired', true)).toBe('yes');
    expect(formatFieldValue('consecutiveWrongCodes', 100)).toBe('100');
  });
});
