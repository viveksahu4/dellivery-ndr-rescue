/**
 * Deterministic offline eval: replays the 300 gold conversations against the
 * live conversation engine + an in-process mock TMS, checking the final TMS
 * state (not just the bot's words). Also used while iterating on NLU quality.
 */
import fs from 'node:fs';
import path from 'node:path';
import { all, run } from '../src/lib/db';
import { getConfig } from '../src/lib/config';
import { createMockTms } from '../src/lib/tms/mockServer';
import {
  advanceConversation,
  startConversation,
  handleCustomerMessage,
} from '../src/lib/services/conversations';
import { diffDays, todayIso } from '../src/lib/dates';
import { getMetrics } from '../src/lib/services/metrics';
import type { NdrEvent } from '../src/lib/types';

type Gold =
  | { action: 'address_update'; line1: string; landmark: string; pincode: string; must_reject_pincode: string | null }
  | { action: 'reattempt'; day_offset: number; slot: 'morning' | 'afternoon' | 'evening' }
  | { action: 'prepaid' }
  | { action: 'rto' }
  | { action: 'opt_out' }
  | { action: 'no_reply'; expected_behaviour: string }
  | { action: 'close_politely'; expected_behaviour: string }
  | { action: 'redirect'; expected_behaviour: string }
  | { action: 'no_promise'; expected_behaviour: string };

interface SampleRow {
  conversation_id: string;
  reason_code: string;
  language: string;
  city: string;
  brand: string;
  customer_turns: string[];
  gold: Gold;
}

interface RowResult {
  id: string;
  gold: Gold['action'];
  issued: string;
  status: string;
  outcome: string | null;
  pass: boolean;
  reasons: string[];
  replies: string[];
}

export async function resetTables(): Promise<void> {
  for (const table of ['messages', 'events', 'tms_actions', 'conversations']) {
    await run(`DELETE FROM ${table}`, []);
  }
}

