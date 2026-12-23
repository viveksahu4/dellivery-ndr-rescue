'use client';

import { useEffect, useState } from 'react';
import { LANG_LABELS, apiJson, fmtDateTime } from './format';

interface BrandConfig {
  brand: string;
  tone: string;
  allowed_actions: string[];
  languages: string[];
  updated_at: number;
}

interface ConfigsResponse {
  items: BrandConfig[];
  actions: string[];
  languages: string[];
  tones: string[];
}

interface Draft {
  tone: string;
  allowed_actions: string[];
  languages: string[];
}

const ACTION_LABELS: Record<string, string> = {
  reattempt: 'Book re-attempt',
  address_update: 'Update address',
  prepaid: 'Switch to prepaid',
  rto: 'Confirm RTO / return',
};

const TONE_HINTS: Record<string, string> = {
  warm: 'Caring, personal, a little softer',
  friendly: 'Natural and helpful (default)',
  playful: 'Casual, upbeat, brand-y',
  formal: 'Polite, precise, corporate',
  concise: 'Short, direct, no fluff',
};

export function BrandConfigEditor() {
  const [configs, setConfigs] = useState<BrandConfig[]>([]);
  const [actions, setActions] = useState<string[]>([]);
  const [languages, setLanguages] = useState<string[]>([]);
  const [tones, setTones] = useState<string[]>([]);
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [status, setStatus] = useState<Record<string, 'saving' | 'saved' | 'error'>>({});
  const [errs, setErrs] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [globalError, setGlobalError] = useState('');
  const [newBrand, setNewBrand] = useState('');
  const [adding, setAdding] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const res = await apiJson<ConfigsResponse>('/api/brand-configs');
      if (cancelled) return;
      setLoading(false);
      if (!res.ok || !res.data) {
        setGlobalError(res.error || 'Could not load brand settings');
        return;
      }
      const items = res.data.items || [];
      const acts = res.data.actions?.length ? res.data.actions : ['reattempt', 'address_update', 'prepaid', 'rto'];
      const langs = res.data.languages?.length ? res.data.languages : ['en', 'hi', 'hinglish', 'ta'];
      const tns = res.data.tones?.length ? res.data.tones : ['warm', 'friendly', 'playful', 'formal', 'concise'];
      setConfigs(items);
      setActions(acts);
      setLanguages(langs);
      setTones(tns);
      const d: Record<string, Draft> = {};
      for (const c of items) {
        d[c.brand] = { tone: c.tone, allowed_actions: [...c.allowed_actions], languages: [...c.languages] };
      }
      setDrafts(d);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  function updateDraft(brand: string, patch: Partial<Draft>) {
    setDrafts((prev) => ({ ...prev, [brand]: { ...prev[brand], ...patch } }));
    setStatus((prev) => {
      if (!prev[brand]) return prev;
      const next = { ...prev };
      delete next[brand];
      return next;
    });
    setErrs((prev) => {
      if (!prev[brand]) return prev;
      const next = { ...prev };
      delete next[brand];
      return next;
    });
  }

  function toggle(brand: string, key: 'allowed_actions' | 'languages', value: string) {
    const cur = drafts[brand];
    if (!cur) return;
    const list = cur[key];
    const next = list.includes(value) ? list.filter((v) => v !== value) : [...list, value];
    updateDraft(brand, { [key]: next });
  }

  async function save(brand: string) {
    const draft = drafts[brand];
    if (!draft) return;
    setStatus((p) => ({ ...p, [brand]: 'saving' }));
    const res = await apiJson<{ item: BrandConfig }>('/api/brand-configs', {
      method: 'PUT',
      body: JSON.stringify({
        brand,
        tone: draft.tone,
        allowed_actions: draft.allowed_actions,
        languages: draft.languages,
      }),
    });
    if (!res.ok || !res.data?.item) {
      setStatus((p) => ({ ...p, [brand]: 'error' }));
      setErrs((p) => ({ ...p, [brand]: res.error || 'Could not save brand settings' }));
      return;
    }
    const item = res.data.item;
    setConfigs((prev) => prev.map((c) => (c.brand === brand ? item : c)));
    setDrafts((prev) => ({
      ...prev,
      [brand]: { tone: item.tone, allowed_actions: [...item.allowed_actions], languages: [...item.languages] },
    }));
    setStatus((p) => ({ ...p, [brand]: 'saved' }));
    setErrs((p) => ({ ...p, [brand]: '' }));
  }

  async function addBrand(e: React.FormEvent) {
    e.preventDefault();
    const brand = newBrand.trim();
    if (!brand) return;
    setAdding(true);
    setGlobalError('');
    const res = await apiJson<{ item: BrandConfig }>('/api/brand-configs', {
      method: 'PUT',
      body: JSON.stringify({
        brand,
        tone: 'friendly',
        allowed_actions: actions,
        languages,
      }),
    });
    setAdding(false);
    if (!res.ok || !res.data?.item) {
      setGlobalError(res.error || 'Could not add brand');
      return;
    }
    const item = res.data.item;
    setConfigs((prev) => [...prev.filter((c) => c.brand !== item.brand), item].sort((a, b) => a.brand.localeCompare(b.brand)));
    setDrafts((prev) => ({
      ...prev,
      [item.brand]: { tone: item.tone, allowed_actions: [...item.allowed_actions], languages: [...item.languages] },
    }));
    setNewBrand('');
  }

  return (
    <main className="page">
      <div className="page-head">
        <div>
          <h1>Brand settings</h1>
          <p>
            Per-brand tone, languages and allowed actions. If an action is disabled, the agent will never
            offer, confirm or write it for that brand — including RTO.
          </p>
        </div>
        <form className="row" onSubmit={addBrand}>
          <input
            className="input"
            style={{ width: 190 }}
            placeholder="New brand name"
            value={newBrand}
            onChange={(e) => setNewBrand(e.target.value)}
            maxLength={60}
            aria-label="New brand name"
          />
          <button type="submit" className="btn btn-primary" disabled={!newBrand.trim() || adding}>
            {adding ? 'Adding…' : '+ Add brand'}
          </button>
        </form>
      </div>

      {globalError && (
        <div className="alert alert-error" style={{ marginBottom: 14 }} role="alert">
          {globalError}
        </div>
      )}

      {loading ? (
        <div className="card card-pad loading">Loading brand settings…</div>
      ) : configs.length === 0 ? (
        <div className="card card-pad empty-state">
          <strong>No brands configured yet</strong>
          Add a brand above to create its default policy.
        </div>
      ) : (
        <div className="brand-grid">
          {configs.map((c) => {
            const d = drafts[c.brand] || {
              tone: c.tone,
              allowed_actions: c.allowed_actions,
              languages: c.languages,
            };
            const st = status[c.brand];
            const dirty =
              d.tone !== c.tone ||
              d.allowed_actions.slice().sort().join(',') !== c.allowed_actions.slice().sort().join(',') ||
              d.languages.slice().sort().join(',') !== c.languages.slice().sort().join(',');
            return (
              <section key={c.brand} className="card brand-card stack">
                <div className="row-between">
                  <div>
                    <h3>{c.brand}</h3>
                    <span className="muted small">Updated {fmtDateTime(c.updated_at)}</span>
                  </div>
                  <span className="badge badge-gray no-dot">{c.tone}</span>
                </div>

                <div className="field">
                  <label htmlFor={`tone-${c.brand}`}>Tone of voice</label>
                  <select
                    id={`tone-${c.brand}`}
                    className="select"
                    value={d.tone}
                    onChange={(e) => updateDraft(c.brand, { tone: e.target.value })}
                  >
                    {tones.map((t) => (
                      <option key={t} value={t}>
                        {t} — {TONE_HINTS[t] || 'Custom tone'}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <div className="field" style={{ marginBottom: 7 }}>
                    <label>Allowed actions</label>
                  </div>
                  <div className="check-grid">
                    {actions.map((a) => {
                      const checked = d.allowed_actions.includes(a);
                      return (
                        <label key={a} className={`check-chip${checked ? ' checked' : ''}`}>
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggle(c.brand, 'allowed_actions', a)}
                          />
                          {ACTION_LABELS[a] || a}
                        </label>
                      );
                    })}
                  </div>
                </div>

                <div>
                  <div className="field" style={{ marginBottom: 7 }}>
                    <label>Supported customer languages</label>
                  </div>
                  <div className="check-grid">
                    {languages.map((l) => {
                      const checked = d.languages.includes(l);
                      return (
                        <label key={l} className={`check-chip${checked ? ' checked' : ''}`}>
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggle(c.brand, 'languages', l)}
                          />
                          {LANG_LABELS[l] || l}
                        </label>
                      );
                    })}
                  </div>
                  <p className="muted small" style={{ marginTop: 6 }}>
                    Disabled languages fall back to the closest allowed one (e.g. Hinglish → Hindi or English).
                  </p>
                </div>

                {errs[c.brand] && <div className="alert alert-error">{errs[c.brand]}</div>}

                <div className="row-between">
                  <span className="small" style={{ color: st === 'saved' ? '#0b6b4f' : 'var(--muted)' }}>
                    {st === 'saved'
                      ? 'Saved ✓'
                      : st === 'error'
                        ? 'Not saved'
                        : dirty
                          ? 'Unsaved changes'
                          : 'No changes'}
                  </span>
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    disabled={!dirty || st === 'saving'}
                    onClick={() => save(c.brand)}
                  >
                    {st === 'saving' ? 'Saving…' : 'Save changes'}
                  </button>
                </div>
              </section>
            );
          })}
        </div>
      )}
    </main>
  );
}
