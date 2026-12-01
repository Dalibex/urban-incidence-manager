import type { TextFieldProps } from '@urbanpulse/ui';
import { borderWidths, colors, fontSizes, fontWeights, radii, spacing } from '@urbanpulse/ui';
import { useEffect, useRef, useState, type Ref } from 'react';
import {
  AccessibilityInfo,
  Platform,
  StyleSheet,
  Text,
  TextInput,
  View,
  type TextInputInstance,
  type TextInputProps,
} from 'react-native';

import { MIN_TOUCH_SIZE } from './Button';

/**
 * Text input with a visible label, which screen readers also read as the field's name. A required
 * field says so in its label with a mark and to screen readers, and an error is announced when it
 * appears.
 */
export function TextField({
  label,
  hint,
  error,
  required = false,
  validate,
  onBlur,
  onEndEditing,
  onChangeText,
  ref,
  ...input
}: TextFieldProps & Omit<TextInputProps, 'style'> & { ref?: Ref<TextInputInstance> }) {
  const [validationError, setValidationError] = useState<string | undefined>();
  const typed = useRef(input.value ?? input.defaultValue ?? '');
  const shownError = error ?? validationError;

  useEffect(() => {
    // Android reads the live region of the error. iOS has none, so there the message is announced;
    // announcing it on Android too would make TalkBack read it twice.
    if (shownError && Platform.OS === 'ios') {
      AccessibilityInfo.announceForAccessibility(shownError);
    }
  }, [shownError]);

  const check = (text: string) => {
    if (validate) {
      setValidationError(validate(text));
    }
  };
  // While its message shows, typing checks again only to clear it once it no longer applies (the
  // value is right, or wrong in another way), never to show a new one: that waits for the blur.
  const clearIfOutdated = (text: string) => {
    if (validationError && validate?.(text) !== validationError) {
      setValidationError(undefined);
    }
  };

  return (
    <View style={styles.field}>
      {/* Label and hint are hidden from screen readers: the input already reads both. */}
      <Text style={styles.label} accessibilityElementsHidden importantForAccessibility="no">
        {label}
        {required ? <Text>{' *'}</Text> : null}
      </Text>
      <TextInput
        ref={ref}
        accessibilityLabel={required ? `${label}, required` : label}
        accessibilityHint={[shownError, hint].filter(Boolean).join('. ') || undefined}
        placeholderTextColor={colors.textMuted}
        style={[styles.input, shownError ? styles.invalid : null]}
        {...input}
        onChangeText={(text) => {
          typed.current = text;
          clearIfOutdated(text);
          onChangeText?.(text);
        }}
        onBlur={(event) => {
          check(input.value ?? typed.current);
          onBlur?.(event);
        }}
        onEndEditing={(event) => {
          check(event.nativeEvent.text ?? input.value ?? typed.current);
          onEndEditing?.(event);
        }}
      />
      {shownError ? (
        <Text accessibilityLiveRegion="polite" style={styles.error}>
          {shownError}
        </Text>
      ) : null}
      {hint ? (
        <Text style={styles.hint} accessibilityElementsHidden importantForAccessibility="no">
          {hint}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  field: {
    gap: spacing.xs,
  },
  label: {
    color: colors.text,
    fontSize: fontSizes.body,
    fontWeight: `${fontWeights.semibold}`,
  },
  input: {
    minHeight: MIN_TOUCH_SIZE,
    paddingHorizontal: spacing.sm,
    borderWidth: borderWidths.control,
    borderColor: colors.border,
    borderRadius: radii.control,
    color: colors.text,
    fontSize: fontSizes.body,
  },
  invalid: {
    borderColor: colors.danger,
  },
  hint: {
    color: colors.textMuted,
    fontSize: fontSizes.small,
  },
  error: {
    color: colors.danger,
    fontSize: fontSizes.small,
  },
});
