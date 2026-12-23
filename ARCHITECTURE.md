# Architecture — Dellivery NDR Rescue

## 1. System overview

A single Next.js 16 (App Router, React 19, TypeScript) application serves the customer chat, the ops console, the eval hooks, and the internal API. The conversation engine is a deterministic state machine with multilingual NLU and templates; a TMS client handles resilience and idempotent write-backs; persistence is libSQL (local SQLite file by default, Turso in serverless deployments).

```mermaid
flowchart LR
  subgraph Channels
    C[Customer<br/>/chat, /api/chat/*]
    O[Ops desk<br/>/ops, /api/conversations/*]
    H[Eval harness<br/>/api/eval/*]
    CR[Cron / sweeper<br/>/api/cron/reminders]
  end

  subgraph Next["Next.js app (route handlers + UI)"]
    API[API routes]
    UI[Landing / Chat UI / Ops UI / Brand settings]
  end

  subgraph Core["Conversation core"]
    ENG[Engine<br/>src/lib/services/conversations.ts]
    NLU[Deterministic NLU<br/>lang, intents, dates, address]
    TPL[Templates<br/>en / hi / hinglish / ta + tones]
    BC[Brand config<br/>tone, allowed actions, languages]
    MET[Metrics + cost]
  end

  subgraph TMS["TMS integration"]
    TC[TMS client<br/>rate limit, retries, 429, pagination]
    ACT[Actions<br/>idempotency keys, ledger, guards]
    SYNC[Feed sync + webhook]
  end

  DB[(libSQL / SQLite / Turso)]
  TMSAPI[(Hosted TMS)]
  MOCK[(Mock TMS for tests/eval)]
  SCRIPTS[scripts: eval, eval:live, smoke, mock:tms]

  C --> API
  O --> UI
  O --> API
  H --> API
  CR --> ENG
  API --> ENG
  ENG --> NLU
  ENG --> TPL
  ENG --> BC
  ENG --> MET
  ENG --> ACT
  ACT --> TC
  TC --> TMSAPI
  SYNC --> TC
  API --> SYNC
  ENG --> DB
  MET --> DB
  BC --> DB
  ACT --> DB
  SYNC --> DB
  SCRIPTS --> ENG
  SCRIPTS --> MOCK
```

### Main components

| Area | Files | Responsibility |
| --- | --- | --- |
| UI | `src/app/page.tsx`, `src/app/login`, `src/app/chat`, `src/app/ops`, `src/components/*`, `src/app/globals.css` | Landing page, WhatsApp-style customer chat, ops login, live rescue dashboard, conversation detail with human takeover, brand settings editor |
| API routes | `src/app/api/**` | Eval hooks, chat, ops conversations, metrics, brand configs, TMS sync/webhook/sandbox, cron, auth session |
| Engine | `src/lib/services/conversations.ts` | Per-conversation lock, flow selection per reason, state machine, confirm-before-write, allow-list enforcement, failure handling, reminders, takeover, write-back |
| NLU | `src/lib/agent/lang.ts`, `intents.ts`, `dates-nlu.ts`, `address-nlu.ts` | Language detection/fallback, intent classification (confirm/decline/refusal/abuse/STOP/no-promise/off-topic/greetings), date and slot parsing with IST window, address/pincode/landmark extraction |
| Templates | `src/lib/agent/templates.ts` | Localized replies in English, Hindi, Hinglish, Tamil; tone framing; reminder text by pending state; safe no-promise / opt-out / abuse copy |
| Brand config | `src/lib/brandConfig.ts` | Per-brand tone, allowed TMS actions, supported languages; seeded defaults for 10 brands |
| TMS client | `src/lib/tms/client.ts` | Rate limiter (~28/min default), bounded retries with backoff, 429 `Retry-After`, timeout, wire-format validation, pagination (`iterateNdr`), pincode cache/invalidate, webhook registration, sandbox NDR |
| Actions | `src/lib/tms/actions.ts` | Deterministic action keys, durable `tms_actions` ledger, shipment-state guards, reconcile on dropped responses |
| Sync | `src/lib/services/sync.ts` | Paginated open/closed NDR feed upsert, sync state/audit events, optional auto-start, recursive webhook AWB extraction |
| Storage | `src/lib/db.ts`, `src/lib/services/store.ts` | libSQL client, schema creation + brand seed, conversation/message/event/feed CRUD, public/ops projections |
| Metrics | `src/lib/services/metrics.ts` | Contacted, rescued, rescued %, resolved, median time to resolve, by outcome/reason/language, reminders, handoff queue, ₹ cost and cost per rescue, latest eval summary |
| Safety utilities | `src/lib/pii.ts`, `logger.ts`, `auth.ts` | PII masking and log sanitization, signed HttpOnly ops cookie |
| Scripts | `scripts/eval.ts`, `eval-live.ts`, `smoke.ts`, `mock-tms-server.ts` | 300-row offline eval, live HTTP eval through the exact hooks, smoke test, standalone mock TMS |

