import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useQueryClient } from '@tanstack/react-query';
import type { components } from '@urbanpulse/api-client';
import {
  addressText,
  buildTimeline,
  CITY_COUNCIL,
  colors,
  fontSizes,
  fontWeights,
  formatInstant,
  iconSizes,
  NOT_AVAILABLE,
  radii,
  spacing,
  statusColor,
  statusIcon,
  type StatusTimelineEntry,
} from '@urbanpulse/ui';
import { Feather } from '@expo/vector-icons';
import { useEffect, useState, type ReactNode } from 'react';
import {
  AccessibilityInfo,
  ActivityIndicator,
  Image,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import { Button } from '../components/Button';
import { EmptyState } from '../components/EmptyState';
import { FormMessage } from '../components/FormMessage';
import { LoadFailure } from '../components/LoadFailure';
import { LoadingSkeleton, SkeletonBlock } from '../components/Skeleton';
import { StatusBadge } from '../components/StatusBadge';
import {
  reportKeys,
  refetchFailedPhotos,
  useAttachmentContent,
  useReportAttachments,
  useReportDetail,
  useReportHistory,
} from '../incidents/report-queries';
import type { MyReportsStackParamList } from '../navigation/MyReportsStack';
import { isNotFound, isUnreachable } from '../query-client';
import { screenStyles } from './styles';

type Props = NativeStackScreenProps<MyReportsStackParamList, 'ReportDetail'>;

type Report = components['schemas']['ReportResponse'];
type StatusChange = components['schemas']['StatusChangeResponse'];

const NOT_FOUND_TITLE = 'This report was not found';

/** The sections of the report, also drawn by its skeleton. */
const SECTIONS = { details: 'Details', location: 'Location' } as const;

/**
 * The fields every report has in each section, drawn while it loads: never a count to read.
 * Details: category, reported on and updated on. Location: the five of {@link ReportData}.
 */
const SKELETON_FIELDS: Record<keyof typeof SECTIONS, number> = { details: 3, location: 5 };

/**
 * One of the citizen's reports: what they sent, and the status of the incident it belongs to now
 * and what has happened to it (RF06, ADR-0029). After an operator merges it into another report of
 * the same problem, it shows the status of that incident, and its timeline says it was joined.
 */
export function ReportDetailScreen({ navigation, route }: Props) {
  const { reportId } = route.params;
  const { report, addressWaitEnded } = useReportDetail(reportId);
  const history = useReportHistory(reportId);
  const photos = useReportAttachments(reportId);
  const queryClient = useQueryClient();
  const [pulling, setPulling] = useState(false);
  const notFound = isNotFound(report.error);

  // `EmptyState` is no live region, so the screen says what the empty state shows.
  useEffect(() => {
    if (notFound) {
      AccessibilityInfo.announceForAccessibility(NOT_FOUND_TITLE);
    }
  }, [notFound]);

  async function refresh() {
    setPulling(true);
    try {
      // The list too, so going back does not show an older status than this detail.
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: reportKeys.all }),
        refetchFailedPhotos(queryClient),
      ]);
    } finally {
      setPulling(false);
    }
  }

  if (report.isPending) {
    return (
      <View style={[screenStyles.flex, styles.skeletonScreen]}>
        <LoadingSkeleton what="the report">
          <ReportDataSkeleton />
        </LoadingSkeleton>
      </View>
    );
  }
  // A failed refresh keeps the report on screen with a notice; only a 404 hides what was loaded.
  if (report.isLoadingError || notFound) {
    return (
      // `EmptyState` brings its own padding.
      <View style={notFound ? screenStyles.flex : screenStyles.screen}>
        {notFound ? (
          // The API answers 404 for someone else's report too, so the text cannot say which.
          <EmptyState
            title={NOT_FOUND_TITLE}
            description="It may have been removed, or it is not one of yours."
            // `popTo` adds the list when the detail is opened without it under, as a notification
            // tap will (#373).
            action={{ label: 'Back to my reports', onPress: () => navigation.popTo('ReportList') }}
          />
        ) : (
          <LoadFailure
            what="The report"
            error={report.error}
            retrying={report.isFetching}
            onRetry={() => void report.refetch()}
          />
        )}
      </View>
    );
  }

  const failedRefetches = [report, history, photos].filter((query) => query.isRefetchError);

  return (
    <ScrollView
      testID="report-detail"
      style={screenStyles.flex}
      contentContainerStyle={styles.content}
      refreshControl={
        <RefreshControl
          refreshing={pulling}
          onRefresh={refresh}
          colors={[colors.primary]}
          tintColor={colors.primary}
        />
      }
    >
      {failedRefetches.length > 0 && (
        <FormMessage message={refetchFailedMessage(failedRefetches)} />
      )}
      <ReportData report={report.data} addressWaitEnded={addressWaitEnded} />
      {/* The API lets the reporter add photos only while its incident waits for review (#44). */}
      {report.data.incident.status === 'REPORTED' && (
        <Button
          label="Add photos"
          variant="secondary"
          onPress={() => navigation.navigate('AddPhotos', { reportId })}
        />
      )}
      <Photos photos={photos} />
      <Section title="History">
        {history.isPending ? (
          <LoadingSkeleton what="the history">
            <TimelineSkeleton />
          </LoadingSkeleton>
        ) : history.isLoadingError ? (
          <LoadFailure
            what="The history"
            error={history.error}
            retrying={history.isFetching}
            onRetry={() => void history.refetch()}
          />
        ) : (
          <Timeline changes={history.data} />
        )}
      </Section>
    </ScrollView>
  );
}

