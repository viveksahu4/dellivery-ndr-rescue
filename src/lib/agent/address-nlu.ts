/** Rule-based address extraction (house/flat line, landmark, 6-digit pincode) across en/hi/hinglish/ta. */
import { foldText, lower } from './lang';

export interface AddressExtraction {
  line1?: string;
  landmark?: string;
  pincode?: string;
  pincodeCandidates: string[];
  looksLikeAddress: boolean;
  looksLikePincodeOnly: boolean;
  hasHouseNumber: boolean;
  raw: string;
}

const PREAMBLE_RES: RegExp[] = [
  /^\s*(?:the\s+)?address\s+(?:is\s+)?(?:wrong|incorrect|not\s+correct|galat)\s*(?:hai)?\s*[.!:।\-–—]*\s*/i,
  /^\s*address\s+(?:galat|galat\s+hai|sahi\s+nahi|badalna\s+hai|change\s+karna\s+hai)\s*(?:hai)?\s*[.!:।\-–—]*\s*/i,
  /^\s*(?:ghar|house|flat|makaan|makan)\s*(?:ka\s+|ki\s+)?(?:number|no\.?|no)?\s*(?:missing|nahi|nahin|galat)\s+(?:tha|thi|the|hai)?\s*[.!:।\-–—]*\s*/i,
  /^\s*house\s*(?:no\.?|number)?\s*(?:is\s+)?(?:missing|not\s+there)\s*[.!:।\-–—]*\s*/i,
  /^\s*flat\s*(?:no\.?|number)?\s*(?:is\s+)?(?:missing|not\s+there)\s*[.!:।\-–—]*\s*/i,
  /^\s*(?:full|complete|correct|corrected|new|updated|actual|my|the)\s+address\s*(?:is)?\s*[:\-–—]\s*/i,
  /^\s*(?:my|correct|new|updated|actual)\s+address\s+is\s+/i,
  /^\s*(?:mera|meri|sahi|naya|naya|pura|poora)\s+(?:pata|address|addr)\s*(?:hai)?\s*[:\-–—]?\s*/i,
  /^\s*address\s*[:\-–—]\s*/i,
  /^\s*pata\s+(?:galat|गलत)\s+(?:hai|है)\s*[।.!:\-–—]*\s*/i,
  /^\s*(?:पता)\s+(?:गलत|सही)\s+(?:है)\s*[।.!:\-–—]*\s*/i,
  /^\s*(?:मेरा|मेरी|सही|नया|नई|पूरा|पूरा)\s+(?:पता|address)\s*(?:है)?\s*[:\-–—]?\s*/i,
  /^\s*(?:घर|मकान|फ्लैट)\s*(?:का\s+|की\s+)?(?:नंबर|नम्बर|नम्बर|संख्या)?\s*(?:नहीं|गलत|मिसिंग)\s*(?:था|थी|है)?\s*[।.!:\-–—]*\s*/i,
  /^\s*(?:पूरा|सही|नया)\s+पता\s*[:\-–—]\s*/i,
  /^\s*(?:முகவரி)\s*(?:தவறு|தவறானது|சரியில்லை)\s*[.!\s]*/,
  /^\s*(?:என்|சரியான|புதிய|முழு)\s*முகவரி\s*(?:இது)?\s*[:\-–—]?\s*/,
  /^\s*(?:it\s+is|this\s+is|it's|that\s+is)\s+/i,
  /^\s*(?:இது)\s+/,
  /^\s*(?:sorry|மன்னிக்கவும்|माफ़\s*कीजिए|माफ\s*कीजिए|माफी|क्षमा\s*कीजिए)\s*[,;:\-–—]?\s*/i,
];

const PINCODE_KEYWORD_RE =
  /(?:pincode|pin\s*code|postal\s*code|zip\s*code|zip|पिनकोड|पिन\s*कोड|पिन|பின்கோடு|அஞ்சல்\s*குறியீடு|அஞ்சல்\s*குறியீட்டு\s*எண்)\s*[:\-]?\s*/i;

const PINCODE_NUM_RE = /(?<!\d)(\d{5,6})(?!\d)/g;

const EXPLICIT_LANDMARK_RE = /\blandmark\b\s*[:\-]?\s*/i;
const AFTER_CUE_RE = /\b(?:near|opposite|opp\.?|behind|beside|next\s+to|close\s+to|adjacent\s+to|in\s+front\s+of)\b\s*/i;
const BEFORE_CUE_RE =
  /(?:ke\s+paas|ke\s+pass|ke\s+pas|ke\s+nazdeek|ke\s+nazdik|ke\s+samne|ke\s+saamne|ke\s+peeche|ke\s+piche|के\s+पास|के\s+नज़दीक|के\s+नजदीक|के\s+सामने|के\s+पीछे|அருகில்|அருகே|அருகாமையில்|எதிரில்|பின்னால்)/i;

const ADDRESS_WORD_RE =
  /\b(?:flat|house|plot|apartment|apt|building|floor|door|road|street|nagar|colony|lane|sector|cross|block|phase|wing|tower|enclave|vihar|puram|chowk|bazar|bazaar|market|gali|marg|society|residency|heights|extension|layout)\b/i;
const ADDRESS_WORD_NATIVE_RE =
  /(?:फ्लैट|मकान|गली|नगर|कॉलोनी|सेक्टर|रोड|सड़क|बाजार|चौक|अपार्टमेंट|मंजिल|विहार|வீடு|தெரு|நகர்|குடியிருப்பு|சாலை|பிளாக்|அபார்ட்மெண்ட்|அடுக்குமாடி|மாடி|வளைவு)/;

function findLandmarkEnd(s: string, start: number): number {
  let end = s.length;
  const delims = [',', ';', '\n', '.', '।'];
  for (const d of delims) {
    const i = s.indexOf(d, start);
    if (i >= start && i < end) end = i;
  }
  const rest = s.slice(start);
  const pinKw = rest.search(PINCODE_KEYWORD_RE);
  if (pinKw >= 0 && start + pinKw < end) end = start + pinKw;
  const num = rest.search(/(?<!\d)\d{5,6}(?!\d)/);
  if (num >= 0 && start + num < end) end = start + num;
  return end;
}

function cleanLandmark(raw: string): string | undefined {
  let s = raw || '';
  s = s.replace(/^[\s,;:\-–—.।]+|[\s,;:\-–—.।]+$/g, '');
  s = s.replace(/^(?:the\s+|a\s+|an\s+)/i, '');
  s = s.replace(/(?:\s+(?:ke\s+paas|ke\s+pass|ke\s+pas|के\s+पास|அருகில்|அருகே))+\s*$/i, '');
  s = s.replace(/\s+/g, ' ').trim();
  // Reject anything that is just a pincode / number / keyword.
  if (!s || s.length < 2 || /^[\d\s\-]+$/.test(s)) return undefined;
  if (/^(?:pincode|pin\s*code|pin|landmark|पिनकोड|பின்கோடு)$/i.test(s)) return undefined;
  return s.slice(0, 120);
}

function cleanLine1(raw: string): string | undefined {
  let s = raw || '';
  s = s.replace(/[\s,;:\-–—.।]+$/g, '');
  s = s.replace(/^[\s,;:\-–—.।]+/g, '');
  // If a landmark cue survived the cut, trim it and everything after it.
  const late = s.search(
    /\b(?:near|opposite|behind|beside|next\s+to|landmark)\b|(?:ke\s+paas|ke\s+pass|के\s+पास|அருகில்|அருகே)/i,
  );
  if (late >= 0) s = s.slice(0, late);
  s = s.replace(/[\s,;:\-–—]+$/g, '');
  s = s.replace(/\s+/g, ' ').trim();
  if (s.length < 3) return undefined;
  if (/^(?:pincode|pin|पिनकोड|பின்கோடு)$/i.test(s)) return undefined;
  return s;
}

function stripPreambles(input: string): string {
  let s = input.trim();
  for (let pass = 0; pass < 6; pass++) {
    let changed = false;
    for (const re of PREAMBLE_RES) {
      const next = s.replace(re, '');
      if (next !== s) {
        s = next.trim();
        changed = true;
      }
    }
    if (!changed) break;
  }
  return s;
}

export function extractAddress(text: string): AddressExtraction {
  const normalized = foldText(text);
  const lowerFull = lower(normalized);

  // All 5/6-digit standalone numbers (pincode candidates, including wrong short ones).
  const pincodeCandidates: string[] = [];
  PINCODE_NUM_RE.lastIndex = 0;
  let pm: RegExpExecArray | null;
  while ((pm = PINCODE_NUM_RE.exec(normalized)) !== null) {
    if (!pincodeCandidates.includes(pm[1])) pincodeCandidates.push(pm[1]);
  }
  const pincode = pincodeCandidates.length ? pincodeCandidates[pincodeCandidates.length - 1] : undefined;

  const addr = stripPreambles(normalized);
  const addrLower = lower(addr);

  let landmark: string | undefined;
  let landmarkCut: number | null = null; // index in `addr` where line1 must stop

  // 1) explicit "landmark X"
  const explicit = EXPLICIT_LANDMARK_RE.exec(addrLower);
  if (explicit) {
    const start = explicit.index + explicit[0].length;
    const end = findLandmarkEnd(addr, start);
    landmark = cleanLandmark(addr.slice(start, end));
    if (landmark) landmarkCut = explicit.index;
  }

  // 2) after-cue: "near X" / "opposite X"
  if (!landmark) {
    const m = AFTER_CUE_RE.exec(addrLower);
    if (m) {
      const start = m.index + m[0].length;
      const end = findLandmarkEnd(addr, start);
      const lm = cleanLandmark(addr.slice(start, end));
      if (lm && lm.length >= 2 && m.index > 0) {
        landmark = lm;
        landmarkCut = m.index;
      }
    }
  }

  // 3) before-cue: "X ke paas" / "X के पास" / "X அருகில்"
  if (!landmark) {
    const m = BEFORE_CUE_RE.exec(addrLower);
    if (m) {
      let segStart = 0;
      for (let i = m.index - 1; i >= 0; i--) {
        const ch = addr[i];
        if (ch === ',' || ch === ';' || ch === '\n' || ch === '।') {
          segStart = i + 1;
          break;
        }
      }
      const lm = cleanLandmark(addr.slice(segStart, m.index));
      if (lm && lm.length >= 2) {
        landmark = lm;
        landmarkCut = segStart;
      }
    }
  }

  // Line 1 = address text before the landmark / pincode.
  let cut = addr.length;
  if (landmarkCut !== null && landmarkCut >= 0) cut = Math.min(cut, landmarkCut);

  const kw = PINCODE_KEYWORD_RE.exec(addrLower);
  if (kw && kw.index < cut) cut = kw.index;

  const numMatch = /(?<!\d)\d{5,6}(?!\d)/.exec(addrLower);
  if (numMatch && numMatch.index < cut) cut = numMatch.index;

  // A stray "landmark" keyword or cue inside line1.
  const strayCue = addrLower.slice(0, cut).search(EXPLICIT_LANDMARK_RE);
  if (strayCue >= 0) cut = strayCue;

  const candidateLine1 = cleanLine1(addr.slice(0, cut));

  // Never treat a generic reply ("Yes, correct", a question, an explanation)
  // as a street address. Line 1 is only kept when the text actually looks
  // like an address (pincode, address vocabulary, or number + comma/digit).
  const wordCount = normalized.split(/\s+/).filter(Boolean).length;
  const hasAddressWord =
    ADDRESS_WORD_RE.test(lowerFull) ||
    ADDRESS_WORD_NATIVE_RE.test(normalized) ||
    AFTER_CUE_RE.test(lowerFull) ||
    BEFORE_CUE_RE.test(lowerFull) ||
    EXPLICIT_LANDMARK_RE.test(lowerFull);
  const looksLikeAddress =
    pincodeCandidates.length > 0 ||
    hasAddressWord ||
    Boolean(candidateLine1 && /\d/.test(candidateLine1) && /,/.test(addr) && wordCount <= 24) ||
    Boolean(candidateLine1 && /\d/.test(candidateLine1) && /\b(?:flat|house|plot|room|door|floor)\b/i.test(candidateLine1));
  const line1 = looksLikeAddress ? candidateLine1 : undefined;

  // A pincode-only correction ("Sorry, 411021 hai", "it is 400021").
  const looksLikePincodeOnly =
    pincodeCandidates.length > 0 && !hasAddressWord && wordCount <= 6 && !line1;

  const hasHouseNumber = Boolean(line1 && /\d/.test(line1) && line1.length >= 4);

  return {
    line1,
    landmark,
    pincode,
    pincodeCandidates,
    looksLikeAddress,
    looksLikePincodeOnly,
    hasHouseNumber,
    raw: normalized,
  };
}
