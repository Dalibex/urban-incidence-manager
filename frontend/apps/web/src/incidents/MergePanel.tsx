import type { components } from '@urbanpulse/api-client';
import { addressText, formatInstant } from '@urbanpulse/ui';
import { useId, useState } from 'react';
import { Link } from 'react-router';

import { Button } from '../components/Button';
import { StatusBadge } from '../components/StatusBadge';
import { incidentPath } from '../routing/access';
import { ActionForm, type PanelProps } from './ActionForm';
import { useMergeIncident, useMergeSuggestions } from './incident-queries';
import styles from './IncidentDetail.module.css';

type Suggestion = components['schemas']['MergeSuggestionResponse'];

/** Operators see every incident, so a 404 means it is no longer there (docs/security.md). */
const NOT_FOUND = 'This incident is no longer available. Reload it to check.';

const METRES = new Intl.NumberFormat('en-GB', { maximumFractionDigits: 0 });

/**
 * `REPORTED` or `VALIDATED` to `MERGED`, which is final (ADR-0029, #338): the operator picks one of
 * the incidents the API suggests, the closest first (#337), and writes why both are the same
 * problem. It sends the `version` of both incidents as it read them, so a change of either one
 * meanwhile answers `409` and nothing is merged.
 */
export function MergePanel({ incident, ...callbacks }: PanelProps) {
  const merge = useMergeIncident(incident.id);
  const suggestions = useMergeSuggestions(incident.id, true);
  const [targetId, setTargetId] = useState<string | null>(null);
  // Looked up in the last list read, so a reload after a `409` sends the target's new `version`.
  const target = suggestions.data?.find((suggestion) => suggestion.id === targetId);

  return (
    <ActionForm
      incident={incident}
      title="Merge into another incident"
      lead="When another incident is the same problem, merge this one into it: its reports and their photos move there, and this one becomes Merged, which is final."
      submitLabel="Merge the incident"
      sendingLabel="Merging…"
      variant="secondary"
      fields={(errorOf) => (
        <SuggestionChoice
          suggestions={suggestions.data}
          loading={suggestions.isPending}
          failed={suggestions.isError}
          retrying={suggestions.isFetching}
          onRetry={() => void suggestions.refetch()}
          value={target?.id ?? null}
          onChange={setTargetId}
          error={errorOf('targetIncidentId')}
        />
      )}
      notes={{
        label: 'Why they are the same problem',
        missing: 'Write why both incidents are the same problem.',
      }}
      confirm={{
        title: 'Merge this incident?',
        message: `Merging is final. This incident becomes Merged, and its reports and their photos move to “${target?.title ?? ''}”, where they are worked on. Its citizens who get notifications are told that their report joined another report of the same problem, never your reason.`,
        confirmLabel: 'Merge the incident',
        destructive: true,
      }}
      done="Incident merged: its reports are now in the incident it joined."
      notFound={NOT_FOUND}
      blocked={blockedReason(suggestions.data, suggestions.isPending, target)}
      sending={merge.isPending}
      // `blocked` keeps it from being sent without a target.
      send={(version, reason) =>
        target
          ? merge.mutateAsync({
              version,
              targetIncidentId: target.id,
              targetVersion: target.version,
              reason,
            })
          : Promise.reject(new Error('No incident to merge into was chosen.'))
      }
      {...callbacks}
    />
  );
}

/** Why the merge cannot be sent yet, or nothing once a target is chosen. */
function blockedReason(
  suggestions: Suggestion[] | undefined,
  loading: boolean,
  target: Suggestion | undefined,
): string | undefined {
  if (target) {
    return undefined;
  }
  if (loading) {
    return 'Wait for the incidents nearby to load.';
  }
  if (suggestions === undefined) {
    return 'The incidents nearby could not be loaded.';
  }
  if (suggestions.length === 0) {
    return 'There is no incident nearby to merge it into.';
  }
  return 'Choose the incident to merge it into.';
}

interface SuggestionChoiceProps {
  suggestions: Suggestion[] | undefined;
  loading: boolean;
  failed: boolean;
  retrying: boolean;
  onRetry: () => void;
  value: string | null;
  onChange: (id: string) => void;
  error: string | undefined;
}

/** The suggested incidents as one choice, each with what tells it apart and a link to open it. */
function SuggestionChoice({
  suggestions,
  loading,
  failed,
  retrying,
  onRetry,
  value,
  onChange,
  error,
}: SuggestionChoiceProps) {
  const name = useId();
  const errorId = useId();
  if (loading) {
    return <p className={styles.fieldNote}>Looking for incidents nearby…</p>;
  }
  if (failed || suggestions === undefined) {
    return (
      <div className={styles.formMessage} role="alert">
        <p>The incidents nearby could not be loaded. Try again in a moment.</p>
        <Button
          variant="secondary"
          label="Try again"
          loading={retrying}
          loadingLabel="Loading…"
          onPress={onRetry}
        />
      </div>
    );
  }
  if (suggestions.length === 0) {
    return (
      <p className={styles.fieldNote}>
        No other open incident was reported near this one around the same time.
      </p>
    );
  }
  return (
    <fieldset
      className={styles.suggestions}
      aria-describedby={error ? errorId : undefined}
      aria-invalid={error ? true : undefined}
    >
      <legend className={styles.label}>Incident to merge it into</legend>
      <ul className={styles.suggestionList}>
        {suggestions.map((suggestion) => {
          const address = addressText(suggestion.address, suggestion.addressStatus);
          return (
            <li key={suggestion.id} className={styles.suggestion}>
              <label className={styles.suggestionChoice}>
                <input
                  type="radio"
                  name={name}
                  value={suggestion.id}
                  checked={value === suggestion.id}
                  onChange={() => onChange(suggestion.id)}
                />
                <span>
                  <span className={styles.suggestionTitle}>{suggestion.title}</span>
                  <span className={styles.suggestionFacts}>
                    <StatusBadge status={suggestion.status} />
                    <span>{METRES.format(suggestion.distanceMeters)} m away</span>
                    <span>{suggestion.category?.name ?? 'Not classified'}</span>
                    <span>
                      Reported{' '}
                      <time dateTime={suggestion.reportedAt}>
                        {formatInstant(suggestion.reportedAt)}
                      </time>
                    </span>
                  </span>
                  <span className={address.missing ? styles.muted : undefined}>{address.text}</span>
                </span>
              </label>
              <Link
                className={styles.link}
                to={incidentPath(suggestion.id)}
                target="_blank"
                rel="noreferrer"
              >
                Open
                <span className={styles.visuallyHidden}>
                  {` “${suggestion.title}” (opens in a new tab)`}
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
      <p id={errorId} className={styles.fieldError} aria-live="polite">
        {error}
      </p>
    </fieldset>
  );
}