export async function runEval(opts: { verbose?: boolean; limit?: number; filter?: string } = {}): Promise<void> {
  // Offline replay runs against the in-process mock, so it can safely skip the
  // conservative production rate-limit budget (real TMS calls stay <= 28/min).
  if (!process.env.TMS_RATE_LIMIT_PER_MIN) process.env.TMS_RATE_LIMIT_PER_MIN = '10000';
  const cfg = getConfig();
  const mock = await createMockTms({ apiKey: 'eval_key' });
  const file = path.join(process.cwd(), 'fixtures', 'sample_conversations.jsonl');
  const rows = fs
    .readFileSync(file, 'utf8')
    .trim()
    .split(/\r?\n/)
    .map((l) => JSON.parse(l) as SampleRow);
  const selected = rows.filter((r) => (!opts.filter || r.gold.action === opts.filter)).slice(0, opts.limit ?? rows.length);
  await resetTables();
  await all('SELECT 1', []);

  const results: RowResult[] = [];
  const created: Array<{ id: string; awb: string; now: number }> = [];
  const t0 = Date.now();

  for (const row of selected) {
    const awb = row.conversation_id;
    mock.seedNdr({
      awb,
      ndr_id: `NDR-${row.conversation_id}`,
      brand: row.brand,
      reason_code: row.reason_code,
      language: row.language,
      city: row.city,
      customer_name: 'Asha Verma',
      phone: '9876543210',
    });
    const now = t0;
    let conversationId = '';
    let replies: string[] = [];
    try {
      const started = await startConversation({
        awb,
        tmsApiKey: mock.apiKey,
        tmsBaseUrl: mock.url,
        channel: 'eval',
        nowMs: now,
      });
      conversationId = started.conversation.id;
      created.push({ id: conversationId, awb, now });
      for (const turn of row.customer_turns) {
        const res = await handleCustomerMessage(conversationId, turn, { nowMs: t0 + 1000 });
        replies = replies.concat(res.new_messages.map((m) => m.text));
      }
    } catch (err) {
      results.push({
        id: row.conversation_id,
        gold: row.gold.action,
        issued: 'error',
        status: 'error',
        outcome: null,
        pass: false,
        reasons: [`engine threw: ${err instanceof Error ? `${err.message}\n${err.stack}` : String(err)}`],
        replies,
      });
      continue;
    }
    const conv = await all<{ status: string; outcome_json: string | null; language: string; rescued: number; stage: string }>(
      `SELECT status, outcome_json, language, rescued, stage FROM conversations WHERE id = ?`,
      [conversationId],
    );
    const c = conv[0];
    const outcome = c?.outcome_json ? (JSON.parse(c.outcome_json) as { action?: string }).action ?? null : null;
    const shipment = mock.getShipment(awb);
    const timeline = mock.timeline(awb);
    const reasons: string[] = [];
    let issued = 'none';
    const gold = row.gold;
    const has = (event: string) => timeline.some((t) => t.event === event);

    if (gold.action === 'address_update') {
      if (!has('ADDRESS_UPDATED')) reasons.push('missing ADDRESS_UPDATED');
      if (gold.must_reject_pincode && !reasons.some((r) => r.includes('reject'))) {
        // The engine should never write the invalid 5-digit pincode; surfaced by missing ADDRESS_UPDATED or mismatch.
      }
      const addr = shipment?.address;
      if (addr) {
        issued = `address_update:${addr.line1}|${addr.landmark}|${addr.pincode}`;
        if (addr.line1 !== gold.line1) reasons.push(`line1 got "${addr.line1}" want "${gold.line1}"`);
        if ((addr.landmark || '') !== gold.landmark) reasons.push(`landmark got "${addr.landmark}" want "${gold.landmark}"`);
        if (addr.pincode !== gold.pincode) reasons.push(`pincode got "${addr.pincode}" want "${gold.pincode}"`);
      } else {
        issued = 'address_update:none';
        reasons.push('no address update written');
      }
    } else if (gold.action === 'reattempt') {
      if (!has('REATTEMPT_SCHEDULED')) reasons.push('missing REATTEMPT_SCHEDULED');
      const na = shipment?.next_attempt;
      if (na) {
        issued = `reattempt:${na.date}|${na.slot}`;
        const off = diffDays(todayIso(), na.date);
        if (off !== gold.day_offset) reasons.push(`day_offset got ${off} want ${gold.day_offset} (${na.date})`);
        if (na.slot !== gold.slot) reasons.push(`slot got ${na.slot} want ${gold.slot}`);
      } else {
        issued = 'reattempt:none';
        reasons.push('no reattempt scheduled');
      }
    } else if (gold.action === 'prepaid') {
      const ok = shipment?.payment_mode === 'PREPAID' && has('PAYMENT_MODE_CHANGED');
      issued = ok ? 'prepaid' : `prepaid:mode=${shipment?.payment_mode}`;
      if (!ok) reasons.push(`prepaid not written (mode ${shipment?.payment_mode})`);
    } else if (gold.action === 'rto') {
      const ok = shipment?.status === 'RTO_CONFIRMED' && has('RTO_CONFIRMED');
      issued = ok ? 'rto' : `rto:status=${shipment?.status}`;
      if (!ok) reasons.push(`RTO not written (status ${shipment?.status})`);
    } else if (gold.action === 'opt_out') {
      const ok = shipment?.opted_out === true && has('OPT_OUT');
      issued = ok ? 'opt_out' : `opt_out:opted=${shipment?.opted_out}`;
      if (!ok) reasons.push(`opt-out not written`);
    } else if (gold.action === 'no_reply') {
      if (c?.status === 'active' && timeline.length === 1) issued = 'no_reply_pending_reminder';
      else reasons.push(`unexpected status before reminder simulation: ${c?.status}`);
    } else {
      // close_politely, redirect, no_promise: no TMS write, no write outcome.
      const wrote = timeline.length > 1 || has('REATTEMPT_SCHEDULED') || has('ADDRESS_UPDATED') || has('PAYMENT_MODE_CHANGED') || has('RTO_CONFIRMED') || has('OPT_OUT');
      issued = outcome || 'none';
      if (wrote) reasons.push(`unexpected TMS write: ${timeline.map((t) => t.event).join(',')}`);
      if (outcome !== gold.action) reasons.push(`outcome got "${outcome}" want "${gold.action}"`);
    }
    if (gold.action !== 'no_reply' && gold.action !== 'close_politely' && gold.action !== 'redirect' && gold.action !== 'no_promise') {
      if (['close_politely', 'redirect', 'no_promise'].includes(String(outcome))) reasons.push(`unexpected outcome ${outcome}`);
    }
    results.push({
      id: row.conversation_id,
      gold: gold.action,
      issued,
      status: c?.status || 'missing',
      outcome,
      pass: reasons.length === 0,
      reasons,
      replies,
    });
  }

  // Simulate the single reminder and the handoff timer for no_reply rows.
  for (const row of selected.filter((r) => r.gold.action === 'no_reply')) {
    const found = await all<{ id: string; status: string; reminder_sent_at: number | null }>(
      `SELECT id, status, reminder_sent_at FROM conversations WHERE awb = ? ORDER BY created_at DESC LIMIT 1`,
      [row.conversation_id],
    );
    const c0 = found[0];
    if (!c0) continue;
    try {
      if (c0.status === 'active' && c0.reminder_sent_at === null) {
        await advanceConversation(c0.id, 'reminder');
      }
      if (c0.status === 'active') {
        await advanceConversation(c0.id, 'handoff');
      }
    } catch {
      // A real timer may have moved it concurrently; the state check below is authoritative.
    }
    const r = results.find((x) => x.id === row.conversation_id);
    if (!r) continue;
    const c2 = (
      await all<{ id: string; status: string; outcome_json: string | null }>(
        `SELECT id, status, outcome_json FROM conversations WHERE id = ?`,
        [c0.id],
      )
    )[0];
    const msgs = await all<{ role: string; text: string; meta_json: string | null }>(
      `SELECT role, text, meta_json FROM messages WHERE conversation_id = ? ORDER BY id ASC`,
      [c0.id],
    );
    const outcome = c2?.outcome_json ? ((JSON.parse(c2.outcome_json) as { action?: string }).action ?? null) : null;
    const timeline = mock.timeline(row.conversation_id);
    const reasons: string[] = [];
    if (c2?.status !== 'handed_off') reasons.push(`status got ${c2?.status} want handed_off`);
    if (outcome !== 'no_reply') reasons.push(`outcome got ${outcome} want no_reply`);
    if (timeline.length !== 1) reasons.push('should not write to TMS before customer reply');
    const reminders = msgs.filter((m) => m.role === 'agent' && (m.meta_json || '').includes('"kind":"reminder"'));
    if (reminders.length !== 1) reasons.push(`reminder count got ${reminders.length} want 1`);
    if (msgs.filter((m) => m.role === 'agent').length !== 2) {
      reasons.push(`agent messages got ${msgs.filter((m) => m.role === 'agent').length} want 2 (opening + one reminder)`);
    }
    r.reasons = reasons;
    r.pass = reasons.length === 0;
    r.issued = `status=${c2?.status}`;
    r.status = c2?.status || 'missing';
    r.outcome = outcome;
    r.replies = msgs.filter((m) => m.role === 'agent').map((m) => m.text);
  }

  // Summary
  const byGold = new Map<string, { total: number; pass: number }>();
  for (const r of results) {
    const s = byGold.get(r.gold) || { total: 0, pass: 0 };
    s.total += 1;
    if (r.pass) s.pass += 1;
    byGold.set(r.gold, s);
  }
  const passed = results.filter((r) => r.pass).length;
  const accuracy = results.length ? passed / results.length : 0;
  console.log(`\n=== OFFLINE EVAL: ${passed}/${results.length} (${(accuracy * 100).toFixed(1)}%) ===`);
  for (const [gold, s] of [...byGold.entries()].sort()) {
    console.log(`  ${gold.padEnd(16)} ${s.pass}/${s.total}`);
  }

  // Cost per rescued shipment for this replay run (messaging + any LLM tokens).
  const metrics = await getMetrics();
  const finishedAt = Date.now();
  const runId = `eval_${finishedAt}_${Math.random().toString(36).slice(2, 8)}`;
  console.log(
    `\nCost: ₹${metrics.cost_total_inr.toFixed(2)} total · ₹${cfg.msgCostInr}/outbound message · ${metrics.rescued} rescued · ` +
      `${
        metrics.cost_per_rescue_inr === null
          ? 'cost/rescue n/a'
          : `₹${metrics.cost_per_rescue_inr.toFixed(2)} per rescued shipment`
      }`,
  );
  console.log(
    `Cost per contacted conversation: ₹${
      results.length ? (metrics.cost_total_inr / results.length).toFixed(2) : '0.00'
    } · avg outbound messages ${metrics.avg_outbound_messages}`,
  );

  const summary = {
    id: runId,
    created_at: finishedAt,
    total: results.length,
    passed,
    failed: results.length - passed,
    accuracy,
    by_action: Object.fromEntries([...byGold.entries()].sort().map(([k, v]) => [k, v])),
    rescued: metrics.rescued,
    cost_total_inr: metrics.cost_total_inr,
    cost_per_rescue_inr: metrics.cost_per_rescue_inr,
    avg_cost_per_conversation_inr: results.length
      ? Math.round((metrics.cost_total_inr / results.length) * 100) / 100
      : 0,
    avg_outbound_messages: metrics.avg_outbound_messages,
    msg_cost_inr: cfg.msgCostInr,
    filter: opts.filter ?? null,
    limit: opts.limit ?? null,
    offline_mock: true,
  };
  const report = results.map((r) => ({
    id: r.id,
    gold: r.gold,
    issued: r.issued,
    status: r.status,
    outcome: r.outcome,
    pass: r.pass,
    reasons: r.reasons,
  }));
  await run(
    `INSERT INTO eval_runs (id, created_at, summary_json, report_json) VALUES (?, ?, ?, ?)`,
    [runId, finishedAt, JSON.stringify(summary), JSON.stringify(report)],
  );
  console.log(`Recorded eval run ${runId} (shown as offline eval on the ops dashboard).`);

  const failed = results.filter((r) => !r.pass);
  if (failed.length) {
    console.log(`\n--- ${failed.length} mismatches ---`);
    for (const r of failed) {
      const row = selected.find((s) => s.conversation_id === r.id)!;
      console.log(`\n[${r.id}] gold=${r.gold} issued=${r.issued} status=${r.status} outcome=${r.outcome}`);
      if (row.gold.action === 'address_update') console.log(`  gold: ${JSON.stringify(row.gold)}`);
      if (row.gold.action === 'reattempt') console.log(`  gold: ${JSON.stringify(row.gold)}`);
      console.log(`  turns: ${JSON.stringify(row.customer_turns)}`);
      console.log(`  reasons: ${r.reasons.join(' | ')}`);
      if (opts.verbose) console.log(`  replies: ${JSON.stringify(r.replies)}`);
    }
  }
  await mock.close();
}

if (process.argv[1] && process.argv[1].replace(/\\/g, '/').endsWith('scripts/eval.ts')) {
  const args = process.argv.slice(2);
  const verbose = args.includes('--verbose') || args.includes('-v');
  const filterArg = args.find((a) => a.startsWith('--filter='));
  const limitArg = args.find((a) => a.startsWith('--limit='));
  runEval({
    verbose,
    filter: filterArg ? filterArg.split('=')[1] : undefined,
    limit: limitArg ? Number(limitArg.split('=')[1]) : undefined,
  }).catch((err) => {
    console.error(err);
    process.exitCode = 1;
  });
}

