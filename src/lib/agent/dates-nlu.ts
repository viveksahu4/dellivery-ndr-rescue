/** Deterministic date / slot extraction for en, hi, hinglish and ta. */
import { addDaysIso, diffDays, todayIso, weekdayOfIso } from '../dates';
import { lower, normalizeDigits } from './lang';

export type Slot = 'morning' | 'afternoon' | 'evening';

export interface DateCandidate {
  iso: string;
  offset: number;
  raw: string;
  index: number;
  end: number;
}

export interface SlotResult {
  slot: Slot | null;
  ambiguous: boolean;
  raw?: string;
}

const EN_NUM: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, ek: 1, do: 2, teen: 3,
  char: 4, chaar: 4, paanch: 5, panch: 5, chhah: 6, chhe: 6, che: 6, saat: 7,
  एक: 1, दो: 2, तीन: 3, चार: 4, पांच: 5, पाँच: 5, छह: 6, छः: 6, सात: 7,
  ஒரு: 1, ஒன்று: 1, இரண்டு: 2, மூன்று: 3, நான்கு: 4, ஐந்து: 5, ஆறு: 6, ஏழு: 7,
};

function parseNum(w: string | undefined): number | null {
  if (!w) return null;
  const s = w.trim().toLowerCase();
  if (/^\d+$/.test(s)) return Number(s);
  if (s in EN_NUM) return EN_NUM[s];
  return null;
}

