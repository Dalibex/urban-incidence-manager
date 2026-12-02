import { Link } from 'react-router';

import { landingPath } from '../routing/access';
import { NO_ACCESS_TITLE } from '../routing/route-title';
import { useSession } from '../session/SessionContext';
import { NoticePage } from './NoticePage';

/** Shown at the address of a screen that the role of the user cannot open. */
export function NoAccessPage() {
  const { user } = useSession();
  return (
    <NoticePage
      heading={NO_ACCESS_TITLE}
      explanation="Your role cannot open this screen."
      action={user && <Link to={landingPath(user.role, user.id)}>Go to your home screen</Link>}
    />
  );
}
