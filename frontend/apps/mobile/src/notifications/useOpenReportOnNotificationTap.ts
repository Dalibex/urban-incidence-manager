import { useNavigation, type NavigationProp } from '@react-navigation/native';
import * as Notifications from 'expo-notifications';
import { useEffect } from 'react';

import type { MainTabsParamList } from '../navigation/MainTabs';
import { reportIdOf, usePendingNotificationTap } from './PendingNotificationTap';

/**
 * Opens the report a notification names when the citizen taps it, with the app open or in the
 * background, and also when the tap started the app: that one is kept at the root of the app
 * (`PendingNotificationTapProvider`), which drops it when another user signs in.
 */
export function useOpenReportOnNotificationTap(): void {
  const navigation = useNavigation<NavigationProp<MainTabsParamList>>();
  const pendingTap = usePendingNotificationTap();

  useEffect(() => {
    const open = (reportId: string | null) => {
      if (reportId) {
        navigation.navigate('MyReports', { screen: 'ReportDetail', params: { reportId } });
      }
    };
    const subscription = Notifications.addNotificationResponseReceivedListener((response) =>
      open(reportIdOf(response)),
    );
    open(pendingTap.take());
    return () => subscription.remove();
  }, [navigation, pendingTap]);
}