## 2. Conversation lifecycle

```mermaid
stateDiagram-v2
  [*] --> active: startConversation (opening message + reminder scheduled)
  active --> active: customer turn / NLU / clarify / counter-offer
  active --> closed_resolved: confirmed reattempt / address_update / prepaid written OK
  active --> closed_rto: confirmed RTO written OK
  active --> closed_optout: STOP -> TMS opt-out written
  active --> closed_abuse: abuse -> polite close
  active --> write_failed: TMS write error (pending kept, reminders cancelled)
  write_failed --> active: customer retries / ops
  active --> handed_off: one reminder, still no reply
  active --> human: ops takeover or human reply (bot silent)
  human --> active: release (bot resumes on next message)
```

Clarifications collected before confirmation:

- **Address issue / wrong address**: collect house/flat number (must contain a digit), landmark, city (defaults to NDR city), 6-digit pincode → validate format → `GET /v1/pincodes/{pin}` → show read-back confirmation → on affirmative write to TMS.
- **Not reachable / future delivery**: parse date (today to today+3 IST, no Sundays) and slot (morning/afternoon/evening). Out-of-window dates get a counter-offer; ambiguous slots re-ask; a changed date/slot while confirming re-proposes and re-confirms.
- **COD not ready**: opening offers prepaid. A plain "yes" or directive ("UPI link bhej do") executes prepaid; payment questions/cash-issue explanations ask a prepaid confirmation first, then write. Declines fall back to reattempt options.
- **Refused / "I never ordered this"**: refusal/cancel sets pending `rto_confirm` with a read-back; only affirmative writes RTO. A reversal while confirming routes back to reattempt.
- **Abuse**: immediate polite close (`closed_abuse`). **STOP**: immediate opt-out (`closed_optout`) written to TMS; no further replies ever.
- **Refund/discount requests**: detected as `no_promise`, outcome recorded, templated policy reply (never promises money/discounts); pending state kept so the delivery flow can continue.
- **Off-topic**: polite redirect, pending kept. Closed chats store future messages, never reply; a substantive new request reopens resolved/RTO chats as active (not opt-out/abuse); a late STOP still writes opt-out.

Every write is confirm-before-act except STOP and abuse close. Guardrails re-check brand allow-list, shipment state, and pincode before writing.

## 3. TMS integration and write idempotency

Action keys are deterministic and stable across retries/processes:

| Action | Endpoint | Idempotency key |
| --- | --- | --- |
| Re-attempt | `POST /v1/shipments/{awb}/reattempt` | `dlv:reattempt:{awb}:{date}:{slot}` |
| Address update | `POST /v1/shipments/{awb}/address` | `dlv:address:{awb}:{sha1(normalized fields)[:16]}` |
| Prepaid switch | `POST /v1/shipments/{awb}/payment-mode` | `dlv:prepaid:{awb}` |
| RTO | `POST /v1/shipments/{awb}/rto` | `dlv:rto:{awb}` |
| Opt-out | `POST /v1/shipments/{awb}/opt-out` | `dlv:optout:{awb}` |

Write path: `tms_actions` ledger → shipment-state guard (avoid illegal transitions/duplicate writes) → `POST` with `Idempotency-Key` → on ambiguous network/5xx failure (response dropped after apply), `GET /v1/shipments/{awb}` to reconcile, record success or retry with the **same** key. A cached ledger success short-circuits without another write. The mock TMS and hosted TMS both dedupe on the key.

