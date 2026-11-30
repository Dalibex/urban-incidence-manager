import { useLocation } from 'react-router';

import type { DetailReturn } from '../routing/access';
import { IncidentListPage } from './IncidentListPage';

/**
 * The technician's work queue (#187): the API only lists the incidents actively assigned to them
 * (docs/security.md), so the filters work inside that list and never show anyone else's work.
 */
export function WorkQueuePage() {
  // The detail links back to the queue as the technician left it: same filters, same page.
  const queueReturn: DetailReturn = { from: 'workQueue', search: useLocation().search };
  return (
    <IncidentListPage
      list="workQueue"
      title="Work queue"
      lead="The incidents assigned to you, newest first. Open one to accept or resolve it."
      noIncidents={{
        message: 'No incidents are assigned to you',
        hint: 'An incident appears here as soon as an operator assigns it to you.',
      }}
      detailReturn={queueReturn}
    />
  );
}
