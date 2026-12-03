import type { components, ReadPages } from '@urbanpulse/api-client';
import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import type { MapRef } from 'react-map-gl/maplibre';
import { useSearchParams } from 'react-router';

import { Button } from '../components/Button';
import buttonStyles from '../components/Button.module.css';
import { EmptyState } from '../components/EmptyState';
import { IncidentFilterBar } from '../incidents/filters/IncidentFilterBar';
import {
  filtersFrom,
  hasFilters,
  searchFrom,
  withFilters,
  withSearch,
  type IncidentFilters,
} from '../incidents/filters/incident-filters';
import { useRememberFilters } from '../incidents/filters/remembered-filters';
import {
  useCategories,
  useDepartments,
  useIncidentLocations,
  useMapQueries,
  type MapArea,
} from '../incidents/incident-queries';
import incidentStyles from '../incidents/Incidents.module.css';
import { PRIORITY_LABELS } from '../incidents/labels';
import { isUnreachable, LoadFailure, RefreshFailure } from '../components/LoadFailure';
import { LoadingSkeleton, SkeletonLine } from '../components/LoadingSkeleton';
import { StatusBadge } from '../components/StatusBadge';
import { cameraMotion } from './camera-motion';
import { filterSummary } from './filter-summary';
import { useHeldPositions } from './held-positions';
import { IncidentPanel } from './IncidentPanel';
import { MapDashboard } from './MapDashboard';
import { MapKey } from './MapKey';
import { MapSearch } from './MapSearch';
import styles from './Map.module.css';
import { INCIDENT_ZOOM, MAP_SCREEN_ID } from './map-config';
import { useMapPreferences } from './map-preferences';
import { formatTimeOfDay } from './updated-time';

type IncidentPosition = components['schemas']['IncidentPosition'];

// MapLibre is most of the weight of the web app, so only this screen downloads it.
const IncidentMap = lazy(() =>
  import('./IncidentMap').then((module) => ({ default: module.IncidentMap })),
);

const FILTERS_ID = 'map-filters';

const NO_POSITIONS: readonly IncidentPosition[] = [];

const incidents = (count: number) => (count === 1 ? 'incident' : 'incidents');

/** What matched nothing: the search, the filters of the bar, or both (#491). */
function emptyTitle(search: string | undefined, barFilters: boolean): string {
  const nothing = 'No incidents in this part of the map match';
  if (!search) {
    return `${nothing} these filters.`;
  }
  return `${nothing} “${search}”${barFilters ? ' and these filters' : ''}.`;
}

/**
 * The live map of incidents (#53, #196): the incidents the user may see that match the filters, the
 * same filters as the lists, kept in the address. The API decides which ones the user may see: an
 * operator gets every incident, a technician their active assignments. The positions are those of
 * the part of the map on screen, read in pages up to a limit (#360), and read again on an interval
 * and after each move, so new incidents appear without reloading. Beside the map, the summary of the
 * same incidents (#177), or the incident selected on it. Every incident is also in a list under
 * the summary, which opens the same panel from the keyboard.
 *
 * New incidents do not appear on their own under the pointer: they wait behind a notice until the
 * user shows them (#384), while the ones already shown change status and disappear in place.
 *
 * The filters fold behind a button, so the map keeps the room; while folded, a line says which
 * ones apply, so nobody forgets that the map is filtered. The text search (#266) stays in the
 * toolbar, outside the fold, so an incident can be found without opening the filters.
 */
