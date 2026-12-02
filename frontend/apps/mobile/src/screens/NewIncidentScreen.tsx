import type { BottomTabScreenProps } from '@react-navigation/bottom-tabs';
import {
  createIncident,
  listPlaces,
  type ApiFailure,
  type FieldError,
} from '@urbanpulse/api-client';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState, type ComponentRef } from 'react';
import {
  AccessibilityInfo,
  KeyboardAvoidingView,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import {
  borderWidths,
  colors,
  controlSizes,
  fontSizes,
  fontWeights,
  opacities,
  radii,
  spacing,
} from '@urbanpulse/ui';

import { BaseMap } from '../components/BaseMap';
import { Button } from '../components/Button';
import { FormMessage } from '../components/FormMessage';
import { FINDING_POSITION_SHORT, LocationIndicator } from '../components/LocationIndicator';
import { LoadingSkeleton, SkeletonBlock } from '../components/Skeleton';
import { TextField } from '../components/TextField';
import { useIncidentLocation } from '../hooks/useIncidentLocation';
import { isGpsFixOutsideMap, locationToReport, type MapPin } from '../location/report-location';
import { incidentKeys, useCategories } from '../incidents/incident-queries';
import { useReportKey } from '../incidents/report-key';
import type { MainTabsParamList } from '../navigation/MainTabs';
import { ApiCallError } from '../query-client';
import { categoriesMessage, reportIncidentMessage, UNEXPECTED_ERROR } from '../session/messages';
import { useSession } from '../session/SessionContext';
import { screenStyles } from './styles';

type Props = BottomTabScreenProps<MainTabsParamList, 'NewReport'>;

/** Message of the per-field errors that are not shown next to an input (`location.*`). */
const FIELD_BANNER = 'Check the highlighted fields.';

export const SEND_REPORT = 'Send report';
export const SENDING = 'Sending…';
export const PLACE_THE_PIN = 'Move the map to put the pin on the incident.';
export const NEEDS_MAP_OR_GPS = 'The report needs the map or your GPS position.';
export const TITLE_MISSING = 'Enter a title for the incident.';
export const DESCRIPTION_MISSING = 'Enter a description of the incident.';
/** The button says *Send report*, so its result says *sent* (DESIGN.md, *Copy*). */
export const REPORT_SENT = 'Report sent.';
export const WHAT_HAPPENS_NEXT =
  'The city council will review it. You can follow it in My reports and add photos while it waits for review.';

export const MAP_HINT_WITH_GPS = 'The incident will use your GPS position.';
export const MAP_HINT_WITHOUT_GPS =
  'Without the map, the incident needs your GPS position: try again or allow the location.';
export const MAP_HINT_GPS_FAILED =
  'Without the map, the incident needs your GPS position: try again or tap "Use my position".';
export const OUTSIDE_COVERED_AREA =
  'Your position is outside the area the map covers. Move the map to put the pin on the incident.';

/**
 * Main screen for reporting an incident (RF03, RF04). The position is the pin in the centre of the
 * map, which starts on the GPS fix or, without one, on Málaga: a citizen who rejects the location
 * can still report once they move the map to the incident, or search its address to jump there
 * (#179). The reporter is the session's user: the
 * API takes it from the access token, never from the body.
 */
export function NewIncidentScreen({ navigation }: Props) {
  const { api } = useSession();
  const queryClient = useQueryClient();
  const location = useIncidentLocation();
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [categoryId, setCategoryId] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<Readonly<Record<string, string>>>({});
  const [error, setError] = useState<string | null>(null);
  const [pin, setPin] = useState<MapPin | null>(null);
  // The report the API confirmed: the form gives way to what happens next.
  const [sentIncidentId, setSentIncidentId] = useState<string | null>(null);

  const submittingRef = useRef(false);
  // The send button leaves the screen with the form: the focus goes to the result instead.
  const sentMessageRef = useRef<ComponentRef<typeof View>>(null);
  const reportKey = useReportKey();

  const categories = useCategories();

  useEffect(() => {
    if (sentIncidentId !== null && sentMessageRef.current) {
      AccessibilityInfo.sendAccessibilityEvent(sentMessageRef.current, 'focus');
    }
  }, [sentIncidentId]);

  // The listener below calls the `reportAnother` of the latest render, not the one it subscribed
  // with.
  const reportAnotherRef = useRef(reportAnother);
  useEffect(() => {
    reportAnotherRef.current = reportAnother;
  });

  // Coming back to the tab must not show an old "Report sent.": leaving it after a send is the same
  // as "Report another incident". Blur, not focus, so the old result never flashes.
  useEffect(() => {
    if (sentIncidentId === null) {
      return undefined;
    }
    return navigation.addListener('blur', () => reportAnotherRef.current());
  }, [navigation, sentIncidentId]);

  const reportedLocation = locationToReport(location.gpsFix, pin);
  const fromGps = location.gpsFix !== null && (pin === null || pin.source === 'gpsFix');
  const fixOutsideMap = isGpsFixOutsideMap(location.gpsFix, pin);
  // The fix being read may still recentre the map: the first one, unless the citizen already placed
  // the pin, and the one of "Use my position". Waiting for it keeps a report from leaving with a pin
  // that is about to move; a pin the citizen placed no longer waits for the first fix, and the
  // location indicator says so instead of "Finding your position…".
  // Without a pin the map is not on screen (loading, failed or not configured): "move the map"
  // would point to nothing, and its notice says what to do.
  const fixMayMovePin =
    location.isLoading &&
    (pin?.source !== 'citizen' || location.locationRequest > (pin.placedAtRequest ?? 0));
  const cannotSendReason = fixMayMovePin
    ? FINDING_POSITION_SHORT
    : reportedLocation !== null
      ? undefined
      : pin === null
        ? NEEDS_MAP_OR_GPS
        : PLACE_THE_PIN;

  async function submit() {
    // Guards the button too: `isSubmitting` plus a tap before the state settles would send it twice.
    if (isSubmitting || reportedLocation === null) {
      return;
    }
    if (submittingRef.current) {
      return;
    }
    // Every missing field at once, so the citizen does not find them one send at a time.
    const missing: Record<string, string> = {};
    const titleProblem = requiredTitle(title);
    const descriptionProblem = requiredDescription(description);
    if (titleProblem) {
      missing.title = titleProblem;
    }
    if (descriptionProblem) {
      missing.description = descriptionProblem;
    }
    if (titleProblem || descriptionProblem) {
      setFieldErrors(missing);
      setError(FIELD_BANNER);
      return;
    }
    submittingRef.current = true;
    setIsSubmitting(true);
    setFieldErrors({});
    setError(null);
    try {
      const report = {
        title: title.trim(),
        description: description.trim(),
        ...(categoryId !== null ? { categoryId } : {}),
        location: reportedLocation,
      };
      // A retry after a lost answer sends the same key, so the API does not save it twice (#289).
      const result = await createIncident(api, report, reportKey.keyFor(report));
      if (!result.ok) {
        showProblems(result.failure, result.fieldErrors);
        return;
      }
      reportKey.forget();
      // The new report must show in "My reports" without waiting for the cache to go stale.
      void queryClient.invalidateQueries({ queryKey: incidentKeys.all });
      setTitle('');
      setDescription('');
      setCategoryId(null);
      // Photos go after the report, never with it: a failed upload cannot lose the report (#44).
      setSentIncidentId(result.data.id);
    } catch (unexpected) {
      // A bug, not a user mistake: log it and let the user retry.
      console.error(unexpected);
      setError(UNEXPECTED_ERROR);
    } finally {
      submittingRef.current = false;
      setIsSubmitting(false);
    }
  }

  function showProblems(failure: ApiFailure, invalidFields: readonly FieldError[]) {
    if (invalidFields.length === 0) {
      setError(reportIncidentMessage(failure));
      return;
    }
    const messages: Record<string, string> = {};
    const locationMessages: string[] = [];
    for (const { field, message } of invalidFields) {
      if (field.startsWith('location.')) {
        locationMessages.push(message);
      } else {
        messages[field] = message;
      }
    }
    setFieldErrors(messages);
    setError(
      locationMessages.length > 0
        ? `Check the location: ${locationMessages.join(' ')}`
        : FIELD_BANNER,
    );
  }

  /**
   * An edit drops the error the form gave that field once it no longer applies (the value is right,
   * or wrong in another way), as `TextField` does with its own; a new one waits until the field is
   * left (DESIGN.md, `TextField`). With no field error left, the banner that pointed to them goes
   * too.
   */
  function clearOutdatedError(field: string, problemNow: string | undefined) {
    const shown = fieldErrors[field];
    if (shown === undefined || problemNow === shown) {
      return;
    }
    const remaining = Object.fromEntries(
      Object.entries(fieldErrors).filter(([name]) => name !== field),
    );
    setFieldErrors(remaining);
    if (Object.keys(remaining).length === 0 && error === FIELD_BANNER) {
      setError(null);
    }
  }

  function reportAnother() {
    setSentIncidentId(null);
    setFieldErrors({});
    setError(null);
    // The map mounts again and places the pin once it loads; the last report's pin is not this one.
    setPin(null);
    // The last fix may be minutes old: the new report reads the position again rather than show it
    // as current (AGENTS.md section 3). Send waits for it, and a pin the citizen places meanwhile
    // stays theirs (#434). Without the permission there is nothing to read.
    if (!location.permissionDenied) {
      void location.refreshLocation();
    }
  }

  if (sentIncidentId !== null) {
    const incidentId = sentIncidentId;
    return (
      <ScrollView style={screenStyles.flex} contentContainerStyle={screenStyles.form}>
        <Text style={screenStyles.title}>Report an incident</Text>
        <View ref={sentMessageRef} accessible>
          <FormMessage message={REPORT_SENT} tone="success" />
        </View>
        <Text style={screenStyles.body}>{WHAT_HAPPENS_NEXT}</Text>
        <View style={styles.actions}>
          <Button
            label="Add photos"
            onPress={() =>
              navigation.navigate('MyReports', {
                screen: 'AddPhotos',
                params: { incidentId },
                // The list stays below, so going back from the photos shows the new report.
                initial: false,
              })
            }
          />
          <Button
            label="See my reports"
            variant="secondary"
            onPress={() => navigation.navigate('MyReports')}
          />
          <Button label="Report another incident" variant="link" onPress={reportAnother} />
        </View>
      </ScrollView>
    );
  }

  return (
    // Padding on Android too: it draws edge to edge, so the keyboard would cover the footer (#386).
    <KeyboardAvoidingView style={screenStyles.flex} behavior="padding">
      <ScrollView contentContainerStyle={screenStyles.form} keyboardShouldPersistTaps="handled">
        <Text style={screenStyles.title}>Report an incident</Text>

        <BaseMap
          gpsFix={location.gpsFix}
          gpsFixRequest={location.gpsFixRequest}
          locationRequest={location.locationRequest}
          onPinChange={setPin}
          unavailableHint={mapHint(location.gpsFix !== null, location.permissionDenied)}
          searchPlaces={(query) => listPlaces(api, query)}
        />

        <LocationIndicator
          location={reportedLocation}
          fromGps={fromGps}
          isLoading={fixMayMovePin}
          error={location.error ?? (fixOutsideMap ? OUTSIDE_COVERED_AREA : null)}
          permissionDenied={location.permissionDenied}
          onUseMyPosition={() => void location.refreshLocation()}
          onOpenSettings={() => void location.openSettings()}
        />

        <FormMessage message={error} tone="error" />

        <TextField
          label="Title"
          required
          value={title}
          onChangeText={(text) => {
            setTitle(text);
            clearOutdatedError('title', requiredTitle(text));
          }}
          error={fieldErrors.title}
          validate={requiredTitle}
          placeholder="Short summary"
          maxLength={120}
        />

        {/* No fixed height: the field grows with its text and with the system text size. */}
        <TextField
          label="Description"
          required
          multiline
          textAlignVertical="top"
          value={description}
          onChangeText={(text) => {
            setDescription(text);
            clearOutdatedError('description', requiredDescription(text));
          }}
          error={fieldErrors.description}
          validate={requiredDescription}
          placeholder="What happens and where"
          maxLength={2000}
        />

        <View style={styles.field}>
          {/* Left readable: iOS may not read the name of a group that is not an element itself. */}
          <Text style={styles.label}>Category (optional)</Text>
          {/* Loaded categories stay on screen when a later refresh fails. */}
          {categories.isPending ? (
            // Holds the height of a row of chips while the skeleton waits to show.
            <View style={styles.chipRowPlaceholder}>
              <LoadingSkeleton what="the categories">
                <SkeletonBlock height={controlSizes.touch} />
              </LoadingSkeleton>
            </View>
          ) : categories.data === undefined ? (
            <View style={styles.field}>
              <FormMessage
                message={
                  categories.error instanceof ApiCallError
                    ? categoriesMessage(categories.error.failure)
                    : UNEXPECTED_ERROR
                }
              />
              <Button
                label="Try again"
                loadingLabel="Trying again…"
                variant="secondary"
                loading={categories.isFetching}
                onPress={() => void categories.refetch()}
              />
            </View>
          ) : (
            // The chips wrap instead of scrolling sideways, so every category shows at a large
            // text size.
            <View
              accessibilityRole="radiogroup"
              accessibilityLabel="Category, optional"
              style={styles.chipRow}
            >
              <CategoryChip
                name="None"
                checked={categoryId === null}
                onPress={() => setCategoryId(null)}
              />
              {categories.data.map((category) => (
                <CategoryChip
                  key={category.id}
                  name={category.name}
                  checked={categoryId === category.id}
                  onPress={() => setCategoryId(category.id)}
                />
              ))}
            </View>
          )}
          <FormMessage message={fieldErrors.categoryId ?? null} />
        </View>
      </ScrollView>

      {/* Outside the scroll, so the one action stays where the thumb reaches it. */}
      <View style={styles.footer}>
        <Button
          label={SEND_REPORT}
          loadingLabel={SENDING}
          loading={isSubmitting}
          onPress={submit}
          disabled={cannotSendReason !== undefined}
          disabledReason={cannotSendReason}
        />
      </View>
    </KeyboardAvoidingView>
  );
}

interface CategoryChipProps {
  name: string;
  checked: boolean;
  onPress: () => void;
}

function CategoryChip({ name, checked, onPress }: CategoryChipProps) {
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityLabel={name}
      accessibilityState={{ checked }}
      onPress={onPress}
      style={({ pressed }) => [
        styles.chip,
        checked && styles.chipChecked,
        pressed && styles.pressed,
      ]}
    >
      <Text style={[styles.chipLabel, checked && styles.chipLabelChecked]}>{name}</Text>
    </Pressable>
  );
}

