import type { FormMessageProps } from '@urbanpulse/ui';
import { colors, fontSizes, spacing } from '@urbanpulse/ui';
import { Ionicons } from '@expo/vector-icons';
import { useEffect } from 'react';
import { AccessibilityInfo, StyleSheet, Text, View } from 'react-native';

/** The shape of each tone, so none is told by color alone; the text carries the meaning. */
const ICONS = {
  error: 'alert-circle',
  info: 'information-circle',
  success: 'checkmark-circle',
} as const;

/**
 * Message above a form. Android announces it through the live region; iOS has no live regions, so
 * the message is also announced when it changes.
 */
export function FormMessage({ message, tone = 'error' }: FormMessageProps) {
  useEffect(() => {
    if (message) {
      AccessibilityInfo.announceForAccessibility(message);
    }
  }, [message]);

  if (!message) {
    return null;
  }
  return (
    <View style={styles.row}>
      <Ionicons
        testID="form-message-icon"
        name={ICONS[tone]}
        size={fontSizes.body}
        color={toneColors[tone].color}
        accessible={false}
        importantForAccessibility="no"
      />
      <Text
        accessibilityRole="alert"
        accessibilityLiveRegion="polite"
        style={[styles.message, toneColors[tone]]}
      >
        {message}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.xs,
  },
  message: {
    flexShrink: 1,
    fontSize: fontSizes.body,
  },
});

const toneColors = StyleSheet.create({
  error: { color: colors.danger },
  info: { color: colors.text },
  success: { color: colors.success },
});
