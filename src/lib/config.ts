/**
 * Central runtime configuration. Nothing secret is ever returned to clients
 * except the ops console's own config (never TMS / LLM keys).
 */
import path from 'node:path';

function num(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  const n = Number(raw);
  return Number.isFinite(n) ? n : fallback;
}

export const DEFAULT_TMS_BASE_URL = 'https://d2fx6o52qv8n2b.cloudfront.net';

export function getConfig() {
  const isServerless = Boolean(process.env.VERCEL);
  const localDbFile = path.join(process.cwd(), 'data', 'dellivery.db');
  const localUrl = `file:${isServerless ? '/tmp/dellivery.db' : localDbFile}`;
  return {
    tmsBaseUrl: (process.env.TMS_BASE_URL || DEFAULT_TMS_BASE_URL).replace(/\/+$/, ''),
    tmsApiKey: process.env.TMS_API_KEY || '',
    tmsRateLimitPerMin: num('TMS_RATE_LIMIT_PER_MIN', 28),
    tmsMaxRetries: num('TMS_MAX_RETRIES', 4),
    dbUrl: process.env.TURSO_DATABASE_URL || process.env.LIBSQL_URL || localUrl,
    dbAuthToken: process.env.TURSO_AUTH_TOKEN || process.env.LIBSQL_AUTH_TOKEN || undefined,
    isServerless,
    opsUsername: process.env.OPS_USERNAME || 'ops',
    opsPassword: process.env.OPS_PASSWORD || 'dellivery-demo',
    authSecret: process.env.AUTH_SECRET || 'dev-only-change-me-dellivery',
    reminderDelayMs: num('REMINDER_DELAY_MS', 20 * 60 * 1000),
    reminderHandoffMs: num('REMINDER_HANDOFF_MS', 30 * 60 * 1000),
    evalReminderDelayMs: num('EVAL_REMINDER_DELAY_MS', 20_000),
    evalReminderHandoffMs: num('EVAL_REMINDER_HANDOFF_MS', 20_000),
    msgCostInr: num('MSG_COST_INR', 0.45),
    llm: {
      enabled: Boolean(process.env.LLM_API_KEY && process.env.LLM_ENABLED !== 'false'),
      apiKey: process.env.LLM_API_KEY || '',
      baseUrl: (process.env.LLM_BASE_URL || 'https://api.openai.com/v1').replace(/\/+$/, ''),
      model: process.env.LLM_MODEL || 'gpt-4o-mini',
      inputCostPerMTokUsd: num('LLM_INPUT_COST_PER_MTOK_USD', 0.15),
      outputCostPerMTokUsd: num('LLM_OUTPUT_COST_PER_MTOK_USD', 0.6),
      usdToInr: num('USD_TO_INR', 84),
    },
    autoStartLimit: num('AUTO_START_LIMIT', 0),
    appUrl: (process.env.APP_URL || 'http://localhost:3000').replace(/\/+$/, ''),
  };
}

export type AppConfig = ReturnType<typeof getConfig>;
