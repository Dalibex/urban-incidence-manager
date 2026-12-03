import { Ionicons } from '@expo/vector-icons';
import type { BottomTabScreenProps } from '@react-navigation/bottom-tabs';
import type { CompositeScreenProps } from '@react-navigation/native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { components } from '@urbanpulse/api-client';
import { useQueryClient } from '@tanstack/react-query';
import { FINAL_STATUSES, OPEN_STATUSES, type IncidentStatus } from '@urbanpulse/domain';
import {
  borderWidths,
  colors,
  fontSizes,
  fontWeights,
  formatInstant,
  iconSizes,
  radii,
  spacing,
  STATUS_LABELS,
} from '@urbanpulse/ui';
import { useMemo, useState } from 'react';
import {
  FlatList,
  Image,
  Platform,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import { MIN_TOUCH_SIZE } from '../components/Button';
import { EmptyState } from '../components/EmptyState';
import { FormMessage } from '../components/FormMessage';
import { LoadFailure } from '../components/LoadFailure';
import { LoadingSkeleton, SkeletonBlock } from '../components/Skeleton';
import { StatusBadge } from '../components/StatusBadge';
import { useRefreshOnFocus } from '../hooks/useRefreshOnFocus';
import {
  reportKeys,
  refetchFailedPhotos,
  useAttachmentThumbnail,
  useMyReports,
  useReportAttachments,
} from '../incidents/report-queries';
import type { MainTabsParamList } from '../navigation/MainTabs';
import type { MyReportsStackParamList } from '../navigation/MyReportsStack';
import { isUnreachable } from '../query-client';
import { screenStyles } from './styles';

type Props = CompositeScreenProps<
  NativeStackScreenProps<MyReportsStackParamList, 'ReportList'>,
  BottomTabScreenProps<MainTabsParamList>
>;

type Report = components['schemas']['ReportResponse'];

/** The two groups of *My reports*: closed are the final states of ADR-0020, open the rest. */
type ReportGroup = 'open' | 'closed';

const STATUSES: Record<ReportGroup, readonly IncidentStatus[]> = {
  open: OPEN_STATUSES,
  closed: FINAL_STATUSES,
};

/** Rows drawn while the first page loads: enough to fill the screen, never a count to read. */
const SKELETON_ROWS = 5;

const GROUPS: readonly { group: ReportGroup; label: string }[] = [
  { group: 'open', label: 'Open' },
  { group: 'closed', label: 'Closed' },
];

/**
 * The citizen's own reports (RF06), open or closed by the status of the incident each one belongs
 * to now (ADR-0029), newest first.
 */
export function MyReportsScreen({ navigation }: Props) {
  const [group, setGroup] = useState<ReportGroup>('open');
  const reports = useMyReports();
  const queryClient = useQueryClient();
  useRefreshOnFocus(reports.refetch);
  // Only a pull shows the refresh spinner; a background refetch must not cover the list.
  const [pulling, setPulling] = useState(false);

  const rows = useMemo(
    () => (reports.data ?? []).filter((report) => STATUSES[group].includes(report.incident.status)),
    [reports.data, group],
  );

  async function refresh() {
    setPulling(true);
    try {
      // Every report query, so a detail opened next does not show an older status than the list.
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: reportKeys.all }),
        refetchFailedPhotos(queryClient),
      ]);
    } finally {
      setPulling(false);
    }
  }

  return (
    <View style={screenStyles.flex}>
      <View style={styles.groups} accessibilityRole="tablist">
        {GROUPS.map(({ group: option, label }) => {
          const selected = option === group;
          return (
            <Pressable
              key={option}
              accessibilityRole="tab"
              accessibilityState={{ selected }}
              onPress={() => setGroup(option)}
              style={[styles.group, selected && styles.groupSelected]}
            >
              <Text style={[styles.groupLabel, selected && styles.groupLabelSelected]}>
                {label}
              </Text>
            </Pressable>
          );
        })}
      </View>
      {reports.isPending ? (
        <LoadingSkeleton what="your reports">
          <ReportRowsSkeleton />
        </LoadingSkeleton>
      ) : reports.isLoadingError ? (
        <View style={screenStyles.screen}>
          <LoadFailure
            what="Your reports"
            error={reports.error}
            retrying={reports.isFetching}
            onRetry={() => void reports.refetch()}
          />
        </View>
      ) : (
        <FlatList
          testID="my-reports-list"
          data={rows}
          keyExtractor={(report) => report.id}
          renderItem={({ item }) => (
            <ReportRow
              report={item}
              onPress={() => navigation.navigate('ReportDetail', { reportId: item.id })}
            />
          )}
          ItemSeparatorComponent={Separator}
          contentContainerStyle={rows.length === 0 ? styles.emptyContainer : undefined}
          ListHeaderComponent={
            reports.isRefetchError ? (
              <View style={styles.banner}>
                <FormMessage message={refetchFailedMessage(reports.error, reports.dataUpdatedAt)} />
              </View>
            ) : undefined
          }
          ListEmptyComponent={
            group === 'open' ? (
              <EmptyState
                title="You have no open reports"
                description="When you report a problem in the street, you can follow it here."
                action={{
                  label: 'Report an incident',
                  onPress: () => navigation.navigate('NewReport'),
                }}
              />
            ) : (
              <EmptyState
                title="None of your reports is closed yet"
                description="A report moves here once the city council closes or rejects it."
              />
            )
          }
          ListFooterComponent={
            rows.length === 0 ? undefined : (
              <View style={styles.footer}>
                <Text style={screenStyles.note}>That&apos;s all.</Text>
              </View>
            )
          }
          refreshControl={
            <RefreshControl
              refreshing={pulling}
              onRefresh={refresh}
              colors={[colors.primary]}
              tintColor={colors.primary}
            />
          }
        />
      )}
    </View>
  );
}

