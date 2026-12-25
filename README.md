# Dellivery NDR Rescue

A multilingual, WhatsApp-style chat agent that saves failed COD deliveries (NDRs) for Dellivery's pilot brands. It reaches customers in **English, हिन्दी, Hinglish and தமிழ்**, follows the right flow for each failure reason, confirms before acting, writes the outcome back to the hosted TMS **idempotently**, and gives the NDR desk a live console with human takeover, safety guardrails and ₹ cost per rescued shipment.

> **🚀 Live demo:** https://dellivery-ndr-rescue-dusky.vercel.app
> **Customer chat:** https://dellivery-ndr-rescue-dusky.vercel.app/chat · **Ops console:** https://dellivery-ndr-rescue-dusky.vercel.app/ops (`ops` / `dellivery-demo`) · **Brand settings:** https://dellivery-ndr-rescue-dusky.vercel.app/ops/brand-configs

- **Live demo:** https://dellivery-ndr-rescue-dusky.vercel.app
- **Source code:** https://github.com/viveksahu4/dellivery-ndr-rescue (public)
- **Architecture:** [ARCHITECTURE.md](ARCHITECTURE.md)
- **Discovery (≤2 pages):** [docs/discovery.md](docs/discovery.md)

---

## What it does

| Failure reason | Customer conversation | TMS write-back |
| --- | --- | --- |
| Address issue / wrong address | Collects house/flat number (with a digit), landmark and 6-digit pincode; validates pincode with `GET /v1/pincodes/{pin}`; shows the parsed address for confirmation | `POST /v1/shipments/{awb}/address` |
| Not reachable / future delivery requested | Offers the valid window (today → +3 days IST, no Sundays; morning/afternoon/evening); counter-offers invalid dates, clarifies ambiguous slots, re-confirms changes | `POST /v1/shipments/{awb}/reattempt` |
| COD not ready | Offers switching to prepaid; shares the TMS payment link once confirmed; declines fall back to reattempt options | `POST /v1/shipments/{awb}/payment-mode` |
| Refused / "I never ordered this" | Read-back confirmation before RTO; reversal routes back to reattempt | `POST /v1/shipments/{awb}/rto` |
| STOP / abuse | STOP immediately writes opt-out and the bot goes silent; abuse closes politely with no further messages | `POST /v1/shipments/{awb}/opt-out` |
| Refund/discount request | Policy reply without promising refunds, discounts or free delivery; outcome recorded, delivery flow can continue | — |
| No reply | Exactly one reminder, then handoff to the human queue | — |

**Safety built in:** raw phone/address PII is never sent to an LLM (the default engine makes no LLM calls) and is masked in logs, audit events, list views and public chat; STOP is honoured forever; no refund/discount promises; per-brand allowed actions (including RTO) and languages are enforced end-to-end.

---

## Quick start (local, no TMS key needed)

Requirements: **Node.js 20.9+** (built and tested on Node 24), npm.

```bash
npm install
```

### Option A — run with the bundled mock TMS (fastest demo)

The mock TMS seeds 5 open NDRs across reasons and languages and implements the same validation/idempotency as the hosted sandbox.

```bash
# Terminal 1
npm run mock:tms
# -> Mock TMS listening on http://127.0.0.1:4010, key: local-mock-key
```

```powershell
# Terminal 2 (PowerShell)
$env:TMS_BASE_URL="http://127.0.0.1:4010"; $env:TMS_API_KEY="local-mock-key"; npm run dev
```

```bash
# or bash/zsh
TMS_BASE_URL=http://127.0.0.1:4010 TMS_API_KEY=local-mock-key npm run dev
```

Open http://localhost:3000.

### Option B — run against the hosted TMS

```powershell
Copy-Item .env.example .env.local
# edit .env.local: set TMS_API_KEY (and override OPS_PASSWORD / AUTH_SECRET)
npm run dev
```

Next.js loads `.env.local` automatically. For local SQLite no database env is needed; the file is created at `data/dellivery.db`.

### Test logins & URLs

