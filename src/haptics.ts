import { AndroidHaptics, ImpactFeedbackStyle, impactAsync, performAndroidHapticsAsync } from 'expo-haptics';
import { Platform } from 'react-native';

export function lightFeedback() {
  const feedback = Platform.OS === 'android'
    ? performAndroidHapticsAsync(AndroidHaptics.Context_Click)
    : impactAsync(ImpactFeedbackStyle.Light);
  void feedback.catch(() => {});
}

export function withLightFeedback<Args extends unknown[], Result>(action: (...args: Args) => Result) {
  return (...args: Args) => {
    lightFeedback();
    return action(...args);
  };
}
