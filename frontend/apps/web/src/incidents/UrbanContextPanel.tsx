import type { components } from '@urbanpulse/api-client';
import { formatInstant, NOT_AVAILABLE } from '@urbanpulse/ui';
import { Fragment, useEffect, useRef } from 'react';

import { Button } from '../components/Button';
import { ApiCallError } from '../query-client';
import { useIncidentUrbanContext } from './incident-queries';
import styles from './IncidentDetail.module.css';
import { WEATHER_LABELS } from './labels';
import { LoadFailure, RefreshFailure } from '../components/LoadFailure';
import { LoadingSkeleton, SkeletonLine } from '../components/LoadingSkeleton';

type UrbanContext = components['schemas']['UrbanContextResponse'];
type WeatherContext = components['schemas']['WeatherContext'];

/**
 * The context of an incident: the weather at its position when it was reported, from Open-Meteo
 * (#308, ADR-0018). Each status says what it is, so an unknown weather never looks like a value.
 *
 * The state lives in one status region that stays mounted, so a screen reader hears when the
 * weather arrives or the wait ends; a region inserted with its text already in it is often not read.
 * The region holds one sentence: Narrator read a list in it without its values (#309, T21), so the
 * visible list of the weather sits after the region.
 *
 * The weather that was read stays on screen when a later read fails (#437), with the notice of the
 * failed refresh above it and the date it was recorded. A context that only said it was pending,
 * or that never loaded, has no weather to keep, so it shows the full failure.
 */
export function UrbanContextPanel({ incidentId }: { incidentId: string }) {
  const { context, stoppedWaiting } = useIncidentUrbanContext(incidentId);
  const heading = useRef<HTMLHeadingElement>(null);
  const checkedByUser = useRef(false);
  const retriedByUser = useRef(false);
  const failed = context.isError && !isRefused(context.error);
  // After a failed read only the weather that was read stays: a pending state is not worth keeping,
  // and a 403 or 404 means the user can no longer see the incident, so nothing stays.
  const keeps = !context.isError || (!isRefused(context.error) && context.data?.weather != null);
  const data = keeps ? context.data : undefined;
  const weather = data?.weather ?? null;

  // *Check again* disappears when the weather arrives: keep the keyboard on the section.
  useEffect(() => {
    if (!checkedByUser.current || context.isFetching) {
      return;
    }
    checkedByUser.current = false;
    if (!stoppedWaiting) {
      heading.current?.focus();
    }
  }, [stoppedWaiting, context.isFetching]);

  // *Try again* disappears when the read works: keep the keyboard on the section.
  useEffect(() => {
    if (!retriedByUser.current || context.isFetching) {
      return;
    }
    retriedByUser.current = false;
    if (!failed) {
      heading.current?.focus();
    }
  }, [failed, context.isFetching]);

  function retry() {
    retriedByUser.current = true;
    void context.refetch();
  }

  return (
    <section className={styles.panel} aria-labelledby="context-title">
      <h2 id="context-title" ref={heading} tabIndex={-1} className={styles.panelTitle}>
        Context
      </h2>
      <div role="status">
        {data ? (
          <ContextState
            context={data}
            stoppedWaiting={stoppedWaiting}
            checking={context.isFetching}
            onCheck={() => {
              checkedByUser.current = true;
              void context.refetch();
            }}
          />
        ) : (
          // A 403 or 404: asking again gives the same answer, so there is nothing to retry.
          context.isError &&
          !failed && <p className={styles.muted}>The weather is not available for this incident.</p>
        )}
      </div>
      {context.isPending && (
        <LoadingSkeleton what="the weather">
          <WeatherSkeleton />
        </LoadingSkeleton>
      )}
      {failed && data && (
        <RefreshFailure
          what="The weather"
          error={context.error}
          shownSince={context.dataUpdatedAt}
          retrying={context.isFetching}
          onRetry={retry}
        />
      )}
      {weather && <Weather weather={weather} capturedAt={data?.capturedAt ?? null} />}
      {failed && !data && (
        <LoadFailure
          what="The weather"
          error={context.error}
          retrying={context.isFetching}
          onRetry={retry}
        />
      )}
    </section>
  );
}

interface ContextStateProps {
  context: UrbanContext;
  stoppedWaiting: boolean;
  checking: boolean;
  onCheck: () => void;
}

function ContextState({ context, stoppedWaiting, checking, onCheck }: ContextStateProps) {
  if (context.weather) {
    // Only for a screen reader: the same facts are shown after the region.
    return (
      <p className={styles.visuallyHidden}>
        {weatherAnnouncement(context.weather, context.capturedAt)}
      </p>
    );
  }
  switch (context.status) {
    case 'PENDING':
      return stoppedWaiting ? (
        <div className={styles.state}>
          <p>The weather has not arrived yet.</p>
          <Button
            variant="secondary"
            label="Check again"
            loading={checking}
            loadingLabel="Checking…"
            onPress={onCheck}
          />
        </div>
      ) : (
        <p className={styles.muted}>Getting the weather… It usually takes up to 45 minutes.</p>
      );
    case 'ERROR':
      return (
        <p className={styles.muted}>
          Weather not available: the weather service could not answer for this incident.
        </p>
      );
    default:
      // UNAVAILABLE, or PARTIAL without the weather: there is no weather for this report.
      return (
        <p className={styles.muted}>
          Weather not available: there is no weather for the time this incident was reported.
        </p>
      );
  }
}

/** A condition added to the API before this app knows it is not left blank. */
function weatherLabel(weather: WeatherContext): string {
  return WEATHER_LABELS[weather.condition] ?? NOT_AVAILABLE;
}

/** The shape of the weather: its value and the date it was recorded. */
function WeatherSkeleton() {
  return (
    <dl className={styles.facts}>
      {['Weather', 'Recorded'].map((fact) => (
        <Fragment key={fact}>
          <dt>
            <SkeletonLine width="6em" />
          </dt>
          <dd>
            <SkeletonLine width="50%" />
          </dd>
        </Fragment>
      ))}
    </dl>
  );
}

function weatherAnnouncement(weather: WeatherContext, capturedAt: string | null): string {
  const recorded = capturedAt ? `, recorded ${formatInstant(capturedAt)}` : '';
  return `Weather: ${weatherLabel(weather)}${recorded}.`;
}

function Weather({ weather, capturedAt }: { weather: WeatherContext; capturedAt: string | null }) {
  return (
    <>
      <dl className={styles.facts}>
        <dt>Weather</dt>
        <dd>{weatherLabel(weather)}</dd>
        {capturedAt && (
          <>
            <dt>Recorded</dt>
            <dd>
              <time dateTime={capturedAt}>{formatInstant(capturedAt)}</time>
            </dd>
          </>
        )}
      </dl>
      <p className={styles.attribution}>
        <a className={styles.link} href={weather.source.url} target="_blank" rel="noreferrer">
          {weather.source.attribution}
          <span className={styles.visuallyHidden}> (opens in a new tab)</span>
        </a>
      </p>
    </>
  );
}

function isRefused(error: unknown): boolean {
  return (
    error instanceof ApiCallError &&
    error.failure.kind === 'problem' &&
    (error.failure.status === 403 || error.failure.status === 404)
  );
}