Client resilience: minimum-interval limiter per key (default 28/min; env-configurable), exponential backoff on 5xx/network errors, bounded retries, `Retry-After` handling on 429, request timeout, validation error classification (`BAD_DATE`, `BAD_SLOT`, `BAD_PINCODE`, `BAD_ADDRESS`, `NOT_SERVICEABLE`). Feed sync follows `next_page` until exhausted or `maxPages`. Pincode lookups are cached locally; `NOT_SERVICEABLE` invalidates the cache entry before re-asking.

## 4. Data model

SQLite/libSQL schema, created lazily in `src/lib/db.ts`:

| Table | Purpose | Key columns |
| --- | --- | --- |
| `conversations` | One row per NDR chat; stores state machine snapshot, outcome, handoff/reminder timestamps, cost counters and TMS key/base URL (server-only) | `id` PK, `awb`, `status`, `stage`, `outcome_json`, `rescued`, `ndr_json`, `state_json`, `reminder_due_at`, `reminder_sent_at`, `handoff_due_at`, `handoff_reason`, `inbound_count`, `outbound_count`, `llm_tokens_in/out`, `eval_mode`, `channel`, `tms_key`, `tms_base_url` |
| `messages` | Chat transcript preserving role and metadata (`human`, `agent`, `customer`) | `id` PK autoincrement, `conversation_id`, `role`, `text`, `at`, `meta_json` |
| `events` | Append-only per-conversation audit timeline + sync/webhook/ops audit | `id` PK, `conversation_id`, `awb`, `type`, `detail`, `data_json`, `at` |
| `tms_actions` | Durable idempotency/reconciliation ledger | `idempotency_key` PK, `awb`, `conversation_id`, `action`, `params_json`, `status`, `response_json`, `attempts`, `last_error` |
| `ndr_feed` | Cached TMS NDR feed/webhook payloads with normalized status | `awb` PK, `ndr_id`, `brand`, `reason_code`, `status`, `payload_json`, `conversation_id` |
| `pincode_cache` | Serviceability results | `pincode` PK, `valid`, `serviceable`, `checked_at` |
| `brand_configs` | Per-brand settings, seeded for 10 brands | `brand` PK, `tone`, `allowed_actions` JSON, `languages` JSON, `updated_at` |
| `eval_runs` | Latest offline eval summary/report (surfaced on the dashboard) | `id` PK, `created_at`, `summary_json`, `report_json` |
| `sync_state` | Last sync summary and misc state | `key` PK, `value` JSON |

PII stays in `conversations.ndr_json` and `messages` inside the app DB. `events` and structured logs are sanitized (`sanitizeForLog`, `maskPiiInText`); list and public chat views mask names/phones; the authenticated detail API strips the stored TMS key (`has_tms_key` boolean instead).

## 5. Reminders, handoff, and takeover

