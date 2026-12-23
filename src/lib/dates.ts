/** IST-aware date helpers. TMS re-attempt window: today .. today+3 (IST), excluding Sundays. */

export const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

export interface IstParts {
  iso: string;
  y: number;
  m: number;
  d: number;
  weekday: number; // 0 = Sunday
}

export function istParts(nowMs: number = Date.now()): IstParts {
  const d = new Date(nowMs + IST_OFFSET_MS);
  const y = d.getUTCFullYear();
  const m = d.getUTCMonth() + 1;
  const day = d.getUTCDate();
  const iso = `${y.toString().padStart(4, '0')}-${m.toString().padStart(2, '0')}-${day
    .toString()
    .padStart(2, '0')}`;
  return { iso, y, m, d: day, weekday: d.getUTCDay() };
}

export function todayIso(nowMs: number = Date.now()): string {
  return istParts(nowMs).iso;
}

export function addDaysIso(iso: string, days: number): string {
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return `${dt.getUTCFullYear().toString().padStart(4, '0')}-${(dt.getUTCMonth() + 1)
    .toString()
    .padStart(2, '0')}-${dt.getUTCDate().toString().padStart(2, '0')}`;
}

export function weekdayOfIso(iso: string): number {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

export function diffDays(fromIso: string, toIso: string): number {
  const [fy, fm, fd] = fromIso.split('-').map(Number);
  const [ty, tm, td] = toIso.split('-').map(Number);
  const a = Date.UTC(fy, fm - 1, fd);
  const b = Date.UTC(ty, tm - 1, td);
  return Math.round((b - a) / 86_400_000);
}

/** All dates currently allowed by the TMS: today..today+3 IST, no Sundays. */
export function allowedDates(nowMs: number = Date.now()): string[] {
  const today = todayIso(nowMs);
  const out: string[] = [];
  for (let i = 0; i <= 3; i++) {
    const iso = addDaysIso(today, i);
    if (weekdayOfIso(iso) !== 0) out.push(iso);
  }
  return out;
}

export function isAllowedDate(iso: string, nowMs: number = Date.now()): boolean {
  const today = todayIso(nowMs);
  const diff = diffDays(today, iso);
  return diff >= 0 && diff <= 3 && weekdayOfIso(iso) !== 0;
}

/**
 * Given a date the customer asked for that is outside the allowed window or a
 * Sunday, pick the closest sensible allowed alternative.
 */
export function nearestAllowedDate(requestedIso: string, nowMs: number = Date.now()): string {
  const allowed = allowedDates(nowMs);
  if (allowed.length === 0) return addDaysIso(todayIso(nowMs), 1);
  if (isAllowedDate(requestedIso, nowMs)) return requestedIso;
  const today = todayIso(nowMs);
  const reqDiff = diffDays(today, requestedIso);
  if (weekdayOfIso(requestedIso) === 0) {
    // Sunday -> prefer the preceding Saturday if it is in the window, else Monday.
    const sat = addDaysIso(requestedIso, -1);
    if (isAllowedDate(sat, nowMs)) return sat;
    const mon = addDaysIso(requestedIso, 1);
    if (isAllowedDate(mon, nowMs)) return mon;
  }
  if (reqDiff > 3) {
    // Too far ahead: offer the latest allowed date in the window.
    return allowed[allowed.length - 1];
  }
  if (reqDiff < 0) return allowed[0];
  return allowed[0];
}

const LOCALES: Record<string, string> = {
  en: 'en-IN',
  hinglish: 'en-IN',
  hi: 'hi-IN',
  ta: 'ta-IN',
};

export function formatDate(iso: string, lang: string): string {
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  try {
    return new Intl.DateTimeFormat(LOCALES[lang] || 'en-IN', {
      weekday: 'short',
      day: 'numeric',
      month: 'short',
      timeZone: 'UTC',
    }).format(dt);
  } catch {
    return iso;
  }
}

export function formatDateLong(iso: string, lang: string): string {
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  try {
    return new Intl.DateTimeFormat(LOCALES[lang] || 'en-IN', {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      timeZone: 'UTC',
    }).format(dt);
  } catch {
    return iso;
  }
}

export function formatIstDateTime(ms: number): string {
  const d = new Date(ms + IST_OFFSET_MS);
  const pad = (n: number) => n.toString().padStart(2, '0');
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(
    d.getUTCMinutes(),
  )} IST`;
}
