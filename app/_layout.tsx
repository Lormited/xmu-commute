import { View } from 'react-native';
import { Stack, useNavigationContainerRef } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { useFonts } from 'expo-font';
import { Ionicons } from '@expo/vector-icons';
import { LearningProvider, useLearning } from '@/learning-context';
import { SchoolBrowserHost } from '@/school-browser-view';
import { NotificationBridge } from '@/notification-bridge';
import { VersionUpdateProvider } from '@/version-update-view';

function Navigation() {
  const { reducedMotion, attendanceDismissed } = useLearning();
  const navigation = useNavigationContainerRef();
  const contentSheetOptions = {
    presentation: 'formSheet', gestureEnabled: true, contentStyle: { backgroundColor: '#fcf8fc' },
    animation: reducedMotion ? 'fade' : 'slide_from_bottom', sheetAllowedDetents: 'fitToContents', sheetGrabberVisible: true, sheetCornerRadius: 30, sheetExpandsWhenScrolledToEdge: false,
  } as const;
  return <View style={{ flex: 1, backgroundColor: '#f3edf5' }}>
    <StatusBar style="dark" />
    <Stack unstable_nativeProps={{ onFinishTransitioning: () => {
      // Screen listeners disappear with the popped route, before its native exit completes.
      const routes = navigation.getRootState()?.routes;
      if (!routes) return;
      const openIds: string[] = [];
      for (const route of routes) {
        const id = (route.params as { id?: string } | undefined)?.id;
        if (route.name === 'attendance' && id) openIds.push(id);
      }
      attendanceDismissed({ openIds });
    } }} screenOptions={{ headerShown: false, contentStyle: { backgroundColor: '#fff' }, animation: 'fade', animationDuration: 180, gestureEnabled: false }}>
      <Stack.Screen name="(tabs)" />
      <Stack.Screen name="attendance" options={{ ...contentSheetOptions, contentStyle: { backgroundColor: '#f9f2f8' } }} />
      <Stack.Screen name="version-update" options={contentSheetOptions} />
      <Stack.Screen name="accounts" options={contentSheetOptions} />
      <Stack.Screen name="list-styles" options={contentSheetOptions} />
      <Stack.Screen name="course-styles" options={contentSheetOptions} />
      <Stack.Screen name="debug-choice" options={contentSheetOptions} />
      <Stack.Screen name="exam-reminder-settings" options={contentSheetOptions} />
      <Stack.Screen name="conflict-styles" options={contentSheetOptions} />
      <Stack.Screen name="conflicts" options={contentSheetOptions} />
    </Stack>
  </View>;
}
function AppContent() {
  const { data } = useLearning();
  return <VersionUpdateProvider automatic={data.ready ? data.autoCheckUpdates : undefined}><Navigation /><SchoolBrowserHost loginProgress={data.loginProgress} /><NotificationBridge /></VersionUpdateProvider>;
}
export default function Layout() {
  const [fontsReady, fontError] = useFonts(Ionicons.font);
  if (fontError) throw fontError;
  if (!fontsReady) return null;
  return <GestureHandlerRootView style={{ flex: 1 }}><SafeAreaProvider><LearningProvider><AppContent /></LearningProvider></SafeAreaProvider></GestureHandlerRootView>;
}
