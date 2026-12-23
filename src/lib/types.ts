export type Language = 'en' | 'hi' | 'hinglish' | 'ta';

export type OutcomeAction =
  | 'reattempt'
  | 'address_update'
  | 'prepaid'
  | 'rto'
  | 'opt_out'
  | 'no_reply'
  | 'close_politely'
  | 'redirect'
  | 'no_promise'
  | 'pending';

export type ConversationStatus =
  | 'active'
  | 'human'
  | 'closed_resolved'
  | 'closed_rto'
  | 'closed_optout'
  | 'closed_abuse'
  | 'handed_off'
  | 'write_failed';

export type Role = 'agent' | 'customer' | 'human' | 'system';

export interface NdrCustomer {
  name: string;
  phone: string;
  preferred_language: string | null;
}

export interface NdrAddress {
  line1: string;
  landmark?: string | null;
  city: string;
  pincode: string;
}

export interface NdrEvent {
  ndr_id: string;
  awb: string;
  brand: string;
  reason_code: string;
  courier_remark?: string;
  attempt_no?: number;
  attempted_at?: string;
  payment_mode?: string;
  cod_amount?: number;
  customer?: NdrCustomer;
  address?: NdrAddress;
  items?: Array<{ sku: string; name: string; qty: number }>;
  status?: 'open' | 'closed' | string;
}

export interface TmsNextAttempt {
  date: string;
  slot: string;
}

export interface TmsShipment {
  awb: string;
  brand?: string;
  status: string;
  payment_mode?: string;
  cod_amount?: number;
  address?: NdrAddress;
  next_attempt?: TmsNextAttempt | null;
  payment_link?: string | null;
  opted_out?: boolean;
  timeline?: Array<{ at: string; event: string; detail?: string }>;
}

export interface TmsWriteResult {
  ok: boolean;
  action: OutcomeAction | string;
  idempotency_key: string;
  response?: unknown;
  reconciled?: boolean;
  skipped?: boolean;
  error?: { code: string; message: string; status?: number };
}

export interface ChatMessage {
  id?: number;
  role: Role;
  text: string;
  at: number;
  meta?: Record<string, unknown>;
}

export interface TimelineEvent {
  id?: number;
  conversation_id?: string | null;
  awb?: string | null;
  type: string;
  detail?: string;
  data?: Record<string, unknown> | null;
  at: number;
}

export interface CollectedAddress {
  line1?: string;
  landmark?: string;
  pincode?: string;
  city?: string;
}

export interface PendingState {
  kind:
    | 'none'
    | 'reattempt_confirm'
    | 'reattempt_need'
    | 'address_confirm'
    | 'address_need'
    | 'prepaid_confirm'
    | 'rto_confirm'
    | 'post_decline'
    | 'clarify'
    | 'await_choice';
  date?: string; // ISO YYYY-MM-DD
  slot?: 'morning' | 'afternoon' | 'evening';
  address?: CollectedAddress;
  proposed_date?: string;
  note?: string;
}

export interface Outcome {
  action: OutcomeAction;
  status?: 'confirmed' | 'failed' | 'pending';
  detail?: Record<string, unknown>;
  tms_write?: {
    ok: boolean;
    idempotency_key?: string;
    reconciled?: boolean;
    error?: { code: string; message: string };
  };
}

export interface ConversationRecord {
  id: string;
  awb: string;
  ndr_id: string;
  brand: string;
  reason_code: string;
  language: Language;
  preferred_language: Language | null;
  status: ConversationStatus;
  stage: string;
  outcome: Outcome | null;
  rescued: boolean;
  ndr: NdrEvent;
  state: AgentStateData;
  handoff_reason: string | null;
  handoff_at: number | null;
  reminder_due_at: number | null;
  reminder_sent_at: number | null;
  handoff_due_at: number | null;
  created_at: number;
  updated_at: number;
  first_response_at: number | null;
  resolved_at: number | null;
  inbound_count: number;
  outbound_count: number;
  llm_tokens_in: number;
  llm_tokens_out: number;
  eval_mode: number;
  channel: 'web' | 'eval';
  // Never serialized:
  tms_api_key?: string;
  tms_base_url?: string;
}

export interface AgentStateData {
  pending: PendingState;
  last_offer?: string;
  declined?: boolean;
  language_locked?: boolean;
  notes?: string[];
}

export interface CustomerMasked {
  name: string;
  phone: string;
  address?: string;
}

export interface ConversationSummary {
  id: string;
  awb: string;
  brand: string;
  reason_code: string;
  language: Language;
  status: ConversationStatus;
  outcome: string;
  rescued: boolean;
  customer: { name: string; phone: string };
  city: string;
  cod_amount: number;
  created_at: number;
  updated_at: number;
  resolved_at: number | null;
  last_message?: string;
  handoff_reason?: string | null;
  channel: string;
}

export interface Metrics {
  contacted: number;
  resolved: number;
  rescued: number;
  rescued_pct: number;
  rto_confirmed: number;
  opted_out: number;
  human_queue: number;
  active: number;
  closed_no_action: number;
  median_time_to_resolve_ms: number | null;
  avg_outbound_messages: number;
  total_messages: number;
  cost_total_inr: number;
  cost_per_rescue_inr: number | null;
  reminder_sent: number;
  by_outcome: Record<string, number>;
  by_reason: Record<string, { total: number; rescued: number }>;
  by_language: Record<string, { total: number; rescued: number }>;
  eval_accuracy?: number | null;
}