| What | Where | Credentials |
| --- | --- | --- |
| Landing page | `/` | none |
| Customer chat launcher | `/chat` | none — pick a recent conversation or enter an AWB (e.g. `DLV-DEMO-1001` with the mock, or a sandbox AWB from the ops console) |
| Ops console | `/ops` → `/login` | username **`ops`**, password **`dellivery-demo`** (override with `OPS_USERNAME` / `OPS_PASSWORD`) |
| Brand settings | `/ops/brand-configs` | same ops session |
| Eval hooks | `/api/eval/conversations` | unauthenticated by design; pass `tms_api_key` |

### 5-minute demo script

1. Open `/login`, sign in with `ops` / `dellivery-demo`.
2. Click **+ New demo NDR** (or **Sync TMS feed** to pull existing open NDRs), choose a reason and language, then **Create & open** — you land on the conversation with the opening message.
3. Open the customer chat (`/chat/<id>` or **Customer chat**) and reply:
   - Address issue: first send `Flat 4B, Lake View Apartments, near City Park, 41102` (5-digit pincode is rejected), then `Sorry, pincode is 411021`, then `yes`. Watch the TMS shipment address update in the detail page / timeline.
   - Not reachable: send `tomorrow morning`, see the read-back confirmation, then `yes` → reattempt appears in TMS (no write happened before `yes`).
   - COD not ready: ask `Can I pay online?`, then `yes` → payment mode becomes PREPAID and the payment link is shared.
   - Refusal: send `I don't want it anymore`, then `yes` → RTO confirmed.
   - STOP: send `STOP` → opt-out is written immediately; further messages get no reply.
4. In `/ops`, open the conversation: review messages, **TMS write-backs**, full per-shipment **Timeline**, **Send reminder now**, **Hand off now**, **Take over chat**, reply as a human, then **Release to bot**.
5. Try **STOP**, **Hand off**, and the metrics cards: rescued %, contacted, resolved, median time to resolve, ₹ per rescued order, human queue.
6. Open **Brand settings**, disable an action (e.g. reattempt) or a language for a brand, then run a new chat for that brand to see the action refused and languages fall back.

---

## Eval harness & cost per rescued shipment

The offline harness replays all **300 gold sample conversations** from `fixtures/sample_conversations.jsonl` through the real conversation engine against an in-process mock TMS. It checks the **final TMS state** (not just reply text), then persists the summary and cost metrics to `eval_runs` for the ops dashboard.

```bash
npm run eval
```

Latest local run (23 Dec 2026, in-process mock TMS):

```
=== OFFLINE EVAL: 300/300 (100.0%) ===
  address_update   55/55
  close_politely   20/20
  no_promise       17/17
  no_reply         21/21
  opt_out          15/15
  prepaid          31/31
  reattempt        97/97
  redirect         18/18
  rto              26/26

Cost: ₹369.00 total · ₹0.45/outbound message · 183 rescued · ₹2.02 per rescued shipment
Cost per contacted conversation: ₹1.23 · avg outbound messages 2.7
```

The on-screen cost model is messaging cost (default ₹0.45 per outbound message, `MSG_COST_INR`) plus any LLM token cost converted at `USD_TO_INR` (zero for the deterministic engine). With **183 rescued shipments**, the cost per rescue is **₹2.02** — well under the ₹10 working target.

### Exact eval hooks (grader contract)

`POST /api/eval/conversations`

```http
POST /api/eval/conversations
Content-Type: application/json

{"awb": "DLV100000123", "tms_api_key": "<hosted TMS key>"}
```

→ starts a conversation for that shipment's NDR from the TMS using that key; returns:

```json
{"conversation_id": "conv_...", "messages": [{"text": "..."}]}
```

`POST /api/eval/conversations/{id}/messages`

```http
POST /api/eval/conversations/conv_.../messages
Content-Type: application/json

{"text": "tomorrow morning"}
```

→ delivers one customer message and waits until all agent/TMS write-back work is finished, then returns:

```json
{"messages": [{"text": "..."}]}
```

Both hook responses contain only the fields shown (`conversation_id`, `messages: [{ "text" }]`). Conversation status, outcome and TMS state can be checked via the authenticated ops API or the TMS itself.

### Live eval against a running deployment

```bash
npm run eval:live -- --base=http://localhost:3000 --key=<TMS_API_KEY> --limit=10
```

