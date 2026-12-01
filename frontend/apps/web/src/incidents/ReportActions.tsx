import { ActionForm, type PanelProps } from './ActionForm';
import {
  useRejectIncident,
  useRequestIncidentInformation,
  useValidateIncident,
} from './incident-queries';

/** Operators see every incident, so a 404 means it is no longer there (docs/security.md). */
const NOT_FOUND = 'This incident is no longer available. Reload it to check.';

/**
 * `REPORTED` to `VALIDATED` (#189, ADR-0020). The API needs the category and the priority first,
 * which the operator sets with the classification above, so the button waits for them.
 */
export function ValidatePanel({ incident, ...callbacks }: PanelProps) {
  const validate = useValidateIncident(incident.id);
  const classified = incident.category != null && incident.priority != null;
  return (
    <ActionForm
      incident={incident}
      title="Validate"
      lead="Validate it when it is a real incident the city council handles, so it can be assigned. The citizen sees it as validated."
      submitLabel="Validate the incident"
      sendingLabel="Validating…"
      variant="primary"
      done="Incident validated: it can be assigned now."
      notFound={NOT_FOUND}
      blocked={
        classified
          ? undefined
          : 'Set its category and priority in Classification and save them first.'
      }
      sending={validate.isPending}
      send={(version) => validate.mutateAsync({ version })}
      {...callbacks}
    />
  );
}

/**
 * Asks the citizen for more information (#189, ADR-0020). The incident stays `REPORTED`, so this
 * form stays too, empty, for another request.
 */
export function RequestInformationPanel({ incident, ...callbacks }: PanelProps) {
  const request = useRequestIncidentInformation(incident.id);
  return (
    <ActionForm
      incident={incident}
      title="Request information"
      lead="Ask the citizen for what you need to decide. They see your message in the history of their report; it stays reported."
      submitLabel="Send the request"
      sendingLabel="Sending…"
      variant="secondary"
      done="Request sent: the citizen sees it in the history."
      notFound={NOT_FOUND}
      notes={{ label: 'Message to the citizen', missing: 'Write what you need to know.' }}
      sending={request.isPending}
      send={(version, message) => request.mutateAsync({ version, reason: message })}
      {...callbacks}
    />
  );
}

/**
 * `REPORTED` to `REJECTED`, which is final, with the reason the citizen sees (#189, ADR-0020). It
 * needs no classification, so a report that is not an incident is rejected straight away.
 */
export function RejectPanel({ incident, ...callbacks }: PanelProps) {
  const reject = useRejectIncident(incident.id);
  return (
    <ActionForm
      incident={incident}
      title="Reject"
      lead="Reject it when it is not an incident the city council handles. Rejecting is final, and the citizen sees your reason, so do not write internal data in it."
      submitLabel="Reject the incident"
      sendingLabel="Rejecting…"
      variant="destructive"
      done="Incident rejected."
      notFound={NOT_FOUND}
      notes={{ label: 'Reason for the citizen', missing: 'Write why it is rejected.' }}
      confirm={{
        title: 'Reject this incident?',
        message: 'Rejecting is final: it cannot be reopened, and the citizen sees your reason.',
        confirmLabel: 'Reject the incident',
        destructive: true,
      }}
      sending={reject.isPending}
      send={(version, reason) => reject.mutateAsync({ version, reason })}
      {...callbacks}
    />
  );
}
