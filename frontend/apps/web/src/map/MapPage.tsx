import type { components, ReadPages } from '@urbanpulse/api-client';
import { STATUS_LABELS, statusColor } from '@urbanpulse/ui';
import { lazy, Suspense, useEffect, useRef, useState, type CSSProperties } from 'react';
import type { MapRef } from 'react-map-gl/maplibre';
import { useSearchParams } from 'react-router';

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
  type MapArea,
} from '../incidents/incident-queries';
import incidentStyles from '../incidents/Incidents.module.css';
import { PRIORITY_LABELS } from '../incidents/labels';
import { LoadFailure, RefreshFailure } from '../components/LoadFailure';
import { filterSummary } from './filter-summary';
import { IncidentPanel } from './IncidentPanel';
import { MapDashboard } from './MapDashboard';
import { MapKey } from './MapKey';
import { MapSearch } from './MapSearch';
import styles from './Map.module.css';
import { INCIDENT_ZOOM, MAP_SCREEN_ID } from './map-config';
import { useMapPreferences } from './map-preferences';

type IncidentPosition = components['schemas']['IncidentPosition'];

// MapLibre is most of the weight of the web app, so only this screen downloads it.
const IncidentMap = lazy(() =>
  import('./IncidentMap').then((module) => ({ default: module.IncidentMap })),
);

const FILTERS_ID = 'map-filters';

