import { useEffect, useState } from 'react';
import { AccessibilityInfo } from 'react-native';

/**
 * Whether the phone asks for less motion. Until it answers, it says `assumed`: a loop that would
 * flash passes `true`, a press feedback that lasts a moment keeps the default.
 */
export function useReducedMotion(assumed = false): boolean {
  const [reduceMotion, setReduceMotion] = useState(assumed);
  useEffect(() => {
    let mounted = true;
    void AccessibilityInfo.isReduceMotionEnabled().then((enabled) => {
      if (mounted) {
        setReduceMotion(enabled);
      }
    });
    const subscription = AccessibilityInfo.addEventListener('reduceMotionChanged', setReduceMotion);
    return () => {
      mounted = false;
      subscription.remove();
    };
  }, []);
  return reduceMotion;
}
