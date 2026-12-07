import { dateKey, type DateKey } from '@money-plant/core';
import { openPicker } from './date-picker';

/** Opens the date then time pickers for a timestamp; future times are refused (NAV-2). */
export function pickDateTime(iso: string, onChange: (iso: string) => void) {
  openPicker(new Date(iso), true, (d) => onChange(new Date(Math.min(d.getTime(), Date.now())).toISOString()), { max: new Date() });
}

/** Opens the date picker for a calendar date; future days are refused. The date is read at noon, so a time zone shift never moves it. */
export function pickDate(key: DateKey, onChange: (key: DateKey) => void) {
  openPicker(new Date(`${key}T12:00:00`), false, (d) => onChange(dateKey(d)), { max: new Date() });
}
