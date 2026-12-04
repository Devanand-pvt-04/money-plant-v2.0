import { openPicker } from './date-picker';

/** Opens the date then time pickers for a timestamp; future times are refused (NAV-2). */
export function pickDateTime(iso: string, onChange: (iso: string) => void) {
  openPicker(new Date(iso), true, (d) => onChange(new Date(Math.min(d.getTime(), Date.now())).toISOString()), { max: new Date() });
}
