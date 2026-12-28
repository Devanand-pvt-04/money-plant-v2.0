import { Platform } from 'react-native';
import { requireOptionalNativeModule } from 'expo';

export interface InboxMessage {
  id: string;
  /** Sender address as the phone stores it, e.g. "VM-HDFCBK-S". */
  sender: string;
  body: string;
  /** When the phone received it, in milliseconds since the epoch. */
  receivedAt: number;
  /** The service centre's timestamp. Identical on both capture paths, so it goes into the fingerprint. */
  sentAt: number;
}

/** What the native receiver and notification listener hand to the "MoneyPlantCapture" task. */
export type CaptureTaskData =
  | { kind: 'sms'; sender: string; body: string; receivedAt: number; sentAt: number }
  | { kind: 'notification'; packageName: string; title: string; text: string; receivedAt: number }
  /** CAP-12: an app not yet approved posted a money notification. Only its name is passed, never the text. */
  | { kind: 'app_candidate'; packageName: string; appName: string; receivedAt: number }
  /** CAP-13: a one-tap answer on an entry's notification. */
  | { kind: 'answer'; entryId: string; answer: EntryAnswer; categoryId?: string; receivedAt: number };

/** What a notification button that doesn't open the app answers (CAP-13; 'mine' is HOME-7's "Yes, me"). */
export type EntryAnswer = 'confirm' | 'remove' | 'category' | 'mine';

/** A notification button: an answer saved without opening the app, or a screen to open. */
export type EntryAction = { label: string; answer: EntryAnswer; categoryId?: string } | { label: string; uri: string };

interface SmsReaderNative {
  hasSmsPermission(): boolean;
  readInbox(sinceMillis: number, senderTokens: string[], limit: number): Promise<InboxMessage[]>;
  isNotificationAccessGranted(): boolean;
  openNotificationAccessSettings(): void;
  setSecureWindow(on: boolean): Promise<void>;
  /** CAP-11, CAP-12. */
  setCaptureFilters(ignoredSenders: string[], approvedApps: string[], deniedApps: string[]): void;
  /** CAP-13. Missing in app builds before 2.0.8. */
  postEntryNotification?(entryId: string, title: string, text: string, tapUri: string, actions: Record<string, string>[], showOnLockScreen: boolean): boolean;
  postEntrySummary?(title: string, text: string, tapUri: string): boolean;
  cancelEntryNotification?(entryId: string): void;
}

// Android only. The module is missing on iOS, in Expo Go and on the web.
const native = Platform.OS === 'android' ? requireOptionalNativeModule<SmsReaderNative>('SmsReader') : null;

export const isSmsReaderAvailable = native !== null;

export function hasSmsPermission(): boolean {
  return native?.hasSmsPermission() ?? false;
}

/**
 * Money SMS from any business sender received after `sinceMillis`, oldest
 * first (CAP-2, CAP-11). Filtering happens natively; `senderTokens` no
 * longer narrows the list.
 */
export function readInbox(sinceMillis: number, senderTokens: readonly string[], limit = 5000): Promise<InboxMessage[]> {
  if (!native) return Promise.resolve([]);
  return native.readInbox(sinceMillis, [...senderTokens], limit);
}

export function isNotificationAccessGranted(): boolean {
  return native?.isNotificationAccessGranted() ?? false;
}

export function openNotificationAccessSettings(): void {
  native?.openNotificationAccessSettings();
}

/** Hides the app's screens in the recent apps view, which also blocks screenshots. */
export function setSecureWindow(on: boolean): Promise<void> {
  return native?.setSecureWindow(on) ?? Promise.resolve();
}

/** Hands Settings → Bank SMS's choices to the native receiver and listener. */
export function setCaptureFilters(filters: { ignoredSenders: readonly string[]; approvedApps: readonly string[]; deniedApps: readonly string[] }): void {
  native?.setCaptureFilters([...filters.ignoredSenders], [...filters.approvedApps], [...filters.deniedApps]);
}

/** Whether this app build can post entry notifications with buttons (CAP-13). */
export const canPostEntryNotifications = typeof native?.postEntryNotification === 'function';

/**
 * Posts or replaces an entry's notification (CAP-13). Android shows at most
 * three buttons. Returns false when notifications are off or the build has no support.
 */
export function postEntryNotification(input: {
  entryId: string;
  title: string;
  text: string;
  tapUri: string;
  actions: readonly EntryAction[];
  showOnLockScreen: boolean;
}): boolean {
  if (!native?.postEntryNotification) return false;
  const actions = input.actions.map((a): Record<string, string> =>
    'uri' in a ? { label: a.label, uri: a.uri } : { label: a.label, answer: a.answer, ...(a.categoryId ? { categoryId: a.categoryId } : {}) },
  );
  return native.postEntryNotification(input.entryId, input.title, input.text, input.tapUri, actions, input.showOnLockScreen);
}

/** One notification for the entries past the day's limit. */
export function postEntrySummary(title: string, text: string, tapUri: string): boolean {
  return native?.postEntrySummary?.(title, text, tapUri) ?? false;
}

export function cancelEntryNotification(entryId: string): void {
  native?.cancelEntryNotification?.(entryId);
}

export const CAPTURE_TASK_KEY = 'MoneyPlantCapture';
