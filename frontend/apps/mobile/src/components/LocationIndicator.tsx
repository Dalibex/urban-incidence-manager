import { colors, fontSizes, spacing } from '@urbanpulse/ui';
import { StyleSheet, Text, View } from 'react-native';

import type { ReportedLocation } from '../location/report-location';
import { Button } from './Button';
import { FormMessage } from './FormMessage';

export const PLACED_BY_HAND = 'You placed the pin on the map.';

/**
 * Why the phone asks for the location as the tab opens: Android's permission dialog gives no
 * reason of its own.
 */
export const FINDING_POSITION =
  'Finding your position to put the pin on the incident. UrbanPulse uses your location only for this report.';

export const USE_MY_POSITION = 'Use my position';
export const FINDING_POSITION_SHORT = 'Finding your position…';

const MOVE_IF_ELSEWHERE = 'Move the map if the incident is somewhere else.';

export interface LocationIndicatorProps {
  /** What the report will send; `null` when there is nothing to send yet. */
  location: ReportedLocation | null;
  /** True when the location comes from the GPS fix, false when the citizen chose it. */
  fromGps: boolean;
  isLoading: boolean;
  error: string | null;
  permissionDenied: boolean;
  onUseMyPosition: () => void;
  onOpenSettings: () => void;
}

/** Says where the position of the report comes from, and how to use the GPS when it is off. */
export function LocationIndicator({
  location,
  fromGps,
  isLoading,
  error,
  permissionDenied,
  onUseMyPosition,
  onOpenSettings,
}: LocationIndicatorProps) {
  if (isLoading) {
    // The same button as when the read ends, in its loading state, so nothing jumps.
    return (
      <View style={styles.block}>
        <Text style={styles.text}>{FINDING_POSITION}</Text>
        <Button
          label={USE_MY_POSITION}
          loadingLabel={FINDING_POSITION_SHORT}
          loading
          variant="secondary"
          onPress={onUseMyPosition}
        />
      </View>
    );
  }

  return (
    <View style={styles.block}>
      {location !== null ? (
        <Text style={styles.text}>{fromGps ? gpsLine(location.accuracy) : PLACED_BY_HAND}</Text>
      ) : null}
      <FormMessage message={error} tone="info" />
      {permissionDenied ? (
        <>
          <FormMessage
            message="To start from your position, allow the location in the device settings."
            tone="info"
          />
          <Button label="Open settings" variant="secondary" onPress={onOpenSettings} />
        </>
      ) : (
        // With its loading label, so it keeps the size it has while the position is read.
        <Button
          label={USE_MY_POSITION}
          loadingLabel={FINDING_POSITION_SHORT}
          loading={false}
          variant="secondary"
          onPress={onUseMyPosition}
        />
      )}
    </View>
  );
}

/** An accuracy the phone did not give is said in words, never as a value (AGENTS.md section 3). */
function gpsLine(accuracy: number | undefined): string {
  if (accuracy === undefined) {
    return `The pin is on your GPS position; the phone did not say how accurate it is. ${MOVE_IF_ELSEWHERE}`;
  }
  return `The pin is on your GPS position, accurate to about ${Math.round(accuracy)} m. ${MOVE_IF_ELSEWHERE}`;
}

const styles = StyleSheet.create({
  block: {
    gap: spacing.sm,
  },
  text: {
    color: colors.text,
    fontSize: fontSizes.body,
  },
});
