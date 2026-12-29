import type { components } from '@urbanpulse/api-client';
import { addressText, formatInstant, NOT_AVAILABLE } from '@urbanpulse/ui';
import { Fragment, useEffect, useRef, type ReactNode } from 'react';
import { Link, useLocation, useParams } from 'react-router';

import { Button } from '../components/Button';
import { detailBack, incidentPath, type DetailOrigin } from '../routing/access';
import { useSession } from '../session/SessionContext';
import { useIncidentDetail } from './incident-queries';
import { ACTIONS_TITLE, IncidentActions } from './IncidentActions';
import { IncidentReports } from './IncidentReports';
import { IncidentTimeline } from './IncidentTimeline';
import styles from './IncidentDetail.module.css';
import { LoadFailure, RefreshFailure } from '../components/LoadFailure';
import { isNotFound } from './not-found';
import { PRIORITY_LABELS } from './labels';
import { PhotoGallery } from './PhotoGallery';
import { LoadingSkeleton, SkeletonLine, SkeletonText } from '../components/LoadingSkeleton';
import { StatusBadge } from '../components/StatusBadge';
import { UrbanContextPanel } from './UrbanContextPanel';

type Incident = components['schemas']['IncidentResponse'];
type IncidentLocation = components['schemas']['IncidentLocation'];

const BACK_LABELS: Record<DetailOrigin, string> = {
  inbox: 'Back to the inbox',
  workQueue: 'Back to the work queue',
  map: 'Back to the map',
};

/** The titles of the panels that come with the incident, shared by the skeleton. */
const PANEL_TITLES = { report: 'Report', location: 'Location' } as const;

/**
 * The facts every incident has in each panel, drawn while it loads: never a count the user reads.
 * Report: the category. Location: the five of {@link LocationPanel}.
 */
const SKELETON_FACTS = { report: 1, location: 5 } as const;

/**
 * Everything about one incident, and the place where the lifecycle actions are added (#46). An
 * operator opens it from the inbox, a technician from the work queue (#187), and both from the map,
 * and it leads back to that screen with its filters (#264).
 */
export function IncidentDetailPage() {
  const { incidentId = '' } = useParams();
  const { incident, addressWaitEnded } = useIncidentDetail(incidentId);
  const { state } = useLocation();
  const back = detailBack(state, useSession().user);
  const notFound = incident.isError && isNotFound(incident.error);
  // Not found, also on a reload: the incident may have been reassigned, so the user can no longer
  // see it.
  const loaded =
    incident.isPending || notFound || incident.isLoadingError ? undefined : incident.data;

  return (
    <article className={styles.page} aria-labelledby="page-title">
      <Link className={styles.backLink} to={back.path}>
        {BACK_LABELS[back.to]}
      </Link>
      {/* One heading in one place for every state, so a focus on it survives the data arriving. The
          layout focuses it while it still says "Incident", and a screen reader does not read a new
          text in the focused element: the heading announces it, politely, when it changes. */}
      <header className={loaded || notFound ? styles.detailHeader : undefined}>
        <h1
          id="page-title"
          className={loaded || notFound ? styles.title : styles.visuallyHidden}
          aria-live="polite"
        >
          {loaded ? loaded.title : notFound ? 'Incident not found' : 'Incident'}
        </h1>
        {loaded && <IncidentMeta incident={loaded} />}
      </header>
      {incident.isPending ? (
        <LoadingSkeleton what="the incident">
          <IncidentDetailSkeleton />
        </LoadingSkeleton>
      ) : notFound ? (
        <div className={styles.state}>
          <p>It does not exist, or you cannot see it.</p>
        </div>
      ) : incident.isLoadingError ? (
        <LoadFailure
          what="The incident"
          error={incident.error}
          retrying={incident.isFetching}
          onRetry={() => void incident.refetch()}
        />
      ) : (
        <>
          {/* A failed reload keeps the incident and the forms open on it, with what was typed
              there (#276); the panels, such as the classification, wait for the next reload. */}
          {incident.isRefetchError && (
            <RefreshFailure
              what="The incident"
              error={incident.error}
              shownSince={incident.dataUpdatedAt}
              retrying={incident.isFetching}
              onRetry={() => void incident.refetch()}
            />
          )}
          {/* Links lead from one incident to another in this same screen (ADR-0029): the key starts
              each one afresh, without the page of reports or the text typed on the previous one. */}
          <IncidentDetail
            key={incident.data.id}
            incident={incident.data}
            addressCheck={{
              waitEnded: addressWaitEnded,
              checking: incident.isFetching,
              // After a failed read, *Try again* of the notice already reads it again.
              onCheck: incident.isRefetchError ? undefined : () => void incident.refetch(),
            }}
          />
        </>
      )}
    </article>
  );
}

