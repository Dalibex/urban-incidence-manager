import {
  deletePushToken,
  getNotificationSettings,
  registerPushToken,
  updateNotificationSettings,
  type components,
} from '@urbanpulse/api-client';
import { colors, fontSizes, spacing } from '@urbanpulse/ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Linking, StyleSheet, Switch, Text, View } from 'react-native';

import { Button, MIN_TOUCH_SIZE } from '../components/Button';
import { FormMessage } from '../components/FormMessage';
import { LoadFailure } from '../components/LoadFailure';
import { askPushPermission, readPushPermission, readPushToken } from '../notifications/push';
import { dataOf } from '../query-client';
import { useSession } from '../session/SessionContext';
import { screenStyles } from './styles';

type Settings = components['schemas']['NotificationSettings'];

const SETTINGS_KEY = ['notification-settings'] as const;
const PERMISSION_KEY = ['push-permission'] as const;

const CHANGE_FAILED = 'The change could not be saved. Check your connection and try again.';
const NO_TOKEN = 'This phone could not get a notification token. Try again in a moment.';
const PERMISSION_DENIED =
  'Notifications are turned off for UrbanPulse on this phone. Turn them on in the system settings, then try again.';
const NOT_ALLOWED_HERE =
  'Notifications are not allowed on this phone, so they do not arrive here. They still arrive on your other phones.';

/** What the citizen is told after a change that did not happen; the denied permission adds a link. */
interface Notice {
  text: string;
  openSettings?: boolean;
}

/**
 * The two channels the citizen is notified through (RF14). A switch moves only after the server
 * confirms the change, and a second change waits for the first.
 *
 * Push is a setting of the account, but each phone gives its own permission: with push on and the
 * permission of this phone missing, the section says so and offers to allow it. The permission is
 * read again when the app comes back to the foreground, after the citizen visits the settings.
 */
export function NotificationSettingsSection() {
  const { api, pushSettingsChanged } = useSession();
  const queryClient = useQueryClient();
  const settings = useQuery({
    queryKey: SETTINGS_KEY,
    queryFn: () => dataOf(getNotificationSettings(api)),
    // The screen has its own *Try again*; a retry behind it would only delay it.
    retry: false,
  });
  const pushOn = settings.data?.push === true;
  const permission = useQuery({
    queryKey: PERMISSION_KEY,
    queryFn: readPushPermission,
    enabled: pushOn,
    staleTime: 0,
    retry: false,
  });
  const [notice, setNotice] = useState<Notice | null>(null);
  // A ref, not state: two taps in the same render must not start two changes.
  const changing = useRef(false);

  async function change(task: () => Promise<Notice | null>) {
    if (changing.current) {
      return;
    }
    changing.current = true;
    setNotice(null);
    try {
      setNotice(await task());
    } catch {
      setNotice({ text: CHANGE_FAILED });
    } finally {
      changing.current = false;
    }
  }

  // Allowed in the system settings while the app was in the background: this phone's token is
  // registered once the permission is read again.
  const wasDenied = useRef(false);
  useEffect(() => {
    if (!pushOn) {
      return;
    }
    if (permission.data === 'denied') {
      wasDenied.current = true;
    } else if (permission.data === 'granted' && wasDenied.current) {
      wasDenied.current = false;
      void change(registerThisPhone);
    }
    // `change` and `registerThisPhone` only close over stable values.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pushOn, permission.data]);

  // Each push change tells the session first, so a sync still waiting sends nothing: it cannot
  // delete a token this change registers, nor register one this change deletes.
  async function registerThisPhone(): Promise<Notice | null> {
    pushSettingsChanged();
    const token = await readPushToken();
    if (!token) {
      return { text: NO_TOKEN };
    }
    const registered = await registerPushToken(api, token);
    return registered.ok ? null : { text: CHANGE_FAILED };
  }

  async function allowOnThisPhone(): Promise<Notice | null> {
    pushSettingsChanged();
    const answer = await askPushPermission();
    wasDenied.current = false;
    queryClient.setQueryData(PERMISSION_KEY, answer);
    if (answer !== 'granted') {
      return { text: PERMISSION_DENIED, openSettings: true };
    }
    return registerThisPhone();
  }

  async function save(changes: Partial<Settings>): Promise<Notice | null> {
    const result = await updateNotificationSettings(api, changes);
    if (!result.ok) {
      return { text: CHANGE_FAILED };
    }
    queryClient.setQueryData(SETTINGS_KEY, result.data);
    return null;
  }

  async function turnPushOn(): Promise<Notice | null> {
    pushSettingsChanged();
    if ((await askPushPermission()) !== 'granted') {
      return { text: PERMISSION_DENIED, openSettings: true };
    }
    queryClient.setQueryData(PERMISSION_KEY, 'granted');
    const failure = await registerThisPhone();
    return failure ?? save({ push: true });
  }

  async function turnPushOff(): Promise<Notice | null> {
    pushSettingsChanged();
    const failure = await save({ push: false });
    if (failure) {
      return failure;
    }
    // The setting is already off, so the server sends nothing; the token goes only to tidy up.
    const token = await readPushToken();
    if (token) {
      await deletePushToken(api, token);
    }
    return null;
  }

  return (
    <View style={styles.section}>
      <Text accessibilityRole="header" style={styles.heading}>
        Notifications
      </Text>
      {settings.isPending ? (
        <View
          accessible
          accessibilityRole="progressbar"
          accessibilityLabel="Loading your notification settings"
        >
          <ActivityIndicator />
        </View>
      ) : settings.isError ? (
        <LoadFailure
          what="Your notification settings"
          error={settings.error}
          retrying={settings.isFetching}
          onRetry={() => void settings.refetch()}
        />
      ) : (
        <>
          <SwitchRow
            label="Push notifications"
            description="Updates about your reports on your phones."
            value={settings.data.push}
            onChange={(on) => void change(on ? turnPushOn : turnPushOff)}
          />
          {pushOn && permission.data === 'denied' && (
            <View>
              <Text style={styles.description}>{NOT_ALLOWED_HERE}</Text>
              <Button
                label="Allow on this phone"
                variant="link"
                onPress={() => void change(allowOnThisPhone)}
              />
            </View>
          )}
          <SwitchRow
            label="Email"
            description="Updates about your reports by email."
            value={settings.data.email}
            onChange={(on) => void change(() => save({ email: on }))}
          />
          <FormMessage message={notice?.text ?? null} />
          {notice?.openSettings && (
            <Button
              label="Open settings"
              variant="link"
              onPress={() => void Linking.openSettings()}
            />
          )}
        </>
      )}
    </View>
  );
}

interface SwitchRowProps {
  label: string;
  description: string;
  value: boolean;
  onChange: (value: boolean) => void;
}

function SwitchRow({ label, description, value, onChange }: SwitchRowProps) {
  return (
    <View style={styles.row}>
      <View style={styles.labels}>
        <Text style={screenStyles.body}>{label}</Text>
        <Text style={styles.description}>{description}</Text>
      </View>
      <Switch
        accessibilityLabel={label}
        value={value}
        onValueChange={onChange}
        trackColor={{ true: colors.primary }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  section: {
    gap: spacing.sm,
    marginTop: spacing.md,
  },
  heading: {
    color: colors.text,
    fontSize: fontSizes.body,
    fontWeight: '600',
  },
  row: {
    minHeight: MIN_TOUCH_SIZE,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.md,
  },
  labels: {
    flex: 1,
  },
  description: {
    color: colors.textMuted,
    fontSize: fontSizes.body,
  },
});