type Attachment = components['schemas']['AttachmentResponse'];

/**
 * The photos the citizen uploaded (#279). With none there is no section, and a list that fails
 * leaves the rest of the report on screen. Each photo loads on its own, so one that fails leaves
 * the others.
 */
function Photos({ photos }: { photos: ReturnType<typeof useReportAttachments> }) {
  // Nothing while the list loads: a header that vanishes for a report without photos moves the
  // rest of the screen.
  if (photos.isPending) {
    return null;
  }
  if (photos.isLoadingError) {
    return (
      <Section title="Photos">
        <LoadFailure
          what="The photos"
          error={photos.error}
          retrying={photos.isFetching}
          onRetry={() => void photos.refetch()}
        />
      </Section>
    );
  }
  if (photos.data.length === 0) {
    return null;
  }
  return (
    <Section title="Photos">
      <View style={styles.photos}>
        {photos.data.map((photo, index) => (
          <Photo
            key={photo.id}
            attachment={photo}
            position={index + 1}
            total={photos.data.length}
          />
        ))}
      </View>
    </Section>
  );
}

function Photo({
  attachment,
  position,
  total,
}: {
  attachment: Attachment;
  position: number;
  total: number;
}) {
  const content = useAttachmentContent(attachment.id);
  if (content.isPending) {
    return (
      <View style={styles.photoFrame}>
        <ActivityIndicator
          accessibilityLabel={`Loading photo ${position} of ${total}`}
          color={colors.primary}
        />
      </View>
    );
  }
  if (content.isError && isNotFound(content.error)) {
    // Trying again gets the same answer: the photo is gone.
    return (
      <View style={[styles.photoFrame, styles.photoFailure]}>
        <FormMessage message="This photo is no longer available." />
      </View>
    );
  }
  if (content.isError) {
    return (
      <View style={[styles.photoFrame, styles.photoFailure]}>
        <FormMessage message="This photo could not be loaded." />
        <Button label="Try again" variant="secondary" onPress={() => void content.refetch()} />
      </View>
    );
  }
  return (
    <Image
      source={{ uri: content.data }}
      style={styles.photoFrame}
      resizeMode="cover"
      accessible
      accessibilityRole="image"
      accessibilityLabel={`Photo ${position} of ${total}`}
    />
  );
}

/** A `PENDING` address the screen no longer reads on its own (#436). */
const ADDRESS_NOT_ARRIVED = 'The address has not arrived yet. Pull down to check again.';

/**
 * What the citizen sent, with the status, category, dates and place of the incident it belongs to
 * now. The report never carries that incident's title or description, which may be another
 * citizen's text (ADR-0029); the coordinates are the ones the citizen sent.
 */
