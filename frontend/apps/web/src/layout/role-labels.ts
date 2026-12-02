import type { Role } from '@urbanpulse/domain';

export const ROLE_LABELS: Record<Role, string> = {
  CITIZEN: 'Citizen',
  MUNICIPAL_OPERATOR: 'Municipal operator',
  TECHNICIAN: 'Technician',
  ADMINISTRATOR: 'Administrator',
  ANALYST: 'Analyst',
  AUDITOR: 'Auditor',
};