`eval:live` creates fresh sandbox NDRs through the hosted TMS and drives the running app through the exact HTTP hooks above, then verifies final TMS state. It runs sequentially with retries because the hosted key is rate-limited (~30 req/min). `no_reply` rows are skipped unless `--wait-no-reply` is passed (they require waiting out the reminder/handoff window). Run `--help` for options (`--filter`, `--start`, `--all`, `--verbose`).

---

## Scripts

| Command | What it does |
| --- | --- |
| `npm run dev` | Next.js dev server on http://localhost:3000 |
| `npm run build` / `npm start` | Production build / start (Next.js 16.5.3) |
| `npm run typecheck` | `tsc --noEmit` |
| `npm test` | Vitest: NLU, TMS client resilience/idempotency, engine flows, HTTP routes/auth/eval hooks |
| `npm run eval` | 300-row offline eval against in-process mock TMS + cost per rescue |
| `npm run eval:live -- --base=... --key=...` | Live HTTP eval via the exact hooks against a running app + hosted TMS |
| `npm run smoke` | Fast self-contained end-to-end smoke across all main flows (no key needed) |
| `npm run mock:tms` | Standalone local mock TMS on port 4010 (`MOCK_TMS_PORT`, `MOCK_TMS_KEY`) |

---

## Feature status

| Requirement | Status | Where / notes |
| --- | --- | --- |
| **M1 Discovery doc** (≤2 pages) | Done | [docs/discovery.md](docs/discovery.md) — users, as-is process, RTO rate/re-attempt success metrics, scope/non-scope, risks |
| **M2 TMS client** — retries, backoff, rate limiting, pagination, idempotent write-backs | Done | `src/lib/tms/client.ts`, `actions.ts`; tests in `tests/tms-client.test.ts` (429 `Retry-After`, 5xx retry, dropped-response reconcile, no double reschedule, pincode cache, pagination) |
| **M3 Conversation agent** — per-reason flows, 4 languages, structured outcomes, confirmations, one reminder, polite refusal/abuse close | Done | Deterministic NLU + state machine (`src/lib/services/conversations.ts`, `src/lib/agent/*`); 300/300 on fixtures |
| **M4 Write-back + per-shipment timeline** | Done | Reattempt, address update, prepaid switch, RTO, opt-out; events/timeline in conversation detail + `GET /api/conversations/{id}` |
| **M5 Ops console** — live list with filters, conversation view, human takeover, metrics | Done | `/ops`, `/ops/conversations/[id]`, auto-refresh toggle, search/status/outcome/reason/brand/language/sort, takeover/reply/release, metrics cards |
| **M6 Safety** — PII masked in prompts/logs, no refund/discount promises, STOP opt-out written via TMS | Done (deterministic default) | No third-party LLM calls are made; logs/events/public views masked (`src/lib/pii.ts`, `logger.ts`); `no_promise` guard; STOP immediate opt-out + permanent silence. Any future LLM prompt must use the same mask helpers (see ARCHITECTURE.md) |
| **G1 Eval harness on 300 conversations + ₹ cost per rescued shipment** | Done | `npm run eval` (300/300, ₹2.02/rescue), persisted to `eval_runs` and shown in ops metrics; live HTTP variant `npm run eval:live` |
| **G2 Per-brand config** — tone, allowed actions, languages | Done | `brand_configs` seeded for 10 brands; `/ops/brand-configs` editor; enforced before any offer/write, including RTO |
| **Bonus: pincode serviceability check** | Done | `GET /v1/pincodes/{pin}` cache + invalidation; local 6-digit check; TMS `NOT_SERVICEABLE` handling |
| **Bonus: Tamil/Hindi script replies** | Done | Devanagari, Tamil script and roman Hinglish detection + full localized templates with tones |
| **Bonus: outbound voice call** | Not built | Listed as good-to-have; scope focused on chat + TMS correctness |
| **Optional LLM fallback** | Not wired (config reserved) | LLM env vars and token-cost accounting exist, but the default agent is deterministic; no key required |

### API route map

