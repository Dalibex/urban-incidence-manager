import { View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { LoadingSkeleton, SkeletonBlock } from '../components/Skeleton';
import { SessionCheckFailedScreen } from '../screens/SessionCheckFailedScreen';
import { screenStyles } from '../screens/styles';
import { UseWebScreen } from '../screens/UseWebScreen';
import { useSession } from '../session/SessionContext';
import { AuthStack } from './AuthStack';
import { MainTabs } from './MainTabs';

/**
 * Chooses the tree by session, as React Navigation recommends for authentication: signing in or
 * out swaps the whole tree, so the back gesture cannot return to a screen of the other state.
 */
export function RootNavigator() {
  const { restore, retryRestore, user } = useSession();
  if (restore.status === 'checking') {
    return <SessionCheckSkeleton />;
  }
  if (restore.status === 'failed') {
    return (
      <SessionCheckFailedScreen
        failure={restore.failure}
        retrying={restore.retrying}
        onRetry={retryRestore}
      />
    );
  }
  if (!user) {
    return <AuthStack />;
  }
  // The mobile app is for citizens (ADR-0005); staff accounts work from the website.
  return user.role === 'CITIZEN' ? <MainTabs /> : <UseWebScreen />;
}

/**
 * The session check usually answers before the skeleton shows. Which screen comes next is not known
 * yet, so the shape is a neutral heading and lines of text.
 */
function SessionCheckSkeleton() {
  return (
    <SafeAreaView style={screenStyles.flex}>
      <LoadingSkeleton what="your session">
        <View style={screenStyles.form}>
          <SkeletonBlock width="50%" />
          <SkeletonBlock />
          <SkeletonBlock width="80%" />
        </View>
      </LoadingSkeleton>
    </SafeAreaView>
  );
}