/**
 * The live map of incidents (#53, #196): the incidents the user may see that match the filters, the
 * same filters as the lists, kept in the address. The API decides which ones the user may see: an
 * operator gets every incident, a technician their active assignments. The positions are those of
 * the part of the map on screen, read in pages up to a limit (#360), and read again on an interval
 * and after each move, so new incidents appear without reloading. Beside the map, the summary of the
 * same incidents (#177), or the incident selected on it. Every incident is also in a list under
 * the summary, which opens the same panel from the keyboard.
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
  // The last failed read, kept until a later read succeeds, not only while its query is the
  // current one. On a wide screen the warning makes the map shorter, the map reports a new area
  // and a new query starts; if the warning went away with it, the map would grow back, report the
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
  // Try again goes away with the warning once the read succeeds: the focus goes to the heading
  // instead of being lost on the page.
  const heading = useRef<HTMLHeadingElement>(null);
  const focusInFailure = useRef(false);
  useEffect(() => {
    if (failure || !focusInFailure.current) {
      return;
    }
    focusInFailure.current = false;
    if (document.activeElement === document.body) {
      heading.current?.focus();
    }
  }, [failure]);
  const shown = locations.data ?? lastRead?.positions;
  const positions = shown?.items ?? [];
  // More incidents in the view than the map reads (MAP_MAX_PAGES): it shows the first ones.
  const leftOut = (shown?.totalElements ?? 0) - positions.length;
  const activeFilters = filterSummary(filters, categories.data, departments.data);

  // Drawn at once (`flushSync`), not as a transition: the filter bar builds each change on the
  // filters it shows, so a second box ticked before the map redrew would drop the first one.
  const changeFilters = (next: IncidentFilters) =>
    setSearchParams(withSearch(withFilters(searchParams, next), next.q), { flushSync: true });

  const select = (incidentId: string) => {
    opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setSelectedId(incidentId);
  };

  /** Selects an incident and centres the map on it, when it is on the map. */
  const selectAndShow = (incidentId: string) => {
    select(incidentId);
    const position = positions.find((each) => each.id === incidentId);
    const map = mapRef.current;
    if (position && map) {
      map.flyTo({
        center: [position.longitude, position.latitude],
        zoom: Math.max(map.getZoom(), INCIDENT_ZOOM),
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

  // The clear buttons go away when pressed, so the focus stays in the filters: on the first one
  // when the bar is open, on the button that opens it when it is folded.
  const clearFilters = () => {
    changeFilters({});
    setSearchKey((key) => key + 1);
    (firstFilter.current ?? filtersButton.current)?.focus();
  };

  // The filter bar has its own Clear filters, which hands over no filters at all.
  const changeFromFilterBar = (next: IncidentFilters) => {
    if (!hasFilters(next)) {
      setSearchKey((key) => key + 1);
    }
    changeFilters(next);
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
        <h1 id="page-title" ref={heading} tabIndex={-1} className={styles.pageTitle}>
          Map
        </h1>
        <MapSearch
          key={searchKey}
          value={filters.q}
          onSearch={(q) => changeFilters({ ...filters, q })}
        />
        <button
          ref={filtersButton}
          type="button"
          className={incidentStyles.button}
          aria-expanded={filtersOpen}
          aria-controls={FILTERS_ID}
          onClick={() => setFiltersOpen((open) => !open)}
        >
          {activeFilters.length > 0 ? `Filters (${activeFilters.length})` : 'Filters'}
        </button>
        {!filtersOpen &&
          (activeFilters.length > 0 ? (
            <>
              {/* Cut to one line; the title shows the whole list on hover. */}
              <p className={styles.filterSummary} title={activeFilters.join(' · ')}>
                {activeFilters.join(' · ')}
              </p>
              <button type="button" className={incidentStyles.button} onClick={clearFilters}>
                Clear filters
              </button>
            </>
          ) : (
            <p className={styles.filterSummary}>No filters: every incident you can see.</p>
          ))}
      </header>

      {filtersOpen && (
        <div id={FILTERS_ID} className={styles.filters}>
          <IncidentFilterBar
            filters={filters}
            onChange={changeFromFilterBar}
            firstFilterRef={firstFilter}
          />
        </div>
      )}

      <div className={styles.messages}>
        {locations.isPending && !shown ? (
          <p role="status">Loading the incidents…</p>
        ) : locations.isError && !shown ? (
          <LoadFailure
            what="The incidents"
            error={locations.error}
            retrying={locations.isFetching}
            onRetry={() => void locations.refetch()}
          />
        ) : (
          <>
            {failure && (
              <div
                onFocus={() => (focusInFailure.current = true)}
                onBlur={(event) => {
                  // Null when the button is removed with the warning, which some browsers report.
                  if (event.relatedTarget) {
                    focusInFailure.current = false;
                  }
                }}
              >
                <RefreshFailure
                  what="The incidents of the map"
                  error={failure.error}
                  retrying={locations.isFetching}
                  onRetry={() => void locations.refetch()}
                  shownSince={lastRead?.readAt ?? locations.dataUpdatedAt}
                />
              </div>
            )}
            {leftOut > 0 && (
              <p className={styles.warning}>
                The map shows {positions.length} of the {shown?.totalElements} incidents in this
                area. Zoom in or narrow the filters to see the rest.
              </p>
            )}
            {positions.length === 0 ? (
              <div className={styles.empty}>
                {hasFilters(filters) ? (
                  <>
                    <p>
                      {area
                        ? 'No incidents in this part of the map match these filters.'
                        : 'No incidents match these filters.'}
                    </p>
                    <button type="button" className={incidentStyles.button} onClick={clearFilters}>
                      Clear filters
                    </button>
                  </>
                ) : (
                  <p>
                    {area
                      ? 'There are no incidents in this part of the map.'
                      : 'There are no incidents to show.'}
                  </p>
                )}
              </div>
            ) : (
              <p className={incidentStyles.muted} aria-live="polite">
                {positions.length} {positions.length === 1 ? 'incident' : 'incidents'} on the map
              </p>
            )}
          </>
        )}
      </div>

      {/* The map keeps its size: the summary and the selected incident share the side column. */}
      <div className={styles.workspace}>
        <div className={styles.mapArea}>
          <Suspense
            fallback={
              <div className={styles.mapFrame}>
                <p className={styles.mapNotice} role="status">
                  Loading the map…
                </p>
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
            />
            {/* In the column, not under the map, so opening it never takes height from the map. */}
            {positions.length > 0 && (
              <details className={styles.list}>
                <summary>List of the incidents on the map, in the order they were reported</summary>
                <ol>
                  {positions.map((position) => (
                    <li key={position.id}>
                      <button
                        type="button"
                        className={styles.listItem}
                        onClick={() => selectFromList(position)}
                      >
                        <span
                          className={incidentStyles.status}
                          style={
                            { '--status-color': statusColor(position.status) } as CSSProperties
                          }
                        >
                          {STATUS_LABELS[position.status]}
                        </span>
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
