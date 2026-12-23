/** Structured, PII-safe console logging. */
import { sanitizeForLog } from './pii';

type Level = 'info' | 'warn' | 'error';

function write(level: Level, msg: string, data?: unknown): void {
  const line: Record<string, unknown> = {
    ts: new Date().toISOString(),
    level,
    msg,
  };
  if (data !== undefined) line.data = sanitizeForLog(data);
  const out = level === 'error' ? console.error : level === 'warn' ? console.warn : console.log;
  out(JSON.stringify(line));
}

export function logInfo(msg: string, data?: unknown): void {
  if (process.env.LOG_SILENT === '1') return;
  write('info', msg, data);
}
export function logWarn(msg: string, data?: unknown): void {
  if (process.env.LOG_SILENT === '1') return;
  write('warn', msg, data);
}
export function logError(msg: string, data?: unknown): void {
  write('error', msg, data);
}