export function MapPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  // The list filters, which the map remembers (#263), and, only here, the text search (#266),
  // which it does not: a search is typed for the moment.
  const listFilters = filtersFrom(searchParams);
  useRememberFilters('map', listFilters);
  const search = searchFrom(searchParams);
  const filters: IncidentFilters = { ...listFilters, ...(search && { q: search }) };
  // The part of the map on screen, once the map has drawn: the positions are read for it (#360).
  const [area, setArea] = useState<MapArea>();
  const locations = useIncidentLocations(filters, area);
  const categories = useCategories();
  const departments = useDepartments();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [filtersOpen, setFiltersOpen] = useState(false);
  // Changed by Clear filters, so the search box also drops a text that was never searched.
  const [searchKey, setSearchKey] = useState(0);
  const preferences = useMapPreferences();
  const mapRef = useRef<MapRef>(null);
  const firstFilter = useRef<HTMLInputElement>(null);
  const filtersButton = useRef<HTMLButtonElement>(null);
  const countLine = useRef<HTMLParagraphElement>(null);
  const [countFocused, setCountFocused] = useState(false);
  const focusInNotice = useRef(false);
  // Where the focus goes back when the panel closes: the button that opened it. The dashboard stays
  // mounted while the panel is open, only hidden, so a button inside it is still there.
  const opener = useRef<HTMLElement | null>(null);
  // The last complete read, kept when the read of another area or other filters fails: the
  // query of the new key has no data then, and the map must keep what it had (#360).
  const [lastRead, setLastRead] = useState<{
    positions: ReadPages<IncidentPosition>;
    readAt: number;
  }>();
  if (
    locations.data &&
    !locations.isPlaceholderData &&
    locations.dataUpdatedAt !== lastRead?.readAt
  ) {
    setLastRead({ positions: locations.data, readAt: locations.dataUpdatedAt });
  }
  const read = locations.data ?? lastRead?.positions;
  const readAt = lastRead?.readAt ?? locations.dataUpdatedAt;
  // The last failed refresh, kept until a later read succeeds, not only while its query is the
  // current one. On a wide screen the notice makes the map shorter, the map reports a new area
  // and a new query starts; if the notice went away with it, the map would grow back, report the
  // first area again and loop between the two, sending a read every few seconds (#360).
  const [failure, setFailure] = useState<{ error: unknown; at: number }>();
  if (locations.isError && locations.errorUpdatedAt !== failure?.at) {
    setFailure({ error: locations.error, at: locations.errorUpdatedAt });
  }
  if (
    failure &&
    locations.data &&
    !locations.isPlaceholderData &&
    locations.dataUpdatedAt > failure.at
  ) {
    setFailure(undefined);
  }
  // What the API sent for the filters and the area on screen, and what of it the user has been
  // shown (#384). Another area is a new map, not a refresh: its incidents are all shown, or every
  // move would hold them behind the notice instead of drawing them.
  const {
    shown: positions,
    newCount,
    showNew,
    showOne,
  } = useHeldPositions(
    read?.items ?? NO_POSITIONS,
    JSON.stringify({ filters, area }),
    locations.data !== undefined && !locations.isPlaceholderData,
  );
  // More incidents in the view than the map reads (MAP_MAX_PAGES): it shows the newest.
  const readCount = read?.items.length ?? 0;
  const leftOut = (read?.totalElements ?? 0) - readCount;
  // One cause, one notice: when the refresh of the map fails because the server cannot be reached,
  // the summary and the latest list say nothing of their own and this one reads the three again.
  const serverUnreachable =
    failure !== undefined && read !== undefined && isUnreachable(failure.error);
  const mapQueries = useMapQueries(filters, area);
  // When the map is read again, the summary and the latest list may still hold the same failure
  // from their own timers. Until they are read too, their notice stays hidden, so the page never
  // says "cannot be reached" a second time as the server comes back.
  // Each recovery has a number, and the window closes when the latest one has been read: an older
  // read that ends late does not close the window of a newer one.
  const [recoveries, setRecoveries] = useState(0);
  const [settled, setSettled] = useState(0);
  const recovering = recoveries !== settled;
  const [wasUnreachable, setWasUnreachable] = useState(false);
  if (serverUnreachable !== wasUnreachable) {
    // Adjusting state while rendering, as React documents: no frame is drawn with the old notices.
    setWasUnreachable(serverUnreachable);
    if (wasUnreachable) {
      setRecoveries(recoveries + 1);
    }
  }
  const { refetchSummary } = mapQueries;
  useLayoutEffect(() => {
    if (recoveries > 0) {
      void refetchSummary().finally(() => setSettled((last) => Math.max(last, recoveries)));
    }
    // Only when the map recovers: the function changes with every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recoveries]);
  // The summary line names the search too; the count of the Filters button is only the bar's (#491).
  const activeFilters = filterSummary(filters, categories.data, departments.data);
  const barFilterCount = filterSummary(listFilters, categories.data, departments.data).length;

  // Drawn at once (`flushSync`), not as a transition: the filter bar builds each change on the
  // filters it shows, so a second box ticked before the map redrew would drop the first one.
  const changeFilters = (next: IncidentFilters) =>
    setSearchParams(withSearch(withFilters(searchParams, next), next.q), { flushSync: true });

  const select = (incidentId: string) => {
    opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setSelectedId(incidentId);
  };

  /**
   * Selects an incident and centres the map on it. One that was held behind the notice joins the
   * map alone, so the others keep waiting.
   */
  const selectAndShow = (incidentId: string) => {
    select(incidentId);
    showOne(incidentId);
    const position = read?.items.find((each) => each.id === incidentId);
    const map = mapRef.current;
    if (position && map) {
      map.flyTo({
        center: [position.longitude, position.latitude],
        zoom: Math.max(map.getZoom(), INCIDENT_ZOOM),
        ...cameraMotion(),
      });
    }
  };

  const selectFromList = (position: IncidentPosition) => selectAndShow(position.id);

  const closePanel = () => {
    setSelectedId(null);
  };

  // The opener can only take the focus once the dashboard is shown again, after the render that
  // closed the panel; a button inside a hidden block cannot be focused.
  useEffect(() => {
    if (selectedId === null && opener.current?.isConnected) {
      opener.current.focus();
      opener.current = null;
    }
  }, [selectedId]);

  // The notice, with its button, goes away when the incidents are shown, and the focus would fall
  // to the page. It goes to the line that counts them, which is what changed: a screen reader
  // reads the new count, and nothing else moves (no scroll, no marker is selected). The count is
  // drawn first (`flushSync`), so the line holds it when it gets the focus; while it keeps the
  // focus, a later change of the count is not announced.
  const showNewIncidents = () => {
    flushSync(() => showNew());
    countLine.current?.focus({ preventScroll: true });
  };

  // The refresh notice goes away when the retry works, and its button had the focus, which would
  // fall to the page. It goes to the line that counts the incidents, as after Show on the map.
  const noticeShown = failure !== undefined && read !== undefined;
  useLayoutEffect(() => {
    // Only when the focus really fell to the page: if the user moved on, it stays where it is.
    const fell = !document.activeElement || document.activeElement === document.body;
    if (!noticeShown && focusInNotice.current && fell) {
      countLine.current?.focus({ preventScroll: true });
    }
    focusInNotice.current = false;
  }, [noticeShown]);

  // The clear buttons go away when pressed, so the focus stays in the filters: on the first one
  // when the bar is open, on the button that opens it when it is folded.
  const clearFilters = () => {
    changeFilters({});
    setSearchKey((key) => key + 1);
    (firstFilter.current ?? filtersButton.current)?.focus();
  };

  return (
    // The whole screen fills the height under the navbar (AppLayout), and the full-screen button
    // of the map takes all of it, filters included (map-config.ts).
    <section
      id={MAP_SCREEN_ID}
      className={styles.page}
      aria-labelledby="page-title"
      data-fill-height
    >
      <header className={styles.toolbar}>
        <h1 id="page-title" className={styles.pageTitle}>
          Map
        </h1>
        <MapSearch
          key={searchKey}
          value={filters.q}
          onSearch={(q) => changeFilters({ ...filters, q })}
        />
        {/* A native button, because the shared Button takes no `ref`, `aria-expanded` or
            `aria-controls`; it wears the same classes, so it looks and moves like it. */}
        <button
          ref={filtersButton}
          type="button"
          className={`${buttonStyles.button} ${buttonStyles.secondary}`}
          aria-expanded={filtersOpen}
          aria-controls={FILTERS_ID}
          onClick={() => setFiltersOpen((open) => !open)}
        >
          {barFilterCount > 0 ? `Filters (${barFilterCount})` : 'Filters'}
        </button>
        {!filtersOpen &&
          (activeFilters.length > 0 ? (
            <>
              <p className={styles.filterSummary}>{activeFilters.join(' · ')}</p>
              <Button variant="secondary" label="Clear filters" onPress={clearFilters} />
            </>
          ) : (
            <p className={styles.filterSummary}>No filters: every incident you can see.</p>
          ))}
      </header>

      {filtersOpen && (
        <div id={FILTERS_ID} className={styles.filters}>
          <IncidentFilterBar
            filters={filters}
            onChange={changeFilters}
            onClear={clearFilters}
            firstFilterRef={firstFilter}
          />
        </div>
      )}

      <div className={styles.messages}>
        {locations.isPending && !read ? (
          <div className={styles.countLine}>
            <LoadingSkeleton what="the incidents">
              <SkeletonLine width="14rem" />
            </LoadingSkeleton>
          </div>
        ) : locations.isError && !read ? (
          <LoadFailure
            what="The incidents"
            error={locations.error}
            retrying={locations.isFetching}
            onRetry={() => void locations.refetch()}
          />
        ) : (
          <>
            {/* One element for both causes, so the button keeps the focus when the cause changes
                while it retries. */}
            {failure && (
              // Follows the focus in the refresh notice, which takes it away when it goes (see
              // below). The failure of the first load is not tracked: its retry is not a refresh.
              <div
                onFocus={() => {
                  focusInNotice.current = true;
                }}
                onBlur={(event) => {
                  // A notice removed with the focus in it may blur as it goes, already detached.
                  if (event.target.isConnected) {
                    focusInNotice.current = false;
                  }
                }}
              >
                <RefreshFailure
                  what={serverUnreachable ? 'The map and its summary' : 'The map'}
                  error={failure.error}
                  shownSince={
                    serverUnreachable ? Math.min(readAt, mapQueries.oldestReadAt()) : readAt
                  }
                  retrying={serverUnreachable ? mapQueries.isFetching : locations.isFetching}
                  onRetry={
                    serverUnreachable
                      ? () => void mapQueries.refetchAll()
                      : () => void locations.refetch()
                  }
                />
              </div>
            )}
            {leftOut > 0 && (
              <p className={styles.warning}>
                The map shows {readCount} of the {read?.totalElements} incidents in this area. Zoom
                in or narrow the filters to see the rest.
              </p>
            )}
            {/* A held incident has its own notice, which says what to do. */}
            {positions.length === 0 &&
              newCount === 0 &&
              (hasFilters(filters) ? (
                <EmptyState
                  title={emptyTitle(filters.q, hasFilters(listFilters))}
                  description={
                    filters.q
                      ? 'Change the search or the filters, or clear them to see every incident you can see.'
                      : 'Change the filters, or clear them to see every incident you can see.'
                  }
                  action={{ label: 'Clear filters', onPress: clearFilters }}
                />
              ) : (
                <EmptyState
                  title="There are no incidents in this part of the map."
                  description="New reports are announced here as they arrive."
                />
              ))}
            <div className={styles.countLine}>
              {/* Always in the page, empty when nothing is shown (the empty state says so), so the
                  focus has somewhere to go after Show on the map. Only the count is live: the time
                  changes every 15 seconds and must not be announced. While the line has the focus
                  the screen reader reads it whole, so the count is not announced a second time. */}
              <p
                ref={countLine}
                tabIndex={-1}
                className={styles.count}
                onFocus={() => setCountFocused(true)}
                onBlur={() => setCountFocused(false)}
              >
                <span aria-live={countFocused ? 'off' : 'polite'}>
                  {positions.length > 0 &&
                    `${positions.length} ${incidents(positions.length)} on the map`}
                </span>
                {positions.length > 0 && (
                  <>
                    <span aria-hidden="true" className={incidentStyles.muted}>
                      {' · '}
                    </span>
                    <span className={`${incidentStyles.muted} ${styles.updated}`}>
                      Updated{' '}
                      <time dateTime={new Date(readAt).toISOString()}>
                        {formatTimeOfDay(readAt)}
                      </time>
                    </span>
                  </>
                )}
              </p>
              {/* Always in the page, so a screen reader hears the text arrive. */}
              <div className={styles.newNotice}>
                <p role="status">
                  {newCount > 0 && `${newCount} new ${incidents(newCount)} not on the map yet.`}
                </p>
                {newCount > 0 && (
                  <Button variant="secondary" label="Show on the map" onPress={showNewIncidents} />
                )}
              </div>
            </div>
          </>
        )}
      </div>

      {/* The map keeps its size: the summary and the selected incident share the side column. */}
      <div className={styles.workspace}>
        <div className={styles.mapArea}>
          <Suspense
            fallback={
              // Keeps the size of the map, so nothing jumps when it arrives.
              <div className={`${styles.mapFrame} ${styles.mapLoading}`}>
                <LoadingSkeleton what="the map">
                  <SkeletonLine width="12rem" />
                </LoadingSkeleton>
              </div>
            }
          >
            <IncidentMap
              ref={mapRef}
              positions={positions}
              categories={categories.data}
              selectedId={selectedId}
              onSelect={select}
              onAreaChange={setArea}
            />
          </Suspense>
          <MapKey
            categories={categories.data}
            open={preferences.isOpen('key')}
            onToggle={(open) => preferences.setPanel('key', open)}
          />
        </div>
        <div className={styles.side}>
          {selectedId && <IncidentPanel incidentId={selectedId} onClose={closePanel} />}
          {/* Hidden, not removed, while an incident is open: its queries keep their data and the
              button that opened the incident is still there to take the focus back. */}
          <div className={styles.sideContent} hidden={selectedId !== null}>
            <MapDashboard
              filters={filters}
              isOpen={preferences.isOpen}
              onToggle={preferences.setPanel}
              isShown={preferences.isShown}
              onShow={preferences.setShown}
              onSelectIncident={selectAndShow}
              unreachableNoticeShown={serverUnreachable || recovering}
            />
            {/* In the column, not under the map, so opening it never takes height from the map. */}
            {positions.length > 0 && (
              <details className={styles.list}>
                <summary>List of the incidents on the map, newest first</summary>
                <ol>
                  {positions.map((position) => (
                    <li key={position.id}>
                      <button
                        type="button"
                        className={styles.listItem}
                        onClick={() => selectFromList(position)}
                      >
                        <StatusBadge status={position.status} />
                        <span>
                          {position.priority
                            ? `${PRIORITY_LABELS[position.priority]} priority`
                            : 'No priority'}
                        </span>
                        <span className={incidentStyles.muted}>
                          {position.latitude.toFixed(4)}, {position.longitude.toFixed(4)}
                        </span>
                      </button>
                    </li>
                  ))}
                </ol>
              </details>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
