/** Per-brand configuration (tone, allowed actions, supported languages). */
import { ALL_ACTIONS, ALL_LANGUAGES, all, get, run } from './db';
import type { Language } from './types';
import type { Tone } from './agent/templates';

export const TONES: Tone[] = ['warm', 'friendly', 'playful', 'formal', 'concise'];

export interface BrandConfig {
  brand: string;
  tone: Tone;
  allowed_actions: string[];
  languages: Language[];
  updated_at: number;
}

function parseJsonArray(raw: unknown, fallback: string[]): string[] {
  try {
    const v = typeof raw === 'string' ? JSON.parse(raw) : raw;
    return Array.isArray(v) ? v.map(String) : fallback;
  } catch {
    return fallback;
  }
}

function rowToConfig(row: Record<string, unknown> | null, brand: string): BrandConfig {
  if (!row) {
    return {
      brand,
      tone: 'friendly',
      allowed_actions: [...ALL_ACTIONS],
      languages: [...ALL_LANGUAGES],
      updated_at: 0,
    };
  }
  const tone = TONES.includes(row.tone as Tone) ? (row.tone as Tone) : 'friendly';
  const actions = parseJsonArray(row.allowed_actions, [...ALL_ACTIONS]).filter((a) =>
    (ALL_ACTIONS as readonly string[]).includes(a),
  );
  const langs = parseJsonArray(row.languages, [...ALL_LANGUAGES]).filter((l) =>
    (ALL_LANGUAGES as readonly string[]).includes(l),
  );
  return {
    brand: String(row.brand || brand),
    tone,
    allowed_actions: actions.length ? actions : [...ALL_ACTIONS],
    languages: (langs.length ? langs : [...ALL_LANGUAGES]) as Language[],
    updated_at: Number(row.updated_at || 0),
  };
}

export async function getBrandConfig(brand: string): Promise<BrandConfig> {
  const row = await get(`SELECT * FROM brand_configs WHERE brand = ?`, [brand]);
  return rowToConfig(row, brand);
}

export async function listBrandConfigs(): Promise<BrandConfig[]> {
  const rows = await all(`SELECT * FROM brand_configs ORDER BY brand`);
  return rows.map((r) => rowToConfig(r, String(r.brand)));
}

export async function updateBrandConfig(
  brand: string,
  input: { tone?: string; allowed_actions?: string[]; languages?: string[] },
): Promise<BrandConfig> {
  const current = await getBrandConfig(brand);
  const tone = input.tone && TONES.includes(input.tone as Tone) ? (input.tone as Tone) : current.tone;
  const allowed =
    input.allowed_actions !== undefined
      ? input.allowed_actions.filter((a) => (ALL_ACTIONS as readonly string[]).includes(a))
      : current.allowed_actions;
  const langs =
    input.languages !== undefined
      ? input.languages.filter((l) => (ALL_LANGUAGES as readonly string[]).includes(l))
      : current.languages;
  if (!allowed.length) throw new Error('At least one allowed action is required');
  if (!langs.length) throw new Error('At least one language is required');
  await run(
    `INSERT INTO brand_configs (brand, tone, allowed_actions, languages, updated_at) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(brand) DO UPDATE SET tone = excluded.tone, allowed_actions = excluded.allowed_actions,
       languages = excluded.languages, updated_at = excluded.updated_at`,
    [brand, tone, JSON.stringify(allowed), JSON.stringify(langs), Date.now()],
  );
  return getBrandConfig(brand);
}