/**
 * What the address offers once the page stopped waiting for it on its own (#436). Without
 * `onCheck`, it only says the address has not arrived: the notice of a failed read offers the
 * same read with *Try again*.
 */
interface AddressCheck {
  waitEnded: boolean;
  checking: boolean;
  onCheck?: () => void;
}

/** What staff look for first, under the title. */
function IncidentMeta({ incident }: { incident: Incident }) {
  return (
    <p className={styles.meta}>
      <StatusBadge status={incident.status} />
      <span className={styles.muted}>
        {incident.priority ? `Priority: ${PRIORITY_LABELS[incident.priority]}` : 'Priority not set'}
      </span>
      <span className={styles.muted}>
        Reported <Instant value={incident.reportedAt} />
      </span>
      <span className={styles.muted}>
        Last change <Instant value={incident.updatedAt} />
      </span>
    </p>
  );
}

function IncidentDetail({
  incident,
  addressCheck,
}: {
  incident: Incident;
  addressCheck: AddressCheck;
}) {
  return (
    <>
      <div className={styles.detail}>
        <IncidentActions incident={incident} />
        <div>
          <ReportPanel incident={incident} />
          <IncidentReports incidentId={incident.id} />
          <PhotoGallery incidentId={incident.id} />
          <LocationPanel location={incident.location} addressCheck={addressCheck} />
          <UrbanContextPanel incidentId={incident.id} />
          <IncidentTimeline incidentId={incident.id} />
        </div>
      </div>
    </>
  );
}

/**
 * The parts of {@link IncidentDetail} that come with the incident, in the same places: the title
 * and status, the actions, the report and the location. The photos and the history load on their
 * own once the incident is there, each with its own loading state.
 */
function IncidentDetailSkeleton() {
  return (
    <>
      <div className={styles.detailHeader}>
        <SkeletonLine width="60%" height="var(--font-size-page-title)" />
        <SkeletonLine width="24em" />
      </div>
      <div className={styles.detail}>
        <div className={`${styles.panel} ${styles.actions}`}>
          <h2 className={styles.panelTitle}>{ACTIONS_TITLE}</h2>
          <SkeletonText widths={['80%', '60%']} />
        </div>
        <div>
          <div className={styles.panel}>
            <h2 className={styles.panelTitle}>{PANEL_TITLES.report}</h2>
            <div className={styles.description}>
              <SkeletonText widths={['100%', '95%', '70%']} />
            </div>
            <FactsSkeleton rows={SKELETON_FACTS.report} />
          </div>
          <div className={styles.panel}>
            <h2 className={styles.panelTitle}>{PANEL_TITLES.location}</h2>
            <FactsSkeleton rows={SKELETON_FACTS.location} />
          </div>
        </div>
      </div>
    </>
  );
}

function FactsSkeleton({ rows }: { rows: number }) {
  return (
    <dl className={styles.facts}>
      {Array.from({ length: rows }, (_, row) => (
        <Fragment key={row}>
          <dt>
            <SkeletonLine width="7em" />
          </dt>
          <dd>
            <SkeletonLine width="60%" />
          </dd>
        </Fragment>
      ))}
    </dl>
  );
}

function ReportPanel({ incident }: { incident: Incident }) {
  return (
    <section className={styles.panel} aria-labelledby="report-title">
      <h2 id="report-title" className={styles.panelTitle}>
        {PANEL_TITLES.report}
      </h2>
      {incident.mergedIntoId && <MergedNotice mergedIntoId={incident.mergedIntoId} />}
      <p className={styles.description}>{incident.description}</p>
      <dl className={styles.facts}>
        <Fact label="Category">
          {incident.category?.name ?? <span className={styles.muted}>Not classified</span>}
        </Fact>
        {incident.priorityReason && (
          <Fact label="Why this priority">{incident.priorityReason}</Fact>
        )}
        {incident.closedAt && (
          <Fact label="Closed">
            <Instant value={incident.closedAt} />
          </Fact>
        )}
      </dl>
    </section>
  );
}

/**
 * A merged incident is final, and its reports are worked on in the incident it joined (ADR-0029):
 * the detail says so first and leads there.
 */
