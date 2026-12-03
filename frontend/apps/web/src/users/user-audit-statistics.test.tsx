import { QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { components } from '@urbanpulse/api-client';
import type { ReactNode } from 'react';
import { describe, expect, it } from 'vitest';

import { useAuditStatistics } from '../audit/audit-queries';
import { STATISTICS } from '../audit/audit-statistics.fixtures';
import { createQueryClient } from '../query-client';
import { SessionProvider } from '../session/SessionContext';
import { fakeApi, json, userWith } from '../test-utils';
import { useCreateUser, useResetUserMfa, useUpdateUser } from './user-queries';

/**
 * The charts of the audit log count the entries the API writes when an account changes, so a change
 * of an account makes the statistics in the cache stale, as it does the entries of the list.
 */

const USER_ID = 'u2';
const USER = {
  id: USER_ID,
  name: 'Pedro',
  email: 'pedro@example.com',
  role: 'TECHNICIAN',
  enabled: true,
};

function renderWithStatistics(
  mutation: () => unknown,
  answers: Record<string, () => Response>,
  statisticsReads: { count: number },
) {
  const fetch = fakeApi({
    'GET /audit-statistics': () => {
      statisticsReads.count += 1;
      return json(200, STATISTICS);
    },
    ...answers,
  });
  const queryClient = createQueryClient({ retryDelay: 0 });
  function Wrapper({ children }: { children: ReactNode }) {
    return (
      <QueryClientProvider client={queryClient}>
        <SessionProvider initialUser={userWith('ADMINISTRATOR')} fetch={fetch}>
          {children}
        </SessionProvider>
      </QueryClientProvider>
    );
  }
  return renderHook(() => ({ statistics: useAuditStatistics({}), mutation: mutation() }), {
    wrapper: Wrapper,
  });
}

describe('audit statistics in the cache after a change of an account', () => {
  it('reads the statistics again after an account is created', async () => {
    // Arrange
    const reads = { count: 0 };
    const { result } = renderWithStatistics(
      useCreateUser,
      { 'POST /users': () => json(201, USER) },
      reads,
    );
    await waitFor(() => expect(result.current.statistics.data).toBeDefined());
    expect(reads.count).toBe(1);

    // Act
    await act(() =>
      (result.current.mutation as ReturnType<typeof useCreateUser>).mutateAsync({
        name: 'Pedro',
        email: 'pedro@example.com',
        role: 'TECHNICIAN',
        password: 'a-long-enough-password',
      } as components['schemas']['CreateUserRequest']),
    );

    // Assert
    await waitFor(() => expect(reads.count).toBe(2));
  });

  it('reads the statistics again after an account is deactivated', async () => {
    // Arrange
    const reads = { count: 0 };
    const { result } = renderWithStatistics(
      () => useUpdateUser(USER_ID),
      { [`PATCH /users/${USER_ID}`]: () => json(200, { ...USER, enabled: false }) },
      reads,
    );
    await waitFor(() => expect(result.current.statistics.data).toBeDefined());

    // Act
    await act(() =>
      (result.current.mutation as ReturnType<typeof useUpdateUser>).mutateAsync({
        enabled: false,
      } as components['schemas']['UpdateUserRequest']),
    );

    // Assert
    await waitFor(() => expect(reads.count).toBe(2));
  });

  it('reads the statistics again after the second factor of an account is reset', async () => {
    // Arrange
    const reads = { count: 0 };
    const { result } = renderWithStatistics(
      () => useResetUserMfa(USER_ID),
      { [`POST /users/${USER_ID}/mfa-resets`]: () => new Response(null, { status: 204 }) },
      reads,
    );
    await waitFor(() => expect(result.current.statistics.data).toBeDefined());

    // Act
    await act(() =>
      (result.current.mutation as ReturnType<typeof useResetUserMfa>).mutateAsync(
        'The user lost the phone',
      ),
    );

    // Assert
    await waitFor(() => expect(reads.count).toBe(2));
  });
});
