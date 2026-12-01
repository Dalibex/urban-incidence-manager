import { Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Button } from '../components/Button';
import { useSignOut } from '../session/useSignOut';
import { screenStyles } from './styles';

/** Shown to a staff account that signs in on the phone: their screens are on the website. */
export function UseWebScreen() {
  // No confirmation: staff have no drafts on the phone to lose.
  const { signingOut, signOut } = useSignOut();

  return (
    <SafeAreaView style={screenStyles.screen}>
      <Text accessibilityRole="header" style={screenStyles.title}>
        Use the UrbanPulse website
      </Text>
      <Text style={screenStyles.body}>
        The mobile app is for citizens. Municipal staff work from the website.
      </Text>
      <View style={screenStyles.actions}>
        <Button
          label="Sign out"
          loading={signingOut}
          loadingLabel="Signing out…"
          onPress={() => void signOut()}
        />
      </View>
    </SafeAreaView>
  );
}