function MergedNotice({ mergedIntoId }: { mergedIntoId: string }) {
  return (
    <p className={styles.mergedNotice}>
      Merged into another incident of the same problem, where its reports are worked on.{' '}
      <Link className={styles.link} to={incidentPath(mergedIntoId)}>
        Open the incident it was merged into
      </Link>
    </p>
  );
}

const COORDINATE = new Intl.NumberFormat('en-GB', {
  minimumFractionDigits: 5,
  maximumFractionDigits: 5,
});

const METRES = new Intl.NumberFormat('en-GB', { maximumFractionDigits: 1 });

function LocationPanel({
  location,
  addressCheck,
}: {
  location: IncidentLocation;
  addressCheck: AddressCheck;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  const checkedByUser = useRef(false);
  const notArrived = location.addressStatus === 'PENDING' && addressCheck.waitEnded;
  const { onCheck } = addressCheck;
  const showsCheck = notArrived && onCheck !== undefined;

  // *Check again* disappears when the address arrives, or when the read fails and the notice
  // offers *Try again*: keep the keyboard on the section.
  useEffect(() => {
    if (!checkedByUser.current || addressCheck.checking) {
      return;
    }
    checkedByUser.current = false;
    if (!showsCheck) {
      heading.current?.focus();
    }
  }, [showsCheck, addressCheck.checking]);

  return (
    <section className={styles.panel} aria-labelledby="location-title">
      <h2 id="location-title" ref={heading} tabIndex={-1} className={styles.panelTitle}>
        {PANEL_TITLES.location}
      </h2>
      <dl className={styles.facts}>
        <Fact label="Address">
          {notArrived ? (
            <AddressNotArrived
              checking={addressCheck.checking}
              onCheck={
                onCheck &&
                (() => {
                  checkedByUser.current = true;
                  onCheck();
                })
              }
            />
          ) : (
            <Address location={location} />
          )}
        </Fact>
        <Fact label="Neighbourhood">
          <Known value={location.neighborhood} />
        </Fact>
        <Fact label="District">
          <Known value={location.district} />
          <SourceLink source={location.districtSource} />
        </Fact>
        <Fact label="Latitude, longitude">
          {COORDINATE.format(location.latitude)}, {COORDINATE.format(location.longitude)}
        </Fact>
        <Fact label="Accuracy">
          <Known
            value={
              location.accuracy === null ? null : `within ${METRES.format(location.accuracy)} m`
            }
          />
        </Fact>
      </dl>
    </section>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </>
  );
}

/**
 * The address resolved from the position after the report (#375), with the attribution its source
 * asks for, or why there is none: pending, outside Málaga or not available.
 */
function Address({ location }: { location: IncidentLocation }) {
  const { text, missing } = addressText(location.address, location.addressStatus);
  if (missing) {
    return <span className={styles.muted}>{text}</span>;
  }
  return (
    <>
      {text}
      <SourceLink source={location.addressSource} />
    </>
  );
}

/**
 * The attribution the licence of a value asks for, linked to its source: the address (#375), and
 * the district and neighbourhood (#59). Nothing while the value has no source.
 */
function SourceLink({ source }: { source: IncidentLocation['addressSource'] }) {
  if (!source) {
    return null;
  }
  return (
    <span className={styles.source}>
      <a className={styles.link} href={source.url} target="_blank" rel="noreferrer">
        {source.attribution}
        <span className={styles.visuallyHidden}> (opens in a new tab)</span>
      </a>
    </span>
  );
}

/**
 * A `PENDING` address the page no longer reads on its own: it says so instead of a progress it does
 * not follow, and, given `onCheck`, checks once more on request, as the weather of the *Context*
 * section does.
 */
function AddressNotArrived({ checking, onCheck }: { checking: boolean; onCheck?: () => void }) {
  return (
    <>
      <span className={styles.muted}>The address has not arrived yet.</span>
      {onCheck && (
        <>
          {' '}
          <Button
            variant="secondary"
            label="Check again"
            loading={checking}
            loadingLabel="Checking…"
            onPress={onCheck}
          />
        </>
      )}
    </>
  );
}

function Known({ value }: { value: string | null }) {
  return value === null ? <span className={styles.muted}>{NOT_AVAILABLE}</span> : <>{value}</>;
}

function Instant({ value }: { value: string }) {
  return <time dateTime={value}>{formatInstant(value)}</time>;
}
