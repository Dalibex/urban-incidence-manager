import * as Notifications from 'expo-notifications';
import { createContext, useContext, useEffect, useMemo, useRef, type ReactNode } from 'react';

import { useSession } from '../session/SessionContext';

interface PendingTap {
  /** The incident of the tap that started the app, once; `null` when there is none or it was taken. */
  take: () => string | null;
}

const PendingTapContext = createContext<PendingTap>({ take: () => null });

/** The incident a tapped notification names: the `incidentId` the backend puts in every push (#373). */
export function incidentIdOf(response: Notifications.NotificationResponse | null): string | null {
  const incidentId = response?.notification.request.content.data?.incidentId;
  return typeof incidentId === 'string' ? incidentId : null;
}

/**
 * Keeps the incident of the notification whose tap started the app until the citizen's tabs open
 * it, and only for the citizen whose session the app restored at start: the notification was sent
 * to that account. Once the session check ends with nobody signed in, or another user signs in,
 * the tap is dropped, so it never opens a report for the next person on the phone.
 */
export function PendingNotificationTapProvider({ children }: { children: ReactNode }) {
  const { restore, user } = useSession();
  const pending = useRef<string | null | undefined>(undefined);
  if (pending.current === undefined) {
    pending.current = incidentIdOf(Notifications.getLastNotificationResponse?.() ?? null);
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
        const incidentId = pending.current ?? null;
        pending.current = null;
        return incidentId;
      },
    }),
    [],
  );
  return <PendingTapContext.Provider value={value}>{children}</PendingTapContext.Provider>;
}

export function usePendingNotificationTap(): PendingTap {
  return useContext(PendingTapContext);
}
