import type { LoadFailureProps } from '@urbanpulse/ui';
import { View } from 'react-native';

import { isUnreachable } from '../query-client';
import { screenStyles } from '../screens/styles';
import { Button } from './Button';
import { FormMessage } from './FormMessage';

/** A query that failed, with the reason the user can act on and a way to try again. */
export function LoadFailure({ what, error, retrying, onRetry }: LoadFailureProps) {
  const unreachable = isUnreachable(error);
  return (
    <View style={screenStyles.actions}>
      {/* Announced to screen readers: an alert role alone says nothing in React Native. */}
      <FormMessage
        message={
          unreachable
            ? 'UrbanPulse cannot be reached. Check your connection and try again.'
            : `${what} could not be loaded. Try again in a moment.`
        }
      />
      <Button
        label="Try again"
        loadingLabel="Trying again…"
        onPress={onRetry}
        variant="secondary"
        loading={retrying}
      />
    </View>
  );
}
