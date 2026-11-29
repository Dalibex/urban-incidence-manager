import type { ButtonProps } from '@urbanpulse/ui';
import {
  borderWidths,
  colors,
  controlSizes,
  fontSizes,
  fontWeights,
  opacities,
  radii,
  scales,
  spacing,
} from '@urbanpulse/ui';
import { Pressable, StyleSheet, Text, View, type StyleProp, type TextStyle } from 'react-native';

import { useReducedMotion } from './useReducedMotion';

/** Touch target of at least 48 dp, the Android minimum (Apple asks for 44 pt). */
export const MIN_TOUCH_SIZE = controlSizes.touch;

export function Button({
  label,
  onPress,
  variant = 'primary',
  loading = false,
  loadingLabel,
  disabled = false,
  disabledReason,
}: ButtonProps) {
  const reduceMotion = useReducedMotion();
  const unavailable = disabled;
  const reason = disabled && disabledReason ? disabledReason : undefined;
  const labelStyle = [styles.label, unavailable ? styles.onUnavailable : labelStyles[variant]];

  const button = (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={reason}
      accessibilityState={{ disabled: unavailable || loading, busy: loading }}
      disabled={unavailable || loading}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        unavailable
          ? [styles.unavailable, variant === 'secondary' && styles.unavailableEdge]
          : styles[variant],
        pressed && styles.pressedOpacity,
        pressed && !reduceMotion && styles.pressedScale,
      ]}
    >
      {loadingLabel === undefined ? (
        <Text style={labelStyle}>{label}</Text>
      ) : (
        <SwappingLabel
          label={label}
          loadingLabel={loadingLabel}
          loading={loading}
          style={labelStyle}
        />
      )}
    </Pressable>
  );

  if (!reason) {
    return button;
  }
  return (
    <View style={styles.withReason}>
      {button}
      <Text style={styles.reason} accessibilityElementsHidden importantForAccessibility="no">
        {reason}
      </Text>
    </View>
  );
}

interface SwappingLabelProps {
  label: string;
  loadingLabel: string;
  loading: boolean;
  style: StyleProp<TextStyle>;
}

/**
 * Both labels are laid out, the longer one in the flow and the other over it, and only one is
 * visible: the button keeps its size when the action starts and ends.
 */
function SwappingLabel({ label, loadingLabel, loading, style }: SwappingLabelProps) {
  const loadingSizes = loadingLabel.length > label.length;
  return (
    <>
      <Text
        style={[style, loadingSizes && styles.overlay, loading && styles.invisible]}
        accessibilityElementsHidden={loading}
        importantForAccessibility={loading ? 'no-hide-descendants' : 'auto'}
      >
        {label}
      </Text>
      <Text
        style={[style, !loadingSizes && styles.overlay, !loading && styles.invisible]}
        accessibilityElementsHidden={!loading}
        importantForAccessibility={loading ? 'auto' : 'no-hide-descendants'}
      >
        {loadingLabel}
      </Text>
    </>
  );
}

const styles = StyleSheet.create({
  button: {
    minHeight: controlSizes.touch,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: spacing.md,
    borderRadius: radii.control,
  },
  primary: {
    backgroundColor: colors.primary,
  },
  secondary: {
    borderWidth: borderWidths.control,
    borderColor: colors.border,
    backgroundColor: colors.background,
  },
  destructive: {
    backgroundColor: colors.danger,
  },
  link: {
    backgroundColor: 'transparent',
  },
  // A lower opacity would lower the contrast of the label: the disabled look is a pair of its own.
  unavailable: {
    backgroundColor: colors.surface,
  },
  // Without its fill's contrast a disabled secondary button keeps a shape on a surface screen.
  unavailableEdge: {
    borderWidth: borderWidths.control,
    borderColor: colors.line,
  },
  pressedOpacity: {
    opacity: opacities.pressed,
  },
  pressedScale: {
    transform: [{ scale: scales.pressed }],
  },
  label: {
    fontSize: fontSizes.body,
    fontWeight: `${fontWeights.semibold}`,
  },
  overlay: {
    position: 'absolute',
  },
  // Fully transparent is a state, not a design value: it has no token.
  invisible: {
    opacity: 0,
  },
  onUnavailable: {
    color: colors.textMuted,
  },
  withReason: {
    gap: spacing.xs,
  },
  reason: {
    color: colors.textMuted,
    fontSize: fontSizes.small,
  },
});

const labelStyles = StyleSheet.create({
  primary: { color: colors.background },
  secondary: { color: colors.text },
  destructive: { color: colors.background },
  link: { color: colors.primary },
});
