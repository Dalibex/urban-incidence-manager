import { useState } from 'react';
import { ScrollView, Text, View } from 'react-native';

import { Button } from '../components/Button';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { useSession } from '../session/SessionContext';
import { useSignOut } from '../session/useSignOut';
import { NotificationSettingsSection } from './NotificationSettingsSection';
import { screenStyles } from './styles';

export function ProfileScreen() {
  const { user } = useSession();
  const { signingOut, signOut } = useSignOut();
  const [confirming, setConfirming] = useState(false);

  function confirmSignOut() {
    setConfirming(false);
    void signOut();
  }

  return (
    // Scrolls so the section stays reachable with large text and when it shows a message.
    <ScrollView style={screenStyles.flex} contentContainerStyle={screenStyles.screen}>
      <Text accessibilityRole="header" style={screenStyles.title}>
        {user?.name}
      </Text>
      <Text style={screenStyles.note}>{user?.email}</Text>
      <NotificationSettingsSection />
      <View style={screenStyles.actions}>
        <Button
          label="Sign out"
          variant="secondary"
          loading={signingOut}
          loadingLabel="Signing out…"
          onPress={() => setConfirming(true)}
        />
      </View>
      {/* Signing out swaps the whole navigation tree, so a report being written in New is lost. */}
      <ConfirmDialog
        open={confirming}
        title="Sign out?"
        message="A report you have not sent yet is lost. You can sign in again at any time."
        confirmLabel="Sign out"
        destructive
        onConfirm={confirmSignOut}
        onCancel={() => setConfirming(false)}
      />
    </ScrollView>
  );
}
