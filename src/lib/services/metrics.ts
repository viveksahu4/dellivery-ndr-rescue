/** Ops metrics computed from conversation rows + latest eval run. */
import { all } from '../db';
import { mapConversationRow, estimateConversationCostInr } from './store';
import type { Metrics } from '../types';

interface EvalRow {
  id: string;
  created_at: number;
  summary_json: string;
}

export interface EvalSummaryLite {
  id: string;
  created_at: number;
  accuracy: number;
  total: number;
  passed: number;
  cost_per_rescue_inr?: number | null;
}

export async function getLatestEvalSummary(): Promise<EvalSummaryLite | null> {
  const row = (
    await all<EvalRow>(`SELECT id, created_at, summary_json FROM eval_runs ORDER BY created_at DESC LIMIT 1`, [])
  )[0];
  if (!row) return null;
  try {
    const s = JSON.parse(row.summary_json) as Record<string, unknown>;
    return {
      id: row.id,
      created_at: Number(row.created_at),
      accuracy: Number(s.accuracy ?? 0),
      total: Number(s.total ?? 0),
      passed: Number(s.passed ?? 0),
      cost_per_rescue_inr: s.cost_per_rescue_inr === undefined ? null : (s.cost_per_rescue_inr as number | null),
    };
  } catch {
    return null;
  }
}

export function median(values: number[]): number | null {
  if (!values.length) return null;
  const sorted = values.slice().sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
}

export async function getMetrics(): Promise<Metrics> {
  const rows = await all(`SELECT * FROM conversations`, []);
  const convs = rows.map((r) => mapConversationRow(r, false));
  const latestEval = await getLatestEvalSummary();

  const contacted = convs.length;
  let rescued = 0;
  let rtoConfirmed = 0;
  let optedOut = 0;
  let humanQueue = 0;
  let active = 0;
  let closedNoAction = 0;
  let reminderSent = 0;
  let totalMessages = 0;
  let outboundTotal = 0;
  let costTotal = 0;
  const resolveTimes: number[] = [];
  const byOutcome: Record<string, number> = {};
  const byReason: Record<string, { total: number; rescued: number }> = {};
  const byLanguage: Record<string, { total: number; rescued: number }> = {};

  for (const c of convs) {
    const outcomeAction = c.outcome?.action || 'pending';
    const outcomeStatus = c.outcome?.status || (outcomeAction === 'pending' ? 'pending' : 'confirmed');
    const isRescue =
      Boolean(c.rescued) ||
      (outcomeStatus === 'confirmed' &&
        (outcomeAction === 'reattempt' || outcomeAction === 'address_update' || outcomeAction === 'prepaid'));
    if (isRescue) rescued += 1;
    if (outcomeAction === 'rto' && outcomeStatus === 'confirmed') rtoConfirmed += 1;
    if (outcomeAction === 'opt_out' && outcomeStatus === 'confirmed') optedOut += 1;
    if (['handed_off', 'human', 'write_failed'].includes(c.status)) humanQueue += 1;
    if (c.status === 'active') active += 1;
    if (c.status === 'closed_abuse' || ['close_politely', 'redirect', 'no_promise'].includes(outcomeAction)) {
      closedNoAction += 1;
    }
    if (c.reminder_sent_at !== null) reminderSent += 1;
    totalMessages += c.inbound_count + c.outbound_count;
    outboundTotal += c.outbound_count;
    costTotal += estimateConversationCostInr(c);
    if (c.resolved_at !== null) resolveTimes.push(Math.max(0, c.resolved_at - c.created_at));

    byOutcome[outcomeAction] = (byOutcome[outcomeAction] || 0) + 1;
    const reasonKey = c.reason_code || 'UNKNOWN';
    byReason[reasonKey] = byReason[reasonKey] || { total: 0, rescued: 0 };
    byReason[reasonKey].total += 1;
    if (isRescue) byReason[reasonKey].rescued += 1;
    const langKey = c.language || 'en';
    byLanguage[langKey] = byLanguage[langKey] || { total: 0, rescued: 0 };
    byLanguage[langKey].total += 1;
    if (isRescue) byLanguage[langKey].rescued += 1;
  }

  const resolved = rescued + rtoConfirmed + optedOut;
  return {
    contacted,
    resolved,
    rescued,
    rescued_pct: contacted ? Math.round((rescued / contacted) * 1000) / 10 : 0,
    rto_confirmed: rtoConfirmed,
    opted_out: optedOut,
    human_queue: humanQueue,
    active,
    closed_no_action: closedNoAction,
    median_time_to_resolve_ms: median(resolveTimes),
    avg_outbound_messages: contacted ? Math.round((outboundTotal / contacted) * 10) / 10 : 0,
    total_messages: totalMessages,
    cost_total_inr: Math.round(costTotal * 100) / 100,
    cost_per_rescue_inr: rescued ? Math.round((costTotal / rescued) * 100) / 100 : null,
    reminder_sent: reminderSent,
    by_outcome: byOutcome,
    by_reason: byReason,
    by_language: byLanguage,
    eval_accuracy: latestEval?.accuracy ?? null,
  };
}
