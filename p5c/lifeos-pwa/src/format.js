/**
 * Formatting. Every value that reaches innerHTML goes through esc() or one of these helpers.
 * Null means unknown, never zero (contract §1.3): unknown renders as a dash or "not logged", 0 renders as 0.
 */
export const NO_DATA = '— No data';

export function esc(value) {
  return String(value ?? '').replace(/[&<>"'`]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;', '`': '&#96;' }[c]));
}

/** A finite number, or null. Strings are not numbers, even "50". */
export const num = v => (typeof v === 'number' && Number.isFinite(v) ? v : null);
export const str = v => (typeof v === 'string' ? v : null);
export const arr = v => (Array.isArray(v) ? v : []);
export const obj = v => (v && typeof v === 'object' && !Array.isArray(v) ? v : null);

const round = (n, dp = 1) => Math.round(n * 10 ** dp) / 10 ** dp;

/** "31 %" or the fallback. */
export function pct(v, fallback = NO_DATA) {
  const n = num(v);
  return n === null ? fallback : `${round(n, 1)} %`;
}

/** Hours: "4 h", "1.5 h" or the fallback. */
export function hours(v, fallback = NO_DATA) {
  const n = num(v);
  return n === null ? fallback : `${round(n, 2)} h`;
}

/** Minutes: 0 → "0 min", 95 → "1 h 35 min", null → fallback. */
export function minutes(v, fallback = NO_DATA) {
  const n = num(v);
  if (n === null) return fallback;
  const m = Math.round(n);
  if (m < 60) return `${m} min`;
  return `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}`;
}

/** Width for a bar, 0–100, only from a known numerator and a known positive denominator. */
export function ratioPercent(part, whole) {
  const p = num(part), w = num(whole);
  if (p === null || w === null || w <= 0) return null;
  return Math.max(0, Math.min(100, (p / w) * 100));
}

/** Calendar date "YYYY-MM-DD" → "25 Nov 2026". Invalid → fallback. */
export function date(v, fallback = NO_DATA, opts = { day: 'numeric', month: 'short', year: 'numeric' }) {
  const s = str(v);
  if (!s || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return fallback;
  const d = new Date(`${s}T12:00:00Z`);
  return Number.isNaN(d.getTime()) ? fallback : new Intl.DateTimeFormat('en-GB', { ...opts, timeZone: 'UTC' }).format(d);
}

/** Timestamp → "25 Nov, 14:05" in the owner's timezone. */
export function when(v, tz = 'Europe/London', fallback = NO_DATA) {
  const s = str(v);
  const d = s ? new Date(s) : null;
  if (!d || Number.isNaN(d.getTime())) return fallback;
  return new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: tz }).format(d);
}

/** Today's calendar date in the owner's timezone, "YYYY-MM-DD". */
export function localToday(tz = 'Europe/London', now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

export function longDate(tz = 'Europe/London', now = new Date()) {
  return new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: tz }).format(now);
}

export function ago(seconds) {
  const s = num(seconds);
  if (s === null) return null;
  if (s < 90) return `${Math.round(s)} s ago`;
  if (s < 5400) return `${Math.round(s / 60)} min ago`;
  return `${Math.round(s / 3600)} h ago`;
}
