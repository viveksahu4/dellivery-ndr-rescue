# Discovery — NDR Rescue (Dellivery)

## 1. Problem in one paragraph

About **18% of cash-on-delivery (COD) shipments fail on the first attempt** and become an NDR (non-delivery report). Today a 40-person desk in Gurugram works those NDRs from a spreadsheet and phones customers. They reach only about **35%**, often after the courier has already marked the parcel for return. Every return-to-origin (RTO) costs the brand **₹150–200 in two-way freight**, and brands are churning over RTO rates. The pilot goal is to reach every NDR customer on chat within 30 minutes, fix what is fixable (new slot, corrected address, prepaid), and write the confirmed outcome back to the TMS so the courier app shows it on the next run.

## 2. Users

| User | What they need | What success feels like |
| --- | --- | --- |
| **NDR desk agent** (Fatima's team) | A live queue of every NDR chat, full context, and a one-click takeover when the bot is stuck | No spreadsheet chasing; conversations arrive sorted; a human can reply without losing the thread |
| **NDR desk lead / Ops head** (Ritu) | Rescue rate, RTO rate, time to resolve, human queue, and cost per rescued shipment | Opens one screen before stand-up and can explain the week to finance in under 5 minutes |
| **Brand ops / account manager** | Control over how their brand sounds and what the agent may offer | Tone, languages and allowed actions are set per brand; nobody promises refunds or discounts |
| **Customer** | Fast, respectful help in their own language on a familiar chat surface | Gets a real fix (address, slot, or online payment) without repeating the problem or being spammed |
| **TMS / courier ops** (Karan) | Clean, rate-limit-friendly API traffic and zero duplicate bookings | No double-booked re-attempts, valid pincodes, clear audit trail |
| **Legal / compliance** | PII kept out of third-party AI logs and immediate honouring of STOP | Masked logs; STOP writes the TMS opt-out and the bot goes silent |

## 3. Today's process (as-is)

1. Courier attempts delivery; a COD parcel fails for a reason such as customer unreachable, wrong address, future delivery requested, refusal, or cash not ready.
2. TMS creates an NDR; the desk pulls NDRs from a feed (paginated, ~30 requests/minute per key; it also has webhooks, but they drop events) and copies them into a spreadsheet.
3. Agents call customers from the sheet. Most calls go unanswered; many attempts happen too late, after the courier has marked the parcel for return.
4. When a customer is reached, the agent verbally negotiates a new date/slot, takes a corrected address (often with an invalid or unserviceable pincode), or suggests paying online. Outcomes are typed back into the TMS by hand — if the shift gets to it.
5. Customers who do not answer get no structured follow-up; there is no consistent one-reminder rule. Customers who say STOP or become abusive are handled inconsistently.
6. Pain points: **low reach (35%), slow response, language mismatch (English/Hindi/Hinglish/Tamil), manual/wrong address data, missed write-backs, no cost visibility, risk of double-booking couriers on retry, and brand-damaging promises** (e.g. a 10% discount offered to save an RTO).

**To-be flow in this pilot:** NDR arrives (poll + webhook) → chat opens in the customer's language within minutes → bot follows the flow for that failure reason → customer confirms the structured outcome → bot writes to TMS with an idempotency key → one reminder if silent → handoff to the desk; STOP and abuse close immediately and politely.

## 4. Success metrics

Primary pilot targets (from the kick-off, measured over 4 weeks on pilot brands):

- **RTO rate:** returned-to-origin shipments ÷ shipments that entered NDR on pilot brands — from **31% to below 24%**.
- **Re-attempt success:** delivered after a bot-scheduled re-attempt ÷ re-attempts scheduled through the agent — **above 70%**.
- **Median time to resolve:** conversation start → confirmed outcome or handoff — **under 2 hours** (the bot opens within 30 minutes of the failed attempt).

Supporting product metrics (shown live in the ops console):

- **Reach / contacted:** every NDR with an opened conversation.
- **Rescued %:** confirmed re-attempt + address update + prepaid switch ÷ contacted.
- **Resolved:** rescued + confirmed RTO + confirmed opt-out.
- **Cost per rescued shipment:** outbound message cost + any LLM token cost ÷ rescued shipments; the working target is **≤ ₹10** (current offline replay: ~₹2 per rescue).
- **Safety and trust:** zero double-booked re-attempts, zero messages after STOP, zero unauthorized promises, low opt-out/complaint rate.
- **Offline eval accuracy:** 300 gold sample conversations, checked against final TMS state, not just reply text (current: 300/300).

## 5. Scope (pilot)

- WhatsApp-style web chat for customers + ops console (queue, filters, conversation view, metrics, takeover/release, human reply).
- Failure-reason flows: address correction (house number + landmark + pincode serviceability check), re-attempt scheduling (today to +3 days IST, no Sundays; morning/afternoon/evening), COD → prepaid switch, RTO for refusals/"I never ordered this", polite close for abuse and opt-out.
- Languages: English, Hindi (Devanagari), Hinglish (Roman), Tamil (Tamil script), with brand-level language allow-list.
- Idempotent TMS write-backs (reattempt, address, payment-mode, RTO, opt-out), per-shipment timeline, NDR feed sync + webhook ingestion.
- Safety: PII-masked logs/events, no refund/discount/free-delivery promises, STOP opt-out via TMS, one reminder then human handoff.
- Per-brand configuration (tone, allowed actions, languages), 300-row eval harness with ₹ cost per rescue, pincode serviceability check, offline mock TMS for demos.

## 6. Non-scope (pilot)

- Direct WhatsApp Business/Meta template approval and BSP integration (the chat UI simulates WhatsApp; the API is channel-agnostic).
- Outbound voice calls and IVR.
- Payment collection/UPI integration — the TMS switch to prepaid returns the payment link; the agent only shares it.
- Refunds, returns, cancellations, or price changes; any promise outside the four TMS actions.
- Multi-tenant SSO/RBAC, full CRM integration, courier routing changes beyond TMS APIs, and non-COD/prepaid order journeys.
- Serving real customer traffic without legal sign-off on data retention.

## 7. Risks and mitigations

| Risk | Mitigation |
| --- | --- |
| Double-booked re-attempts / duplicate writes when retries happen | Deterministic `Idempotency-Key` per action+shipment+params, durable ledger, retry with same key, and GET reconcile when a write response is lost |
| TMS is slow, rate-limited or flakes (429/500) | Client-side rate limiter (28/min default), exponential backoff, honour `Retry-After`, bounded retries; on permanent write failure set `write_failed`, keep the pending confirmation, and hand off to ops |
| Wrong or unserviceable pincode/address | Local 6-digit check + `GET /v1/pincodes/{pin}` before any address write; TMS `NOT_SERVICEABLE`/`BAD_ADDRESS` invalidates the cached pincode and re-asks without writing bad data |
| Bot promises refunds/discounts or misbehaves under abuse | Explicit `no_promise` intent, templates with no refund/discount authority, immediate polite close on abuse, STOP closes and writes opt-out |
| PII leakage into third-party AI or logs | Deterministic templates by default (no customer data sent to any LLM); logs/events sanitized; public chat view masks name/phone; raw data only in the authenticated app DB |
| WhatsApp/message fatigue | Strictly one reminder, then handoff to a human; service is quiet after STOP/abuse |
| Language misdetection | Script detection (Devanagari/Tamil) + Hinglish markers + short confirmations stay in current language; users can switch language explicitly; brand fallback when a language is disabled |
| Ops cannot see or control the bot | Live console with takeover/release, human replies, advance reminder/handoff for demos, and brand config controls |
| Serverless timing for reminders | In-process sweeper + per-conversation timers locally; `/api/cron/reminders` endpoint works with Vercel Cron or an external scheduler when deployed serverless |
| Overfitting to the 300 fixtures | Fixtures used for regression + final TMS-state checks; separate live HTTP eval (`eval:live`) against the hosted TMS; real pilot should add shadow/online metrics before scaling |
| Single shared TMS key / basic ops login | Pilot accepts env-based single key and demo ops login; production should move to per-tenant secrets and SSO |
