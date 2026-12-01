import { Link } from 'react-router';

import { PATHS } from '../routing/access';
import { NoticePage } from './NoticePage';

export function NotFoundPage() {
  return (
    <NoticePage
      heading="Page not found"
      explanation="There is no screen at this address."
      action={<Link to={PATHS.home}>Go to your home screen</Link>}
    />
  );
}
