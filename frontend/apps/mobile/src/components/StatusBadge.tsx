import {
  colors,
  fontSizes,
  fontWeights,
  iconSizes,
  spacing,
  STATUS_LABELS,
  statusColor,
  statusIcon,
  type StatusBadgeProps,
} from '@urbanpulse/ui';
import { Feather } from '@expo/vector-icons';
import { StyleSheet, Text, View } from 'react-native';

/**
 * The status by name, with its shared icon in its shared color as a mark: neither the color nor
 * the icon carries the meaning alone.
 */
export function StatusBadge({ status }: StatusBadgeProps) {
  return (
    <View style={styles.badge}>
      <Feather
        testID="status-badge-icon"
        name={statusIcon(status)}
        size={iconSizes.inline}
        color={statusColor(status)}
        // Icons do not follow the system text size by default; this one grows with its label.
        allowFontScaling
        accessible={false}
        importantForAccessibility="no"
      />
      <Text style={styles.label}>{STATUS_LABELS[status]}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  badge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  // The size of the text beside it, such as the date of a report, not the system default of 14.
  label: {
    color: colors.text,
    fontSize: fontSizes.body,
    fontWeight: `${fontWeights.semibold}`,
  },
});
