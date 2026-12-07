// Custom entry: Expo Router plus the headless task Android starts, also when
// the app is closed: the native SMS receiver and notification listener
// (CAP-1, CAP-3). The web build has no headless tasks. Home screen widgets
// register here when they move over.
import 'expo-router/entry';
import { AppRegistry, Platform } from 'react-native';
import { CAPTURE_TASK_KEY, type CaptureTaskData } from './modules/sms-reader';
import { runCaptureTask } from './src/lib/capture';

if (Platform.OS !== 'web') {
  AppRegistry.registerHeadlessTask(CAPTURE_TASK_KEY, () => async (data: CaptureTaskData) => {
    await runCaptureTask(data);
  });
}