/** One report: what the citizen sent and the status of the incident it belongs to now. */
function ReportRow({ report, onPress }: { report: Report; onPress: () => void }) {
  const reportedAt = formatInstant(report.reportedAt);
  const { status } = report.incident;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${report.title}, ${STATUS_LABELS[status]}, reported ${reportedAt}`}
      onPress={onPress}
      style={({ pressed }) => [styles.row, pressed && styles.rowPressed]}
    >
      <FirstPhoto reportId={report.id} />
      <View style={styles.rowContent}>
        <Text style={styles.rowTitle} numberOfLines={2}>
          {report.title}
        </Text>
        <View style={styles.rowMeta}>
          <StatusBadge status={status} />
          <Text style={screenStyles.note}>{reportedAt}</Text>
        </View>
      </View>
      {/* iOS marks a row that opens a detail with a chevron; Android rows go without one. */}
      {Platform.OS === 'ios' && (
        <Ionicons name="chevron-forward" size={iconSizes.small} color={colors.textMuted} />
      )}
    </Pressable>
  );
}

/**
 * The thumbnail of the first photo of the report, when it has one. The report carries no photo, so
 * each row reads the photos of its report, which the detail then reuses; only the rows on screen
 * are drawn, so only they ask.
 */
function FirstPhoto({ reportId }: { reportId: string }) {
  const photos = useReportAttachments(reportId);
  const first = photos.data?.[0];
  return first === undefined ? null : <Thumbnail attachmentId={first.id} />;
}

/**
 * The small version of the first photo the citizen uploaded (#423), decorative: the row says the
 * same without it. While it loads or if it fails the row keeps a neutral square, with no message
 * and no retry, so the list never breaks for a photo; the detail offers to try again.
 */
function Thumbnail({ attachmentId }: { attachmentId: string }) {
  const thumbnail = useAttachmentThumbnail(attachmentId);
  if (!thumbnail.isSuccess) {
    return <View style={styles.thumbnail} importantForAccessibility="no" />;
  }
  return (
    <Image
      source={{ uri: thumbnail.data }}
      style={styles.thumbnail}
      resizeMode="cover"
      testID="report-thumbnail"
      accessible={false}
      importantForAccessibility="no"
    />
  );
}

/** The rows of the list, with blocks in place of the title, the status and the date. */
function ReportRowsSkeleton() {
  return Array.from({ length: SKELETON_ROWS }, (_, row) => (
    <View key={row}>
      {row > 0 && <Separator />}
      <View style={styles.row}>
        <View style={styles.rowContent}>
          <SkeletonBlock width="70%" />
          <View style={styles.rowMeta}>
            <SkeletonBlock width="30%" />
            <SkeletonBlock width="35%" />
          </View>
        </View>
      </View>
    </View>
  ));
}

/** Says when the rows on screen were read, so a failed refresh does not pass them off as current. */
function refetchFailedMessage(error: unknown, dataUpdatedAt: number): string {
  const when = formatInstant(new Date(dataUpdatedAt).toISOString());
  return isUnreachable(error)
    ? `UrbanPulse cannot be reached. These are your reports as loaded on ${when}.`
    : `Your reports could not be refreshed. These are the ones loaded on ${when}.`;
}

function Separator() {
  return <View style={styles.separator} />;
}

const styles = StyleSheet.create({
  groups: {
    flexDirection: 'row',
    margin: spacing.md,
    borderRadius: radii.panel,
    backgroundColor: colors.surface,
    padding: spacing.xs,
  },
  group: {
    flex: 1,
    minHeight: MIN_TOUCH_SIZE,
    justifyContent: 'center',
    alignItems: 'center',
    borderRadius: radii.control,
  },
  // The border, not only the label, shows which group is selected: white on the surface is 1.1:1.
  groupSelected: {
    backgroundColor: colors.background,
    borderWidth: borderWidths.control,
    borderColor: colors.border,
  },
  groupLabel: {
    color: colors.text,
    fontSize: fontSizes.body,
  },
  groupLabelSelected: {
    color: colors.text,
    fontWeight: `${fontWeights.semibold}`,
  },
  banner: {
    paddingHorizontal: spacing.md,
    paddingBottom: spacing.sm,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    minHeight: MIN_TOUCH_SIZE,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  thumbnail: {
    width: MIN_TOUCH_SIZE,
    height: MIN_TOUCH_SIZE,
    borderRadius: radii.control,
    backgroundColor: colors.surface,
  },
  rowContent: {
    flex: 1,
    gap: spacing.xs,
  },
  rowPressed: {
    backgroundColor: colors.surface,
  },
  rowTitle: {
    color: colors.text,
    fontSize: fontSizes.body,
    fontWeight: `${fontWeights.semibold}`,
  },
  // Wraps at the largest text sizes instead of pushing the date off the screen.
  rowMeta: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: spacing.xs,
  },
  separator: {
    height: borderWidths.hairline,
    marginLeft: spacing.md,
    backgroundColor: colors.line,
  },
  emptyContainer: {
    flexGrow: 1,
  },
  footer: {
    alignItems: 'center',
    padding: spacing.md,
    gap: spacing.sm,
  },
});
