# Discovery — NDR Rescue (Dellivery)

## 1. Problem

About **18% of COD shipments fail on the first attempt** and become an NDR (non-delivery report). A 40-person Gurugram desk works them from a spreadsheet and phones customers, reaching only **~35%**, often after the courier has marked the parcel for return. Each RTO costs the brand **₹150–200 in two-way freight**, and brands are churning over RTO rates. The 4-week pilot aims to reach every NDR customer on chat within 30 minutes, fix what is fixable (new slot, corrected address, prepaid), and write the confirmed outcome to the TMS for the courier's next run.

## 2. Users

| User | Need | Success |
| --- | --- | --- |
| **NDR desk agent** (Fatima's team) | Live queue, full context, one-click takeover | No spreadsheet chasing; humans can step in without losing the thread |
| **Ops head / desk lead** (Ritu) | Rescue %, RTO rate, time to resolve, human queue, cost/rescue | One screen explains the week to team and finance in 5 minutes |
| **Brand ops** | Control over tone, languages and what the bot may offer | Nobody promises refunds/discounts; actions are allow-listed per brand |
| **Customer** | Fast, respectful help in their language on familiar chat | Gets a real fix (address, slot or online payment) without repetition or spam |
| **TMS / courier ops** (Karan) | Clean, rate-limit-friendly traffic; zero double bookings | No double-booked re-attempts, valid pincodes, clear audit trail |
| **Legal / compliance** | PII kept out of third-party AI logs; STOP honoured | Masked logs/events; STOP writes TMS opt-out and the bot goes silent |

## 3. Today's process (as-is)

1. A COD parcel fails delivery (not reachable, wrong address, future delivery, refusal, cash not ready); TMS creates an NDR.
2. The desk pulls NDRs from the feed (paginated, ~30 req/min per key; webhooks exist but drop events) into a spreadsheet.
3. Agents call from the sheet; most calls go unanswered, often after the parcel is marked for return.
4. If reached, the agent negotiates a slot, takes a corrected address (often with an invalid pincode), or suggests online payment. Outcomes are typed into the TMS by hand — if the shift gets to it.
5. Silent customers get no structured follow-up; STOP and abuse are handled inconsistently.
6. Pain points: **low reach, slow response, language mismatch (English/Hindi/Hinglish/Tamil), bad address data, missed write-backs, no cost visibility, double-booking risk on retry, and brand-damaging promises** (e.g. a discount to save an RTO).

**To-be flow:** NDR arrives (poll + webhook) → chat opens in the customer's language within minutes → bot follows the flow for that failure reason → customer confirms the outcome → bot writes to TMS with an idempotency key → one reminder if silent → human handoff; STOP and abuse close immediately and politely.

## 4. Success metrics

Primary 4-week targets on pilot brands:

- **RTO rate:** returned-to-origin shipments ÷ shipments that entered NDR — **31% → below 24%**.
- **Re-attempt success:** delivered after a bot-scheduled re-attempt ÷ re-attempts scheduled through the agent — **above 70%**.
- **Median time to resolve:** conversation start → confirmed outcome or handoff — **under 2 hours** (first contact within 30 minutes of the failed attempt).

Console metrics:

- **Contacted/reach:** NDRs with an opened conversation.
- **Rescued %:** (confirmed re-attempt + address update + prepaid) ÷ contacted.
- **Resolved:** rescued + confirmed RTO + confirmed opt-out.
- **Cost per rescued shipment:** message cost + LLM token cost ÷ rescues; target **≤ ₹10** (offline replay ~₹2).
- **Safety:** zero double-booked re-attempts, zero messages after STOP, zero unauthorized promises, low opt-out/complaints.
- **Offline eval accuracy:** 300 gold conversations checked against final TMS state (current: **300/300**).

## 5. Scope (pilot)

- WhatsApp-style web chat + ops console: live queue, filters, conversation view, metrics, takeover/release, human reply.
- Flows per reason: address correction (house number, landmark, pincode serviceability check), re-attempt (today to +3 days IST, no Sundays; morning/afternoon/evening), COD → prepaid, RTO for refusals/"never ordered", polite close for abuse/opt-out.
- Languages: English, Hindi (Devanagari), Hinglish (Roman), Tamil script; brand-level allow-list.
- Idempotent TMS writes (reattempt, address, payment-mode, RTO, opt-out), per-shipment timeline, feed sync + webhook ingestion.
- Safety: PII-masked logs/events, no refund/discount/free-delivery promises, STOP opt-out via TMS, one reminder then handoff.
- Per-brand tone/actions/languages; 300-row eval harness with ₹ cost per rescue; pincode serviceability; offline mock TMS.

## 6. Non-scope

- WhatsApp Business/Meta BSP onboarding and template approval (web chat simulates WhatsApp; APIs are channel-agnostic).
- Outbound voice/IVR; payment collection or UPI integration (TMS returns the payment link; the agent only shares it).
- Refunds, returns, cancellations, price changes or promises outside the four TMS actions.
- Multi-tenant SSO/RBAC, full CRM integration, courier routing beyond TMS APIs, non-COD/prepaid journeys, real customer traffic before legal sign-off.

## 7. Risks and mitigations

| Risk | Mitigation |
| --- | --- |
| Double-booked re-attempts on retries | Deterministic `Idempotency-Key` per action+shipment+params, durable ledger, same-key retry, GET reconcile |
| TMS slow/rate-limited/flaky (429/500) | 28/min limiter, backoff, `Retry-After`, bounded retries; write failure → `write_failed`, confirmation kept, ops handoff |
| Wrong/unserviceable pincode or address | 6-digit check + `GET /v1/pincodes/{pin}` before write; `NOT_SERVICEABLE`/`BAD_ADDRESS` clears invalid fields and re-asks, never writes bad data |
| Refund/discount promises or abuse | `no_promise` intent + policy templates; polite immediate close on abuse; STOP writes opt-out |
| PII leakage to third-party AI/logs | Deterministic templates (zero LLM calls/data sent out); logs, events and public views masked |
| Message fatigue | Strictly one reminder, then human handoff; silence after STOP/abuse |
| Language misdetection | Script/roman-marker detection, short confirmations keep current language, explicit switch, brand fallback |
| Ops cannot see/control bot | Live console: filters, timeline, takeover/release, human replies, reminder/handoff, brand settings |
| Serverless timers unreliable | In-process sweeper/timers + `/api/cron/reminders` for Vercel Cron or external scheduler |
| Overfitting to fixtures | TMS-state checks, hosted sandbox probes, live HTTP eval; add shadow/online metrics before scaling |