function ReportData({ report, addressWaitEnded }: { report: Report; addressWaitEnded: boolean }) {
  const { incident, location } = report;
  const { place } = incident;
  return (
    <>
      <View style={styles.heading}>
        <Text style={screenStyles.title} accessibilityRole="header">
          {report.title}
        </Text>
        <StatusBadge status={incident.status} />
      </View>
      <Text style={screenStyles.body}>{report.description}</Text>
      <Section title={SECTIONS.details}>
        <Field label="Category" value={incident.category?.name ?? 'Not set yet'} />
        <Field label="Reported on" value={formatInstant(report.reportedAt)} />
        <Field label="Updated on" value={formatInstant(incident.updatedAt)} />
        {incident.closedAt !== null && (
          <Field label="Closed on" value={formatInstant(incident.closedAt)} />
        )}
      </Section>
      <Section title={SECTIONS.location}>
        <Field
          label="Address"
          value={
            place.addressStatus === 'PENDING' && addressWaitEnded
              ? ADDRESS_NOT_ARRIVED
              : addressText(place.address, place.addressStatus).text
          }
          source={place.addressSource?.attribution}
        />
        <Field label="Neighbourhood" value={place.neighborhood ?? NOT_AVAILABLE} />
        <Field
          label="District"
          value={place.district ?? NOT_AVAILABLE}
          source={place.districtSource?.attribution}
        />
        <Field
          label="Coordinates (latitude, longitude)"
          value={`${location.latitude.toFixed(5)}, ${location.longitude.toFixed(5)}`}
        />
        <Field
          label="Accuracy"
          value={
            location.accuracy === null ? NOT_AVAILABLE : `± ${Math.round(location.accuracy)} m`
          }
        />
      </Section>
    </>
  );
}

/**
 * The title, the status, the description and the two sections of {@link ReportData}, each field
 * as its label above its value, so the sections do not grow when the report arrives.
 */
function ReportDataSkeleton() {
  return (
    <View style={styles.skeleton}>
      <View style={styles.heading}>
        <SkeletonBlock width="80%" height={fontSizes.title} />
        <SkeletonBlock width="30%" />
      </View>
      <View style={styles.section}>
        <SkeletonBlock />
        <SkeletonBlock width="90%" />
        <SkeletonBlock width="60%" />
      </View>
      {(['details', 'location'] as const).map((section) => (
        <View key={section} style={styles.section}>
          <Text style={styles.sectionTitle}>{SECTIONS[section]}</Text>
          {Array.from({ length: SKELETON_FIELDS[section] }, (_, field) => (
            <View key={field} style={styles.field}>
              <SkeletonBlock width="35%" />
              <SkeletonBlock width="60%" />
            </View>
          ))}
        </View>
      ))}
    </View>
  );
}

/** Three entries as {@link Timeline} draws them: the mark and two lines. */
function TimelineSkeleton() {
  return (
    <View style={styles.timeline}>
      {Array.from({ length: SKELETON_ENTRIES }, (_, entry) => (
        <View key={entry} style={styles.entry}>
          <SkeletonBlock width={iconSizes.inline} height={iconSizes.inline} />
          <View style={styles.entryBody}>
            <SkeletonBlock width="50%" />
            <SkeletonBlock width="70%" />
          </View>
        </View>
      ))}
    </View>
  );
}

/** Says when the report on screen was read, so a failed refresh does not pass it off as current. */
function refetchFailedMessage(failed: { error: unknown; dataUpdatedAt: number }[]): string {
  // The oldest part is what the screen cannot vouch for: a fresh report above an older history.
  const oldest = Math.min(...failed.map((query) => query.dataUpdatedAt));
  const when = formatInstant(new Date(oldest).toISOString());
  return failed.some((query) => isUnreachable(query.error))
    ? `UrbanPulse cannot be reached. This is the report as loaded on ${when}.`
    : `The report could not be refreshed. This is the version loaded on ${when}.`;
}

/**
 * The visible history, oldest first (#169). The API never tells a citizen who made a change, so
 * the city council stands for staff; the report is the citizen's own. Classification changes are
 * staff-only and never requested here.
 */