- On start, an active conversation gets `reminder_due_at = now + delay` (production 20 min; eval-mode conversations use 20 s). Local runtime schedules per-conversation `setTimeout` timers (unref'd) plus a 3-second global sweeper. `/api/cron/reminders` exposes the same sweep for serverless schedulers.
- Sweeper sends **one** reminder only when `status='active'`, `inbound_count=0`, no reminder sent yet, and due. Reminder wording depends on the pending step and reason (address, schedule, COD prepaid, refusal, etc.).
- After the reminder, `handoff_due_at = reminder_sent_at + 30 min` (eval 20 s). If still silent, status becomes `handed_off`, outcome `no_reply`, `handoff_reason='no_reply_after_reminder'`, and ops sees it in the human queue.
- Any customer reply cancels timers/reminder. Ops `takeover` sets `human`, clears pending/timers, logs audit. Ops replies auto-takeover and store role `human`; bot stays silent while `human`/`handed_off`. `release` returns to `active` and reschedules nothing automatically; next customer message resumes the flow. Opt-out/abuse conversations cannot be messaged by ops.
- `advanceConversation(id, 'reminder' | 'handoff')` and `POST /api/conversations/{id}/advance` let ops/demos advance deterministic steps; re-sending a reminder returns 409.

## 6. Auth and access boundaries

- Ops UI/API use a signed session cookie `dlv_ops_session` (HMAC-SHA256, `HttpOnly`, `SameSite=Lax`, `Secure` only when the request is HTTPS/forwarded HTTPS). Credentials come from `OPS_USERNAME` / `OPS_PASSWORD` (defaults `ops` / `dellivery-demo` for the demo; override in production) and signing secret from `AUTH_SECRET`.
- Protected: `/ops/*` pages (redirect to `/login`), `/api/conversations/*`, `/api/metrics`, `/api/brand-configs`, `/api/tms/feed`, `/api/tms/sync`, `/api/tms/sandbox-ndr`, `/api/tms/register-webhook`.
- Intentionally unauthenticated: `/api/eval/*` (grader/test hooks, exact contract), `/api/chat/*` (public customer chat), `/api/auth/*`, `/api/tms/webhook` (TMS callback; write actions still require the eval/customer flow), `/api/cron/reminders` (protected by `CRON_SECRET` when set).
- Customer/eval callers never receive TMS keys; the eval hook uses the caller-provided key per conversation (`tms_key` column, never returned).

## 7. Deployment topology

| Option | Storage | Reminders | Notes |
| --- | --- | --- | --- |
| Local demo / Docker single Node server | SQLite file (`data/dellivery.db` or mounted volume) | In-process timers + sweeper; optional cron | Simplest; persistent file needed |
| Vercel + Turso | `TURSO_DATABASE_URL` + `TURSO_AUTH_TOKEN` | `/api/cron/reminders` via Vercel Cron/external scheduler (in-process timers are best-effort) | Set `AUTH_SECRET`, ops credentials, TMS key, `APP_URL`; webhook URL must be public |

The offline mock TMS (`scripts/mock-tms-server.ts`, `npm run mock:tms`) lets the full UI run without a hosted TMS key (`TMS_BASE_URL=http://127.0.0.1:4010`, `TMS_API_KEY=local-mock-key`).

## 8. Key trade-offs and decisions

1. **Deterministic NLU + state machine instead of an LLM-first agent.** Pros: reproducible 300/300 on fixtures, zero token cost, no PII leaves the app, exact control over policy promises and STOP, works with no external AI key. Cons: less flexible on unusual phrasing; addressed with broad intent/address/date regex+marker NLU and a future optional LLM adapter. LLM env settings exist only as a cost-model reserve; no LLM call is made today.
2. **Confirm-before-write** for reattempt/address/prepaid/RTO: prevents accidental TMS mutations from ambiguous messages; costs one extra turn. STOP and abuse close act immediately because waiting would violate legal/trust expectations.
3. **Deterministic idempotency keys + local ledger + GET reconcile** rather than relying on a queue: cheap, survives retries/process restarts, and no double reschedules even when TMS drops a response. In multi-instance serverless, the TMS key dedupe remains the source of truth; the ledger is best-effort per instance.
4. **Monolith Next.js + direct engine calls for eval** (not HTTP self-calls): the 300-row offline eval can run in seconds against an in-process mock TMS while the exact HTTP hook routes call the same engine. `eval:live` exercises the actual HTTP contract against a running server.
5. **Local SQLite/Turso** instead of Postgres: zero-ops local demo and easy serverless deploy; schema is simple. Trade-off: no row-level locking across instances; per-conversation async lock serializes turns in one process only, and TMS idempotency covers cross-instance write duplication.
6. **PII masking at boundaries, raw PII in app DB** for authenticated ops and correct replies: logs/events/public views are sanitized; prompts would use the same helpers if an LLM adapter is enabled later.
7. **Offline eval uses mock TMS, not the hosted sandbox**, so 300 conversations are deterministic and fast; live TMS behavior is checked with `eval:live` (which creates sandbox NDRs) and unit tests for retries/429/reconciliation.
8. **Reminder timers** are both in-process and pollable. This gives instant behavior locally and a durable/schedulable path (`/api/cron/reminders`) when ephemeral serverless instances cannot keep timers alive.

## 9. Known limitations / next steps

- Outbound voice calls, WhatsApp BSP delivery, and an optional PII-masked LLM fallback are not implemented in this pilot.
- Cross-instance conversation locking is not provided; for high concurrency on multi-instance hosting, add a distributed lock (e.g. Turso row lease) around conversation turns.
- Ops auth is a single shared username/password; production needs SSO/roles and per-brand scoping.
- Offline eval is a strong regression suite but reflects the 300 synthetic conversations; run `eval:live` and shadow traffic before measuring the real 4-week RTO outcome.