function requiredTitle(value: string): string | undefined {
  return value.trim().length === 0 ? TITLE_MISSING : undefined;
}

function requiredDescription(value: string): string | undefined {
  return value.trim().length === 0 ? DESCRIPTION_MISSING : undefined;
}

/** What the form can still do when the map is not on screen. */
function mapHint(hasGpsFix: boolean, permissionDenied: boolean): string {
  if (hasGpsFix) {
    return MAP_HINT_WITH_GPS;
  }
  // With the location allowed, the GPS failed or took too long: asking to allow it would mislead.
  return permissionDenied ? MAP_HINT_WITHOUT_GPS : MAP_HINT_GPS_FAILED;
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
  chipRowPlaceholder: {
    minHeight: controlSizes.touch,
  },
  chipRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
  },
  chip: {
    minHeight: controlSizes.touch,
    justifyContent: 'center',
    paddingHorizontal: spacing.md,
    borderRadius: radii.pill,
    borderWidth: borderWidths.control,
    borderColor: colors.border,
    backgroundColor: colors.background,
  },
  chipChecked: {
    borderColor: colors.primary,
    backgroundColor: colors.primary,
  },
  pressed: {
    opacity: opacities.pressed,
  },
  chipLabel: {
    color: colors.text,
    fontSize: fontSizes.body,
  },
  chipLabelChecked: {
    color: colors.background,
    fontWeight: `${fontWeights.semibold}`,
  },
  // A hairline, not a shadow, sets the action apart from the form that scrolls under it.
  footer: {
    padding: spacing.md,
    borderTopWidth: borderWidths.hairline,
    borderTopColor: colors.line,
    backgroundColor: colors.background,
  },
  actions: {
    gap: spacing.sm,
  },
});