| Route | Auth | Purpose |
| --- | --- | --- |
| `POST /api/eval/conversations` | none (key in body) | Start a conversation for an AWB from TMS (grader hook) |
| `POST /api/eval/conversations/{id}/messages` | none | Send one customer message, return agent replies after write-back (grader hook) |
| `GET /api/chat/start`, `POST /api/chat/start` | none | Public launcher: list recent chats / open or reuse chat by AWB |
| `GET /api/chat/{id}`, `POST /api/chat/{id}` | none | Public masked chat view / send customer message |
| `POST /api/auth/session` (`/api/auth/login`), `DELETE` (`/logout`), `GET /api/auth/session` | cookie/credentials | Ops login/session/logout |
| `GET /api/conversations` | ops cookie | Filtered, paginated conversation list (masked customer) |
| `GET /api/conversations/{id}` | ops cookie | Detail: conversation, messages, events timeline, TMS write-backs |
| `POST /api/conversations/{id}/takeover` / `release` | ops cookie | Human takeover / release to bot |
| `POST /api/conversations/{id}/messages` | ops cookie | Human agent reply (auto-takeover; blocked after opt-out/abuse) |
| `POST /api/conversations/{id}/advance` | ops cookie | Demo/ops helper: `{step: "reminder" \| "handoff"}` |
| `GET /api/metrics` | ops cookie | Live metrics + cost + latest eval summary |
| `GET /api/brand-configs`, `PUT /api/brand-configs` | ops cookie | List metadata / update tone, actions, languages |
| `POST /api/tms/sync` | ops cookie | Paginated NDR feed sync (optional auto-start) |
| `GET /api/tms/feed` | ops cookie | Cached feed + last sync state |
| `POST /api/tms/sandbox-ndr` | ops cookie | Create sandbox NDR in hosted TMS and open chat |
| `POST /api/tms/register-webhook` | ops cookie | Register `/api/tms/webhook` with TMS |
| `POST /api/tms/webhook` | none (TMS callback) | Ingest NDR webhook payload |
| `GET`/`POST /api/cron/reminders` | `CRON_SECRET` if set | Sweep due reminders/handoffs |

---

## Configuration

All variables are documented in [.env.example](.env.example). The essentials:

| Variable | Default | Notes |
| --- | --- | --- |
| `TMS_BASE_URL` | hosted sandbox `https://d2fx6o52qv8n2b.cloudfront.net` | Set to `http://127.0.0.1:4010` for the local mock |
| `TMS_API_KEY` | — | Hosted TMS key; server-side only. Required for live chat starts, feed sync, sandbox NDRs |
| `TMS_RATE_LIMIT_PER_MIN` / `TMS_MAX_RETRIES` | `28` / `4` | Client limiter and retry budget |
| `TURSO_DATABASE_URL` / `TURSO_AUTH_TOKEN` | — | Production serverless DB; otherwise local SQLite via `LIBSQL_URL` or `data/dellivery.db` |
| `OPS_USERNAME` / `OPS_PASSWORD` | `ops` / `dellivery-demo` | Ops login (override in production) |
| `AUTH_SECRET` | dev-only fallback | HMAC secret for the ops session cookie |
| `REMINDER_DELAY_MS` / `REMINDER_HANDOFF_MS` | 20 min / 30 min | Production reminder and handoff windows |
| `EVAL_REMINDER_DELAY_MS` / `EVAL_REMINDER_HANDOFF_MS` | 20 s / 20 s | Eval-mode conversations (`channel='eval'`) |
| `CRON_SECRET` | — | When set, `/api/cron/reminders` requires `Authorization: Bearer <secret>` or `x-cron-secret` |
| `MSG_COST_INR`, `LLM_*`, `USD_TO_INR` | ₹0.45, 0, 84 | Cost model for ₹ per rescued shipment |
| `AUTO_START_LIMIT` | `0` | Feed sync/webhooks ingest only; set > 0 to auto-open chats (bounded) |
| `SYNC_MAX_PAGES` / `SYNC_PER_PAGE` | `2` / `20` | Feed sync page defaults |

---

## Deploy

### Option 1 — Vercel + Turso (serverless)

