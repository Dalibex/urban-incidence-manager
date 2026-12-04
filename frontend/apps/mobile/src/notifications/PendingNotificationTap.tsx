import * as Notifications from 'expo-notifications';
import { createContext, useContext, useEffect, useMemo, useRef, type ReactNode } from 'react';

import { useSession } from '../session/SessionContext';

interface PendingTap {
  /** The report of the tap that started the app, once; `null` when there is none or it was taken. */
  take: () => string | null;
}

const PendingTapContext = createContext<PendingTap>({ take: () => null });

/**
 * The report a tapped notification names: the `reportId` the backend puts in every push (#373,
 * ADR-0031 *Amendments*), which its citizen can always open, also after a merge.
 */
export function reportIdOf(response: Notifications.NotificationResponse | null): string | null {
  const reportId = response?.notification.request.content.data?.reportId;
  return typeof reportId === 'string' ? reportId : null;
}

/**
 * Keeps the report of the notification whose tap started the app until the citizen's tabs open
 * it, and only for the citizen whose session the app restored at start: the notification was sent
 * to that account. Once the session check ends with nobody signed in, or another user signs in,
 * the tap is dropped, so it never opens a report for the next person on the phone.
 */
export function PendingNotificationTapProvider({ children }: { children: ReactNode }) {
  const { restore, user } = useSession();
  const pending = useRef<string | null | undefined>(undefined);
  if (pending.current === undefined) {
    pending.current = reportIdOf(Notifications.getLastNotificationResponse?.() ?? null);
  }
  const owner = useRef<string | null>(null);

  useEffect(() => {
    if (restore.status !== 'done') {
      return;
    }
    if (!user) {
      pending.current = null;
      return;
    }
    if (owner.current === null) {
      owner.current = user.id;
    } else if (owner.current !== user.id) {
      pending.current = null;
    }
  }, [restore.status, user]);

  const value = useMemo<PendingTap>(
    () => ({
      take: () => {
        const reportId = pending.current ?? null;
        pending.current = null;
        return reportId;
      },
    }),
    [],
  );
  return <PendingTapContext.Provider value={value}>{children}</PendingTapContext.Provider>;
}

export function usePendingNotificationTap(): PendingTap {
  return useContext(PendingTapContext);
}