function Timeline({ changes }: { changes: StatusChange[] }) {
  return (
    <View style={styles.timeline} testID="history-timeline" accessibilityRole="list">
      {buildTimeline(changes).map(
        (entry) =>
          entry.kind === 'status' && (
            <View key={entry.key} style={styles.entry}>
              {/* The mark of StatusBadge, so a status looks the same above and in its history. Icons do
                  not scale with the text by default; this one does, so at a large text size it
                  stays the size of the title beside it. */}
              <Feather
                testID="history-entry-icon"
                name={statusIcon(entry.status)}
                size={iconSizes.inline}
                color={statusColor(entry.status)}
                allowFontScaling
                accessible={false}
                importantForAccessibility="no"
              />
              <View style={styles.entryBody}>
                <Text style={styles.entryTitle}>{entry.title}</Text>
                <Text style={screenStyles.note}>
                  {formatInstant(entry.instant)} ·{' '}
                  {entry.previousStatus === null ? 'You' : CITY_COUNCIL}
                </Text>
                {entry.reason !== null && <EntryReason entry={entry} reason={entry.reason} />}
              </View>
            </View>
          ),
      )}
    </View>
  );
}

/**
 * An information request (ADR-0020: `REPORTED` to `REPORTED`) is a question from the city council
 * to the citizen; any other reason the citizen receives explains the change, such as a rejection.
 */
function EntryReason({ entry, reason }: { entry: StatusTimelineEntry; reason: string }) {
  const informationRequest = entry.previousStatus === 'REPORTED' && entry.status === 'REPORTED';
  return (
    <View style={informationRequest ? styles.message : undefined}>
      <Text style={styles.reasonLabel}>
        {informationRequest ? 'Message from the city council' : 'Reason'}
      </Text>
      <Text style={screenStyles.body}>{reason}</Text>
    </View>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <View style={styles.section}>
      <Text style={styles.sectionTitle} accessibilityRole="header">
        {title}
      </Text>
      {children}
    </View>
  );
}

/**
 * @param source the attribution the licence of the value asks for, shown under it, such as the
 *   one of the address (#375)
 */
function Field({ label, value, source }: { label: string; value: string; source?: string }) {
  const announced = source ? `${label}: ${value}. ${source}` : `${label}: ${value}`;
  return (
    // One element for screen readers, so the label and its value are read together.
    <View style={styles.field} accessible accessibilityLabel={announced}>
      <Text style={screenStyles.note}>{label}</Text>
      <Text style={screenStyles.body}>{value}</Text>
      {source && <Text style={screenStyles.note}>{source}</Text>}
    </View>
  );
}

/** Entries drawn while the history loads: a plausible count, never one to read. */
const SKELETON_ENTRIES = 3;
const PHOTO_ASPECT_RATIO = 4 / 3;

const styles = StyleSheet.create({
  content: {
    padding: spacing.md,
    gap: spacing.md,
  },
  skeletonScreen: {
    paddingVertical: spacing.md,
  },
  skeleton: {
    paddingHorizontal: spacing.md,
    gap: spacing.md,
  },
  heading: {
    gap: spacing.sm,
  },
  section: {
    gap: spacing.sm,
  },
  sectionTitle: {
    color: colors.text,
    fontSize: fontSizes.body,
    fontWeight: `${fontWeights.bold}`,
  },
  field: {
    gap: spacing.xs,
  },
  photos: {
    gap: spacing.md,
  },
  photoFrame: {
    width: '100%',
    aspectRatio: PHOTO_ASPECT_RATIO,
    borderRadius: radii.panel,
    backgroundColor: colors.surface,
    justifyContent: 'center',
    alignItems: 'center',
  },
  photoFailure: {
    padding: spacing.md,
    gap: spacing.sm,
  },
  timeline: {
    gap: spacing.md,
  },
  entry: {
    flexDirection: 'row',
    gap: spacing.sm,
  },
  entryBody: {
    flex: 1,
    gap: spacing.xs,
  },
  entryTitle: {
    color: colors.text,
    fontSize: fontSizes.body,
    fontWeight: `${fontWeights.semibold}`,
  },
  reasonLabel: {
    color: colors.textMuted,
    fontSize: fontSizes.body,
    fontWeight: `${fontWeights.semibold}`,
  },
  message: {
    marginTop: spacing.xs,
    padding: spacing.sm,
    borderRadius: radii.panel,
    backgroundColor: colors.surface,
    gap: spacing.xs,
  },
});
