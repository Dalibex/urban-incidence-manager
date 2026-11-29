import type { FormMessageProps } from '@urbanpulse/ui';
import { useEffect, useState } from 'react';

import { FormMessage } from '../components/FormMessage';

/**
 * A {@link FormMessage} that is already known when its screen opens, such as *Your session has
 * expired*. A polite region that mounts already filled is often not read, so it mounts empty and the
 * message is set on the next frame, once screen readers have the empty region in their tree.
 */
export function AnnouncedMessage({ message, tone }: FormMessageProps) {
  const [shown, setShown] = useState<FormMessageProps['message']>(null);
  useEffect(() => {
    const frame = requestAnimationFrame(() => setShown(message));
    return () => cancelAnimationFrame(frame);
  }, [message]);
  return <FormMessage message={shown} tone={tone} />;
}
