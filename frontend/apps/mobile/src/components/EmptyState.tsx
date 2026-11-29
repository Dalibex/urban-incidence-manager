import type { EmptyStateProps } from '@urbanpulse/ui';
import { colors, fontSizes, fontWeights, spacing } from '@urbanpulse/ui';
import { StyleSheet, Text, View } from 'react-native';

import { Button } from './Button';

/** What is missing, why, and the next step. The text follows the system text size. */
export function EmptyState({ title, description, action }: EmptyStateProps) {
  return (
    <View style={styles.container}>
      <Text style={styles.title}>{title}</Text>
      {description ? <Text style={styles.description}>{description}</Text> : null}
      {action ? <Button label={action.label} onPress={action.onPress} variant="secondary" /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    gap: spacing.sm,
    padding: spacing.md,
  },
  title: {
    color: colors.text,
    fontSize: fontSizes.title,
    fontWeight: `${fontWeights.semibold}`,
  },
  description: {
    color: colors.textMuted,
    fontSize: fontSizes.body,
  },
});