1. Create a Turso database; set `TURSO_DATABASE_URL` and `TURSO_AUTH_TOKEN` in Vercel project env.
2. Set `TMS_API_KEY` (plus `TMS_BASE_URL` if not hosted default), `OPS_USERNAME`, `OPS_PASSWORD`, `AUTH_SECRET`, and `APP_URL` (your public URL) in Vercel.
3. `vercel --prod` (or import the repo in the Vercel dashboard).
4. Schedule `/api/cron/reminders` (Vercel Cron or any cron) every few minutes; set `CRON_SECRET` and send it as `Authorization: Bearer <secret>`.
5. Optionally register the webhook from the ops console/API: `POST /api/tms/register-webhook` with `{}` (uses `APP_URL/api/tms/webhook`).

### Option 2 — single Node server with persistent SQLite

```bash
npm ci
npm run build
TMS_API_KEY=... OPS_PASSWORD=... AUTH_SECRET=... npm start
```

Mount a persistent volume for `data/` (or set a persistent `LIBSQL_URL`) so conversations survive restarts. Customer chat works out of the box; the in-process sweeper handles reminders while the process is alive, and `/api/cron/reminders` remains available for an external scheduler.

---

## Repository layout

```
src/app/                  Next.js pages (landing, login, chat, ops) + API routes
src/components/           OpsDashboard, ConversationDetail, BrandConfigEditor, CustomerChat, ChatLauncher
src/lib/agent/            lang.ts, intents.ts, dates-nlu.ts, address-nlu.ts, templates.ts
src/lib/services/         conversations.ts (engine), store.ts, metrics.ts, sync.ts
src/lib/tms/              client.ts, actions.ts, mockServer.ts
src/lib/                  config.ts, db.ts, dates.ts, pii.ts, logger.ts, brandConfig.ts, auth.ts, api.ts, types.ts
scripts/                  eval.ts, eval-live.ts, smoke.ts, mock-tms-server.ts
tests/                    nlu, tms-client, engine, api (Vitest)
fixtures/                 sample_conversations.jsonl (300 gold rows), ndr_events.jsonl
docs/                     discovery.md, client_brief.md, kickoff_transcript.md
ARCHITECTURE.md           System design, data model, trade-offs
.env.example              All environment variables (placeholders only)
```

---

## AI usage log

This project was built during the FDE take-home with an AI coding assistant (**OpenCode** with DeepSeek V4.1 Flash) as a pair engineer and the human candidate directing, probing, and verifying.

- **Used the AI for:** scaffolding Next.js routes/UI and the db layer; drafting deterministic NLU regexes/templates and iterating on the 300-row eval; writing unit/route tests and the smoke/live-eval scripts; drafting this README, ARCHITECTURE.md and discovery.md.
- **Done/verified in the working session (human + AI pair):** probing the hosted TMS sandbox (endpoints, error codes, pincode results, idempotency and dropped-response behavior), deciding product rules (confirm-before-write, 3-day/no-Sunday window, pincode rejection flow, brand allow-list semantics, reminder/handoff behavior), running `npm run build`, `npm test` (54 tests), `npm run eval` (300/300), `npm run smoke`, `npm run eval:live` against both the local app + mock TMS and the deployed app + hosted TMS (1/1 reattempt row), and a browser walkthrough of chat, ops login, new sandbox NDR, reminder, human takeover/release and brand settings. Tracked files were scanned for secrets before pushing.
- **Deployment:** deployed to Vercel (production) with a Turso database provisioned through the Vercel Marketplace; production env vars (`TMS_API_KEY`, `OPS_USERNAME`, `OPS_PASSWORD`, `AUTH_SECRET`, Turso URL/token) are stored in Vercel, not in the repo. `.env.local` is gitignored.
- **Before submitting:** the candidate should still review the docs and decisions, re-run the checks on their machine, and keep adding meaningful daily commits through the deadline.
- **No customer data to third-party AI:** the shipped agent makes zero LLM calls; all replies are deterministic templates. No real customer PII is in fixtures; the hosted TMS sandbox was probed with generated demo data and its key is supplied only through local/Vercel env at runtime, never committed.
- **Tell-tale honesty:** the optional LLM adapter is not implemented (config/cost fields reserved); outbound voice is not implemented; offline eval uses an in-process mock TMS approximating hosted validation, so hosted behavior was checked separately with sandbox probes and `eval:live`.
