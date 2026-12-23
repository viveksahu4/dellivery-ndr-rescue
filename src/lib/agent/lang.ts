/** Language detection + text normalisation for en / hi / hinglish / ta. */
import type { Language } from '../types';

const DEVANAGARI_DIGITS = '०१२३४५६७८९';
const TAMIL_DIGITS = '௦௧௨௩௪௫௬௭௮௯';

export function normalizeDigits(text: string): string {
  return (text || '').replace(/[०-९௦-௯]/g, (ch) => {
    const d = DEVANAGARI_DIGITS.indexOf(ch);
    if (d >= 0) return String(d);
    const t = TAMIL_DIGITS.indexOf(ch);
    if (t >= 0) return String(t);
    return ch;
  });
}

export function foldText(text: string): string {
  return normalizeDigits(text || '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function lower(text: string): string {
  return normalizeDigits(text || '').toLowerCase();
}

const HINGLISH_MARKERS = new Set([
  'hai', 'hain', 'nahi', 'nahin', 'nhi', 'kya', 'kyun', 'kyon', 'haan', 'han', 'haa',
  'sahi', 'galat', 'bhej', 'bhejo', 'bhejna', 'bhejdo', 'bhejdijiye', 'karo', 'kardo', 'karwa',
  'karna', 'chahiye', 'chaiye', 'chahta', 'chahti', 'mein', 'aur', 'abhi', 'jaldi', 'kal',
  'parso', 'parson', 'subah', 'subeh', 'shaam', 'sham', 'shyaam', 'dopahar', 'dophar', 'dopehar',
  'ghar', 'pata', 'wapas', 'paisa', 'paise', 'kitna', 'kaun', 'mat', 'raha', 'rahi', 'hun',
  'hoon', 'bhaiya', 'bhai', 'aaj', 'baad', 'sakta', 'sakti', 'maine', 'mujhe', 'mera',
  'meri', 'tum', 'aap', 'log', 'pareshan', 'pareshaan', 'bekar', 'bekaar', 'pagal', 'chutiya',
  'bakwaas', 'dijiye', 'dedo', 'milega', 'milegi', 'dena', 'lena', 'jao', 'aana', 'aao', 'theek',
  'thik', 'batao', 'bataiye', 'kaise', 'kab', 'kahan', 'idhar', 'udhar', 'wala', 'wali', 'hua',
  'hui', 'gaya', 'gayi', 'liye', 'sath', 'saath', 'pehle', 'phir', 'fir', 'bas', 'sirf', 'bhi',
  'toh', 'to', 'jo', 'wo', 'woh', 'ye', 'yeh', 'isko', 'usko', 'karke', 'karke', 'kar', 'diya',
  'di', 'liya', 'li', 'bhejiye', 'bhejwa', 'bhejwana', 'chalu', 'band', 'khatam', 'khtm',
]);

export interface LanguageDetection {
  lang: Language | null;
  signal: 'devanagari' | 'tamil' | 'hinglish' | 'english' | 'none';
  confidence: number;
}

/** Detect the language of one customer message. */
export function detectLanguage(text: string): LanguageDetection {
  const raw = (text || '').trim();
  if (!raw) return { lang: null, signal: 'none', confidence: 0 };
  if (/[\u0900-\u097F]/.test(raw)) return { lang: 'hi', signal: 'devanagari', confidence: 1 };
  if (/[\u0B80-\u0BFF]/.test(raw)) return { lang: 'ta', signal: 'tamil', confidence: 1 };

  const words = lower(raw)
    .replace(/[^a-z0-9\s']/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
  let hits = 0;
  for (const w of words) if (HINGLISH_MARKERS.has(w)) hits++;
  // Distinctive Hinglish markers that are unlikely in English.
  const strong = new Set([
    'hai', 'nahi', 'nahin', 'nhi', 'kya', 'kyun', 'kyon', 'haan', 'han', 'sahi', 'galat', 'bhej',
    'bhejo', 'bhejna', 'karo', 'kardo', 'karwa', 'karna', 'chahiye', 'chaiye', 'chahta', 'chahti',
    'mein', 'parso', 'subah', 'subeh', 'shaam', 'shyaam', 'dopahar', 'dophar', 'pata', 'wapas',
    'paisa', 'paise', 'maine', 'mujhe', 'mera', 'meri', 'aap', 'bhaiya', 'sakta', 'sakti', 'theek',
    'thik', 'pareshan', 'bekar', 'bekaar', 'pagal', 'chutiya', 'bakwaas', 'bhejdo', 'karke',
  ]);
  let strongHits = 0;
  for (const w of words) if (strong.has(w)) strongHits++;
  if (strongHits >= 1 && hits >= 1) {
    return { lang: 'hinglish', signal: 'hinglish', confidence: Math.min(1, 0.5 + strongHits * 0.2) };
  }
  // Distinctly English words (for short replies like "Yes, correct").
  const englishMarkers = new Set([
    'yes', 'yeah', 'correct', 'right', 'sorry', 'please', 'tomorrow', 'today', 'address', 'wrong',
    'missing', 'order', 'ordered', 'cancel', 'return', 'refund', 'discount', 'online', 'cash',
    'deliver', 'delivery', 'morning', 'afternoon', 'evening', 'home', 'landmark', 'pincode',
    'thanks', 'thank', 'ok', 'okay', 'the', 'this', 'that', 'my', 'is', 'are', 'was', 'will',
    'want', 'need', 'not', 'never', 'can', 'could', 'would', 'should', 'what', 'when', 'which',
    'how', 'why', 'send', 'call', 'phone', 'house', 'flat', 'plot', 'near', 'link', 'pay',
    'paid', 'prepaid', 'upi', 'card', 'have', 'did', 'didnt', "didn't", 'dont', "don't", 'stop',
  ]);
  let enHits = 0;
  for (const w of words) if (englishMarkers.has(w)) enHits++;
  if (enHits >= 1 && strongHits === 0) {
    return { lang: 'en', signal: 'english', confidence: Math.min(1, 0.5 + enHits * 0.1) };
  }
  if (strongHits >= 1) return { lang: 'hinglish', signal: 'hinglish', confidence: 0.6 };
  return { lang: null, signal: 'none', confidence: 0 };
}

export function normalizePreferredLanguage(pref: string | null | undefined): Language | null {
  if (!pref) return null;
  const p = String(pref).trim().toLowerCase();
  if (p === 'hinglish' || p === 'hi-en' || p === 'roman-hi') return 'hinglish';
  // Accept locale tags such as "hi-IN", "ta_IN" or "en-IN".
  const base = p.split(/[-_]/)[0];
  if (base === 'en' || base === 'english') return 'en';
  if (base === 'hi' || base === 'hindi') return 'hi';
  if (base === 'ta' || base === 'tamil') return 'ta';
  return null;
}

const TAMIL_CITIES = new Set([
  'coimbatore', 'chennai', 'madurai', 'salem', 'tiruppur', 'tirupur', 'trichy', 'tiruchirappalli',
  'erode', 'vellore', 'thanjavur', 'tirunelveli', 'thoothukudi', 'tuticorin', 'dindigul', 'karur',
  'nagercoil', 'hosur', 'kanchipuram', 'puducherry', 'pondicherry', 'cuddalore', 'namakkal',
]);

export function inferLanguageFromCity(city: string | undefined | null): Language {
  const c = (city || '').trim().toLowerCase();
  if (TAMIL_CITIES.has(c)) return 'ta';
  return 'en';
}

/**
 * Reply language for the next agent turn: follow the script the customer just
 * used; keep the current language for ambiguous/short messages (e.g. "STOP").
 */
export function replyLanguage(current: Language, text: string): Language {
  const det = detectLanguage(text);
  if (!det.lang) return current;
  if (det.signal === 'devanagari' || det.signal === 'tamil') return det.lang;
  const wordCount = (text || '').trim().split(/\s+/).filter(Boolean).length;
  if (det.lang === 'hinglish') {
    // A single ambiguous token like "haan" or "sahi" is still Hinglish.
    return 'hinglish';
  }
  if (det.lang === 'en') {
    if (current === 'en') return 'en';
    // Short confirmations ("yes", "correct", "ok") stay in the conversation language.
    const t = lower(text).replace(/[^a-z\s']/g, ' ').replace(/\s+/g, ' ').trim();
    if (/^(yes|yeah|yep|ok|okay|correct|yes correct|yes please|thanks|thank you|sure|fine)( correct| please)?$/.test(t)) {
      return current;
    }
    if (wordCount >= 2) return 'en';
    return current;
  }
  return current;
}

/** Pick a supported language according to the brand's allowed language list. */
export function enforceLanguage(lang: Language, supported: Language[]): Language {
  if (!supported || supported.length === 0) return lang;
  if (supported.includes(lang)) return lang;
  if (supported.includes('en')) return 'en';
  return supported[0];
}
