import { Button } from '../components/Button';
import { useSession } from '../session/SessionContext';
import { NoticePage } from './NoticePage';

/** Landing of a citizen who signs in on the web: their app is the mobile one (ADR-0005). */
export function UseMobilePage() {
  const { signOut } = useSession();
  return (
    <NoticePage
      heading="Use the UrbanPulse mobile app"
      explanation="Citizens report incidents and follow their progress from the mobile app. This website is for municipal staff."
      action={<Button label="Sign out" variant="secondary" onPress={() => void signOut()} />}
    />
  );
}