function isRealIso(iso: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return false;
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

function isoFromYMD(y: number, m: number, d: number): string | null {
  if (m < 1 || m > 12 || d < 1 || d > 31) return null;
  const iso = `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  return isRealIso(iso) ? iso : null;
}

const MONTHS: Record<string, number> = {
  january: 1, jan: 1, 'जनवरी': 1, 'जन': 1, 'ஜனவரி': 1,
  february: 2, feb: 2, 'फ़रवरी': 2, 'फरवरी': 2, 'பிப்ரவரி': 2,
  march: 3, mar: 3, 'मार्च': 3, 'மார்ச்': 3,
  april: 4, apr: 4, 'अप्रैल': 4, 'ஏப்ரல்': 4,
  may: 5, 'मई': 5, 'மே': 5,
  june: 6, jun: 6, 'जून': 6, 'ஜூன்': 6,
  july: 7, jul: 7, 'जुलाई': 7, 'ஜூலை': 7,
  august: 8, aug: 8, 'अगस्त': 8, 'ஆகஸ்ட்': 8,
  september: 9, sep: 9, sept: 9, 'सितंबर': 9, 'सितम्बर': 9, 'செப்டம்பர்': 9,
  october: 10, oct: 10, 'अक्टूबर': 10, 'அக்டோபர்': 10,
  november: 11, nov: 11, 'नवंबर': 11, 'नवम्बर': 11, 'நவம்பர்': 11,
  december: 12, dec: 12, 'दिसंबर': 12, 'दिसम्बर': 12, 'டிசம்பர்': 12,
};

const MONTH_ALT = Object.keys(MONTHS)
  .sort((a, b) => b.length - a.length)
  .map((m) => m.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  .join('|');

const WEEKDAYS: Array<{ re: RegExp; target: number }> = [
  { re: /\b(?:monday|mon)\b/g, target: 1 },
  { re: /\b(?:tuesday|tue|tues)\b/g, target: 2 },
  { re: /\b(?:wednesday|wed)\b/g, target: 3 },
  { re: /\b(?:thursday|thu|thur|thurs)\b/g, target: 4 },
  { re: /\b(?:friday|fri)\b/g, target: 5 },
  { re: /\b(?:saturday|sat)\b/g, target: 6 },
  { re: /\b(?:sunday|sun)\b/g, target: 0 },
  { re: /(?:सोमवार|सोमवार को|सोम)/g, target: 1 },
  { re: /(?:मंगलवार|मंगल)/g, target: 2 },
  { re: /(?:बुधवार|बुध)/g, target: 3 },
  { re: /(?:गुरुवार|बृहस्पतिवार|बृहस्पति)/g, target: 4 },
  { re: /(?:शुक्रवार|शुक्र)/g, target: 5 },
  { re: /(?:शनिवार|शनि)/g, target: 6 },
  { re: /(?:रविवार|रवि)/g, target: 0 },
  { re: /\b(?:somvar|somwar|somvaar)\b/g, target: 1 },
  { re: /\b(?:mangalvar|mangalwar|mangalvaar)\b/g, target: 2 },
  { re: /\b(?:budhvar|budhwar|budhvaar)\b/g, target: 3 },
  { re: /\b(?:guruvar|guruwar|guruvaar|brihaspativar)\b/g, target: 4 },
  { re: /\b(?:shukravar|shukrawar|shukravaar)\b/g, target: 5 },
  { re: /\b(?:shanivar|shaniwar|shanivaar)\b/g, target: 6 },
  { re: /\b(?:ravivar|raviwar|ravivaar)\b/g, target: 0 },
  { re: /(?:திங்கட்கிழமை|திங்கள்(?:கிழமை)?)/g, target: 1 },
  { re: /(?:செவ்வாய்க்கிழமை|செவ்வாய்)/g, target: 2 },
  { re: /(?:புதன்கிழமை|புதன்)/g, target: 3 },
  { re: /(?:வியாழக்கிழமை|வியாழன்)/g, target: 4 },
  { re: /(?:வெள்ளிக்கிழமை|வெள்ளி)/g, target: 5 },
  { re: /(?:சனிக்கிழமை|சனி)/g, target: 6 },
  { re: /(?:ஞாயிற்றுக்கிழமை|ஞாயிறு)/g, target: 0 },
];

export function extractDateCandidates(text: string, nowMs: number = Date.now()): DateCandidate[] {
  const norm = normalizeDigits(text);
  const t = lower(norm);
  const today = todayIso(nowMs);
  const todayWeekday = weekdayOfIso(today);
  const cands: DateCandidate[] = [];

  const add = (index: number, end: number, raw: string, iso: string | null, explicit = false) => {
    if (!iso || !isRealIso(iso)) return;
    const offset = diffDays(today, iso);
    if (!explicit && (offset < -1 || offset > 60)) return;
    cands.push({ iso, offset, raw: raw.trim(), index, end });
  };

  const runRe = (re: RegExp, fn: (m: RegExpExecArray) => { offset?: number; iso?: string | null } | null) => {
    re.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(t)) !== null) {
      if (m[0].length === 0) {
        re.lastIndex++;
        continue;
      }
      const r = fn(m);
      if (r) {
        const iso = r.iso !== undefined ? r.iso : r.offset !== undefined ? addDaysIso(today, r.offset) : null;
        add(m.index, m.index + m[0].length, m[0], iso ?? null);
      }
    }
  };

  /* ---- English / Hinglish relative days ---- */
  runRe(/\bday[\s-]*after[\s-]*tomorrow\b/g, () => ({ offset: 2 }));
  runRe(/\bday\s+after\b(?!\s+tomorrow)/g, () => ({ offset: 2 }));
  runRe(/\b(?:tomorrow|tomorow|tommorow|tomrw|tmrw|tommorw)\b/g, () => ({ offset: 1 }));
  runRe(/\b(?:today|tonight)\b/g, () => ({ offset: 0 }));
  runRe(/\b(?:in|after)\s+(\d+|one|two|three|four|five|six|seven)\s+(?:days?|din)\b/g, (m) => {
    const n = parseNum(m[1]);
    return n !== null && n <= 30 ? { offset: n } : null;
  });
  runRe(/\bnext\s+week\b/g, () => ({ offset: 7 }));

  /* ---- Hinglish ---- */
  runRe(/\b(?:parso|parson|parsoh|parsso)\b/g, () => ({ offset: 2 }));
  runRe(/\b(?:kal|kaal)\b/g, () => ({ offset: 1 }));
  runRe(/\b(?:aaj|aj)\b/g, () => ({ offset: 0 }));
  runRe(
    /\b(\d+|ek|do|teen|char|chaar|paanch|panch|chhah|chhe|che|saat)\s*(?:din|dino|days?)\s*(?:baad|bad|mein|me|baadh|later)\b/g,
    (m) => {
      const n = parseNum(m[1]);
      return n !== null && n <= 30 ? { offset: n } : null;
    },
  );
  runRe(/\b(?:agle|agla|next)\s+(?:hafte|hafta|week)\b/g, () => ({ offset: 7 }));

  /* ---- Hindi (Devanagari) ---- */
  runRe(/(?:परसों|परसो)/g, () => ({ offset: 2 }));
  runRe(/(?:कल)(?:\s+(?:को|सुबह|दोपहर|शाम))?/g, () => ({ offset: 1 }));
  runRe(/(?:आज|आज\s+ही|आज\s+को)/g, () => ({ offset: 0 }));
  runRe(/(\d+|एक|दो|तीन|चार|पांच|पाँच|छह|छः|सात)\s*दिन(?:ों)?\s*(?:बाद|में|बाद\s+में)/g, (m) => {
    const n = parseNum(m[1]);
    return n !== null && n <= 30 ? { offset: n } : null;
  });
  runRe(/(?:अगले|अगला)\s+(?:हफ्ते|हफ़्ते|सप्ताह)/g, () => ({ offset: 7 }));

  /* ---- Tamil ---- */
  runRe(/(?:நாளை\s*மறுநாள்|நாள்\s*மறுநாள்|நாளைமறுநாள்|நாளை\s+மறு\s+நாள்)/g, () => ({ offset: 2 }));
  runRe(/(?:நாளை)(?!\s*மறு)/g, () => ({ offset: 1 }));
  runRe(/(?:இன்று|இன்றே|இன்றைக்கு)/g, () => ({ offset: 0 }));
  runRe(
    /(?:(\d+)|ஒரு|ஒன்று|இரண்டு|மூன்று|நான்கு|ஐந்து|ஆறு|ஏழு)\s*நாட்கள(?:ில்|ுக்கு|ுக்குப்|ுக்கு\s*ப்)?\s*(?:பிறகு|கழித்து)?/g,
    (m) => {
      const n = parseNum(m[1]);
      if (n === null || n > 30) return null;
      // Require a postposition/suffix so plain "2 நாட்கள்" isn't misread.
      if (!/(?:ில்|ுக்கு|பிறகு|கழித்து)/.test(m[0])) return null;
      return { offset: n };
    },
  );
  runRe(/(?:அடுத்த\s+வாரம்)/g, () => ({ offset: 7 }));

  /* ---- Weekday names → next occurrence ---- */
  for (const { re, target } of WEEKDAYS) {
    runRe(re, (m) => {
      // Avoid "mon"/"sat"/"sun" inside unrelated words (already \b-guarded), and
      // avoid "may" style false hits (weekdays don't overlap months).
      let delta = (target - todayWeekday + 7) % 7;
      if (delta === 0) delta = 7;
      return { offset: delta + 0 };
    });
  }

  /* ---- Explicit dates: YYYY-MM-DD, DD/MM/YYYY ---- */
  runRe(/\b(20\d{2})-(\d{1,2})-(\d{1,2})\b/g, (m) => ({
    iso: isoFromYMD(Number(m[1]), Number(m[2]), Number(m[3])),
  }));
  runRe(/\b(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{2,4})\b/g, (m) => {
    let y = Number(m[3]);
    if (y < 100) y += 2000;
    return { iso: isoFromYMD(y, Number(m[2]), Number(m[1])) };
  });

  /* ---- Explicit dates: 24 December / December 24 ---- */
  const monthDayRe = new RegExp(
    `(\\d{1,2})(?:st|nd|rd|th)?[\\s\\-\\/]+(${MONTH_ALT})(?:[\\s,\\-]+(\\d{2,4}))?(?![\\p{L}])`,
    'gu',
  );
  runRe(monthDayRe, (m) => {
    const d = Number(m[1]);
    const mo = MONTHS[m[2]];
    let y = m[3] ? Number(m[3]) : Number(today.slice(0, 4));
    if (y < 100) y += 2000;
    let iso = isoFromYMD(y, mo, d);
    if (!m[3] && iso && diffDays(today, iso) < 0) iso = isoFromYMD(y + 1, mo, d);
    return { iso };
  });
  const dayMonthRe = new RegExp(
    `(${MONTH_ALT})[\\s\\-\\/]+(\\d{1,2})(?!\\d)(?:st|nd|rd|th)?(?:,?[\\s\\-]+(\\d{2,4}))?(?![\\p{L}])`,
    'gu',
  );
  runRe(dayMonthRe, (m) => {
    const mo = MONTHS[m[1]];
    const d = Number(m[2]);
    let y = m[3] ? Number(m[3]) : Number(today.slice(0, 4));
    if (y < 100) y += 2000;
    let iso = isoFromYMD(y, mo, d);
    if (!m[3] && iso && diffDays(today, iso) < 0) iso = isoFromYMD(y + 1, mo, d);
    return { iso };
  });

  // Drop overlapping / contained candidates (e.g. "tomorrow" inside "day after tomorrow").
  cands.sort((a, b) => a.index - b.index || b.end - b.index - (a.end - a.index));
  const kept: DateCandidate[] = [];
  for (const c of cands) {
    const hitIdx = kept.findIndex((k) => !(c.end <= k.index || c.index >= k.end));
    if (hitIdx === -1) {
      kept.push(c);
    } else {
      const k = kept[hitIdx];
      const clen = c.end - c.index;
      const klen = k.end - k.index;
      if (clen > klen || (clen === klen && c.index < k.index)) kept[hitIdx] = c;
    }
  }
  kept.sort((a, b) => a.index - b.index);
  return kept;
}

/** Last date mention wins (customers correct themselves: "not tomorrow, day after"). */
export function extractDate(text: string, nowMs: number = Date.now()): DateCandidate | null {
  const c = extractDateCandidates(text, nowMs);
  return c.length ? c[c.length - 1] : null;
}

const SLOT_PATTERNS: Array<{ slot: Slot; re: RegExp }> = [
  { slot: 'morning', re: /\b(?:morning|morn|mng|subah|subeh|subha|savere|sawere|savare)\b/gi },
  { slot: 'morning', re: /(?:सुबह|सुभ|सवेरे|सुबह\s+को|सुबह\s+में)/g },
  { slot: 'morning', re: /(?:காலை|காலையில்|காலைப்\s*பொழுது|அதிகாலை)/g },
  { slot: 'afternoon', re: /\b(?:afternoon|after\s*noon|aftrnoon|aftn|dopahar|dophar|dopehar|dopahr)\b/gi },
  { slot: 'afternoon', re: /(?:दोपहर|दोपहर\s+में|दोपहर\s+को|अपराह्न)/g },
  { slot: 'afternoon', re: /(?:மதியம்|மத்தியானம்|பகல்|மதிய)/g },
  { slot: 'evening', re: /\b(?:evening|evenin|evng|eva|shaam|sham|shyaam|shyam|night|tonight)\b/gi },
  { slot: 'evening', re: /(?:शाम|सायं|संध्या|रात|आज\s+रात)/g },
  { slot: 'evening', re: /(?:மாலை|சாயங்காலம்|சாயங்கால|இரவு|மாலை\s+நேரம்)/g },
];

interface SlotHit {
  slot: Slot;
  index: number;
  end: number;
}

export function extractSlot(text: string): SlotResult {
  const t = lower(text);
  const hits: SlotHit[] = [];
  for (const { slot, re } of SLOT_PATTERNS) {
    re.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(t)) !== null) {
      if (m[0].length === 0) {
        re.lastIndex++;
        continue;
      }
      hits.push({ slot, index: m.index, end: m.index + m[0].length });
    }
  }
  if (hits.length === 0) return { slot: null, ambiguous: false };
  hits.sort((a, b) => a.index - b.index);
  const distinct = new Set(hits.map((h) => h.slot));
  if (distinct.size > 1) {
    const between = t.slice(hits[0].index, hits[hits.length - 1].end);
    if (
      /\b(?:anything|any\s*(?:slot|time)|whatever|doesn'?t\s+matter|no\s+preference)\b/.test(t) ||
      /\b(?:koi\s*bhi|kuch\s*bhi|jab\s*bhi|jo\s*theek|jo\s+thik|kuch\s+chalega)\b/.test(t) ||
      /(?:जो\s*भी|कोई\s*भी|कुछ\s*भी|जब\s*भी)/.test(t) ||
      /(?:எதுவும்|எந்த\s+நேரமும்|எப்போது\s+வேண்டுமானாலும்)/.test(t)
    ) {
      return { slot: 'morning', ambiguous: false, raw: 'any' };
    }
    if (/\b(?:or|ya)\b/.test(between) || /(?:या|அல்லது|\/)/.test(between)) {
      return { slot: null, ambiguous: true };
    }
  }
  const last = hits[hits.length - 1];
  return { slot: last.slot, ambiguous: false, raw: last.slot };
}

/** "in 2 days" / "3 days" without postposition is still useful as a hint for out-of-window checks. */
export function mentionsRelativeDays(text: string): boolean {
  const t = lower(text);
  return (
    /\b(?:din|days?)\b/.test(t) ||
    /(?:दिन|நாட்கள)/.test(t) ||
    /\b(?:next\s+week|agle\s+hafte|agla\s+hafte|parso|parson)\b/.test(t) ||
    /(?:परसों|अगले\s+हफ्ते|அடுத்த\s+வாரம்)/.test(t)
  );
}
