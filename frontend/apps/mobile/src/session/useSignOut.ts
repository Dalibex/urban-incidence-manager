import { useRef, useState } from 'react';

import { useSession } from './SessionContext';

/** Signs out once however many times it is asked, and says while it is running. */
export function useSignOut() {
  const { signOut } = useSession();
  const [signingOut, setSigningOut] = useState(false);
  // A ref, not the state: two presses in the same frame both see the same render's state.
  const running = useRef(false);

  async function signOutOnce() {
    if (running.current) {
      return;
    }
    running.current = true;
    setSigningOut(true);
    try {
      await signOut();
    } catch (unexpected) {
      // The session context clears the session in its own `finally`, so there is nothing to retry.
      console.error(unexpected);
    } finally {
      running.current = false;
      setSigningOut(false);
    }
  }

  return { signingOut, signOut: signOutOnce };
}
