import { NavigationContainer } from '@react-navigation/native';
import { QueryClientProvider } from '@tanstack/react-query';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { RootNavigator } from './src/navigation/RootNavigator';
import { PendingNotificationTapProvider } from './src/notifications/PendingNotificationTap';
import { createQueryClient, refetchOnAppForeground } from './src/query-client';
import { SessionProvider } from './src/session/SessionContext';

const queryClient = createQueryClient();
refetchOnAppForeground();

export default function App() {
  return (
    <SafeAreaProvider>
      {/* Outside the session, which clears the cache when the user signs out. */}
      <QueryClientProvider client={queryClient}>
        <SessionProvider>
          {/* Inside the session: the tap that started the app belongs to the user signed in then. */}
          <PendingNotificationTapProvider>
            <NavigationContainer>
              <RootNavigator />
            </NavigationContainer>
          </PendingNotificationTapProvider>
        </SessionProvider>
      </QueryClientProvider>
      <StatusBar style="auto" />
    </SafeAreaProvider>
  );
}
