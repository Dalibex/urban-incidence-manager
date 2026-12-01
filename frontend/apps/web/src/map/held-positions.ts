import type { components } from '@urbanpulse/api-client';
import { useCallback, useMemo, useState } from 'react';

type IncidentPosition = components['schemas']['IncidentPosition'];

interface Shown {
  /** The `resetKey` these ids were taken for; `null` until the first data arrives. */
  key: string | null;
  ids: ReadonlySet<string>;
}

export interface HeldPositions {
  /** What the map, its list and its count show. */
  shown: readonly IncidentPosition[];
  /** How many incidents the API sent that were never shown, and wait for {@link showNew}. */
  newCount: number;
  /** Adds the held incidents to what is shown. */
  showNew: () => void;
  /** Adds one held incident to what is shown, such as one picked from the latest list. */
  showOne: (incidentId: string) => void;
}

/**
 * Holds back the incidents that appear on the map after the user opened it, so the markers do not
 * move under the pointer every 15 seconds (#384). Whatever is shown updates in place: a change of
 * status redraws its marker and an incident the API drops disappears. A position never shown
 * before waits behind a notice until the user asks for it.
 *
 * Everything is shown the first time data arrives and again whenever `resetKey` (the filters)
 * changes: another question is a new map, not a refresh of the old one. While `ready` is false (no
 * data yet, or the data is still the answer to the previous filters) nothing is counted as new.
 * Before the first data the positions pass through; after it, the old answer keeps hiding what was
 * held, so it does not flash on the map until the new answer replaces it.
 */
export function useHeldPositions(
  positions: readonly IncidentPosition[],
  resetKey: string,
  ready: boolean,
): HeldPositions {
  const [shownIds, setShownIds] = useState<Shown>({ key: null, ids: new Set() });
  let current = shownIds;
  if (ready && shownIds.key !== resetKey) {
    // Adjusting state while rendering, as React documents: the first pass is thrown away.
    current = { key: resetKey, ids: new Set(positions.map(({ id }) => id)) };
    setShownIds(current);
  }

  const held = useMemo(
    () => (ready ? positions.filter(({ id }) => !current.ids.has(id)) : []),
    [positions, ready, current],
  );
  const shown = useMemo(
    // Not ready after something was shown means the answer to the previous filters is still on
    // screen: it keeps hiding what was held, so nothing flashes in and out.
    () =>
      ready || current.key !== null ? positions.filter(({ id }) => current.ids.has(id)) : positions,
    [positions, ready, current],
  );

  const showNew = useCallback(() => {
    setShownIds((previous) => ({
      key: previous.key,
      ids: new Set([...previous.ids, ...positions.map(({ id }) => id)]),
    }));
  }, [positions]);

  const showOne = useCallback((incidentId: string) => {
    // The same state when it is already shown, so picking a shown incident redraws nothing.
    setShownIds((previous) =>
      previous.ids.has(incidentId)
        ? previous
        : { key: previous.key, ids: new Set([...previous.ids, incidentId]) },
    );
  }, []);

  return { shown, newCount: held.length, showNew, showOne };
}
