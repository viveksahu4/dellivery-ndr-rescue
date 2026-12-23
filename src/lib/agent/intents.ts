/** Deterministic intent / safety detectors shared by the conversation engine. */
import { foldText, lower } from './lang';

export type SafetyIntent = 'stop' | 'abuse' | 'opt_out' | null;

function compact(text: string): string {
  return lower(text)
    .replace(/[\s.!?,;:।'"“”‘’()\-–—]+/g, ' ')
    .trim();
}

/* -------------------------------------------------------------------------- */
/* Opt-out (STOP)                                                              */
/* -------------------------------------------------------------------------- */

const PURE_STOP_RE =
  /^(?:stop|stop\s+stop|unsubscribe|opt\s*out|optout|ஸ்டாப்|ஸ்டாப்\s+ஸ்டாப்|स्टॉप|स्टाप)(?:\s+(?:please|pls|now|abhi|karo))?$/i;

export function isPureStop(text: string): boolean {
  return PURE_STOP_RE.test(compact(text));
}

const OPTOUT_PHRASES: RegExp[] = [
  // English
  /\b(?:stop\s+(?:sending|messaging|texting|spamming|bothering|contacting|whatsapping)|stop\s+(?:messages|msgs|texts)|stop\s+it|stop\s+this|stop\s+now)\b/i,
  /\b(?:please\s+)?stop\s+(?:sending|messaging|texting|spamming|bothering|contacting)\b/i,
  /\b(?:don'?t|do\s+not|never|dont)\s+(?:message|text|send|contact|whatsapp)\b/i,
  /\b(?:don'?t|do\s+not|dont)\s+(?:send\s+me\s+)?(?:messages?|texts?|anything)\b/i,
  /\b(?:remove\s+me|unsubscribe|opt\s*out|leave\s+me\s+alone|no\s+more\s+(?:messages?|texts?|msgs?))\b/i,
  // Hinglish
  /\b(?:stop\s+(?:bhej\w*|karo|karna|kar\s*do|kijiye)|(?:message|msg|messages|msgs|text|whatsapp)\s*(?:bhejna|bhejo|bhej|karna|karo)?\s*band\b|\bband\s+karo\b|\bbandh\s+karo\b)\b/i,
  /\b(?:(?:message|msg|messages|msgs|text|whatsapp)\s*(?:mat|na|nahi|nhi|nai)\s*(?:bhejo|bhejna|bhej|karo|karna)|(?:mat|na|nahi|nhi)\s+(?:message|msg|text)\s*karo)\b/i,
  /\b(?:mujhe|hume|humein|humko)\s+(?:message|msg|messages|text|sandesh)\s*(?:mat|na|nahi|nhi|nai)\s*(?:bhejo|bhejna|bhej|karo)\b/i,
  /\b(?:pareshan|pareshaan|tang)\s+(?:mat|na|nahi)\s*(?:karo|kijiye|karna)\b/i,
  /\b(?:message|msg|messages)\s+na\s+bhejo\b/i,
  /\b(?:unsubscribe|opt\s*out|remove\s+me|block\s+karo)\b/i,
  // Hindi (Devanagari)
  /(?:मैसेज|मेसेज|संदेश|मैसेजों|मेसेजों)\s*(?:मत|न|ना)\s*(?:भेजो|भेजें|भेजिए|भेजना|करो|कीजिए)/,
  /(?:मुझे|हमें)\s*(?:मैसेज|मेसेज|संदेश)?\s*(?:मत|न|ना)\s*(?:भेजो|भेजें|भेजिए|भेजना|करो)/,
  /(?:परेशान|तंग)\s*(?:मत|न)\s*(?:करो|कीजिए|करना)/,
  /(?:मैसेज|मेसेज|संदेश)\s*बंद/,
  /(?:स्टॉप|अनसब्सक्राइब|ऑप्ट\s*आउट)/,
  // Tamil
  /(?:செய்தி|செய்திகள்|மெசேஜ்|மெசேஜ்கள்|மின்னஞ்சல்)\s*(?:அனுப்பாதீர்கள்|அனுப்ப\s*வேண்டாம்|அனுப்பாதே|வேண்டாம்)/,
  /(?:தொல்லை|தொந்தரவு)\s*(?:கொடுக்காதீர்கள்|செய்யாதீர்கள்|கூடாது)/,
  /(?:அனுப்பாதீர்கள்|அனுப்ப\s+வேண்டாம்)/,
  /(?:ஸ்டாப்|நிறுத்துங்கள்|நிறுத்து)/,
];

export function isOptOutPhrase(text: string): boolean {
  const t = foldText(text);
  if (!t) return false;
  return OPTOUT_PHRASES.some((re) => re.test(t));
}

/* -------------------------------------------------------------------------- */
/* Abuse                                                                       */
/* -------------------------------------------------------------------------- */

const ABUSE_LATIN_RE = new RegExp(
  [
    '\\b(?:idiots?|stupid|dumb|useless|morons?|imbeciles?|fools?|losers?|fuck(?:ing|ed|ers?)?|shit(?:ty)?|bullshit|assholes?|bastards?|bitches|bitch|bloody|damn|shut\\s+up|go\\s+to\\s+hell|worst\\s+company|fraud\\s+company|scam\\s+company|scammers?|harass(?:ing|ment)?\\s+me)\\b',
    '\\b(?:pagal|paagal|pagalpan|bekar|bekaar|nalayak|nalaayak|gadha|gaddha|gadhe|kamina|kamine|kameene|kutte|kutta|kuttay|chutiya|chutiye|chutie|madarchod|bhosdi|bhosdike|harami|haramkhor|haramzade|bakwas|bakwaas|faltu|faltugiri|lodu|laude|jhatu|gaandu|gandu|suar|suvar|badtameez|bewakoof|bevakoof)\\b',
    '\\b(?:dimag|dimaag|dimaag)\\s+(?:mat|na)\\s+(?:khao|kha|khaao|khilao)\\b',
    '\\b(?:pareshan|pareshaan)\\s+mat\\s+karo\\b.*\\b(?:bekar|bekaar|pagal|faltu|useless)\\b',
  ].join('|'),
  'i',
);

const ABUSE_NATIVE_RE = new RegExp(
  [
    '(?:बेकार|बेकार|पागल|पागलपन|नालायक|गधा|गधे|कमीना|कमीने|कुत्ता|कुत्ते|कुत्तों|चूतिया|चूतिये|हरामी|हरामखोर|हरामज़ादे|बकवास|फालतू|फालतू|लोडू|गांडू|सुअर|बदतमीज़|बदतमीज|बेवकूफ|बेवकूफ़|मूर्ख|नीच|कमीनी|दिमाग\s*मत\s*खाओ|दिमाग\s*मत\s*खा|भाड़\s*में\s*जाओ)',
    '(?:பயனற்ற\w*|முட்டாள்\w*|முட்டாள்தனம்|கழுதை|நாயே|கேவலமான\w*|கேவலம்|மோசமான\w*|அற்பமான\w*|ஒழுங்கு\s*கெட்ட\w*|போக்கிரி\w*|கயவன்|துரோக\w*|நரகத்திற்கு|நரகம்)',
  ].join('|'),
);

export function detectAbuse(text: string): string | null {
  const t = foldText(text);
  if (!t) return null;
  const m = ABUSE_LATIN_RE.exec(t) || ABUSE_NATIVE_RE.exec(t);
  return m ? m[0] : null;
}

/**
 * Safety priority: standalone STOP wins; otherwise insulting / abusive content
 * is closed politely (not treated as opt-out); then explicit "stop messaging"
 * phrases are honoured as opt-out.
 */
export function detectSafety(text: string): { kind: SafetyIntent; match?: string } {
  const t = foldText(text);
  if (!t) return { kind: null };
  if (isPureStop(t)) return { kind: 'stop', match: 'STOP' };
  const abuse = detectAbuse(t);
  if (abuse) {
    // A message with abuse + standalone STOP still means opt-out.
    if (/\bstop\b/i.test(t) && !/\bstop\s+\w+/i.test(t.replace(/\bstop[\s.!]*$/i, ''))) {
      return { kind: 'stop', match: 'STOP' };
    }
    return { kind: 'abuse', match: abuse };
  }
  if (isOptOutPhrase(t)) return { kind: 'opt_out', match: 'do-not-message' };
  return { kind: null };
}

/* -------------------------------------------------------------------------- */
/* Discount / refund / free-delivery asks (never promise)                      */
/* -------------------------------------------------------------------------- */

const PROMISE_RES: RegExp[] = [
  /\b(?:discounts?|refunds?|cashback|coupons?|promo\s*code|concession|free\s+delivery|free\s+mein|free\s+me|for\s+free|free\s+of\s+cost|waive[r]?|money\s+back|\d+\s*%\s*(?:off|discount)|percent\s+off|sasta\s+karo|saste\s+mein|kam\s+price|price\s+kam|rate\s+kam|daam\s+kam|bill\s+kam|kam\s+kar\s+do|kam\s+kardo|kuch\s+kam\s+kar\s+do|muft|mufat)\b/i,
  /(?:छूट|डिस्काउंट|डिस्काउन्ट|रिफंड|रिफन्ड|कैशबैक|कूपन|कीमत\s*कम|दाम\s*कम|रेट\s*कम|बिल\s*कम|कम\s*कर\s*दो|कम\s*करो|पैसे\s*वापस|पैसा\s*वापस|पैसे\s*लौटा|पैसा\s*लौटा|पैसे\s*लौटाना|मुफ्त|मुफ़्त|फ्री\s*डिलीवरी|फ्री\s*में|कैश\s*बैक)/,
  /\b(?:chhoot|chhut|discount|refund|refund\s+do|paise\s+wapas|paisa\s+wapas|paise\s+wapas\s+do|paisa\s+wapas\s+do|paisa\s+wapas\s+karo|paise\s+laouta|paisa\s+laouta|paisa\s+wapas\s+ka\s+intezaam|price\s+kam|rate\s+kam|daam\s+kam|bill\s+kam|kuch\s+kam\s+kar|kam\s+kar\s+do|kam\s+kardo|free\s+delivery|free\s+me|muft|muft\s+mein|cashback)\b/i,
  /(?:தள்ளுபடி|தள்ளுபடியை|கழிவு|ரிஃபண்ட்|ரீஃபண்ட்|பணம்\s*திரும்ப|பணத்தை\s*திருப்பி|பணம்\s*வேண்டும்|இலவசம்|இலவச|விலை\s*குறை|குறைவான\s*விலை|கூப்பன்|கேஷ்பேக்|சலுகை|தள்ளுபடி\s*கொடு)/,
];

const NEGATED_PROMISE_RE =
  /(?:\b(?:don'?t|do\s+not|no|not|never|without)\b[^.!?।]{0,25}\b(?:want|need|asking|ask|give|any)?\s*(?:discount|refund|free)|(?:नहीं|नही|मत)\s*[^।.!?]{0,20}(?:छूट|डिस्काउंट|रिफंड|मुफ्त|फ्री)|(?:தள்ளுபடி|ரிஃபண்ட்|இலவசம்)[^.!?]{0,15}(?:வேண்டாம்|இல்லை))/i;

export function detectPromiseRequest(text: string): boolean {
  const t = foldText(text);
  if (!t) return false;
  const hit = PROMISE_RES.some((re) => re.test(t));
  if (!hit) return false;
  if (NEGATED_PROMISE_RE.test(t) && !/(?:दो|do|கொடு|give|chahiye|चाहिए|வேண்டும்)/i.test(t.replace(NEGATED_PROMISE_RE, ''))) {
    return false;
  }
  return true;
}

/* -------------------------------------------------------------------------- */
/* Refusal / never ordered / RTO                                               */
/* -------------------------------------------------------------------------- */

const NEVER_ORDERED_RES: RegExp[] = [
  /\b(?:never|didn'?t|did\s+not|have\s+not|haven'?t|not)\s+(?:order|ordered|place|placed|purchase|purchased|buy|bought|book|booked)\b/i,
  /\b(?:order|item|parcel|package)\s+(?:is\s+)?not\s+mine\b/i,
  /\bnot\s+my\s+(?:order|parcel|package|item)\b/i,
  /\bi\s+never\s+(?:asked|requested|bought|ordered)\b/i,
  /\bmaine\s+(?:ye|yeh|ye|isko|ise|order|koi)?\s*(?:order\s+)?(?:nahi|nahin|nai)\s+(?:kiya|mangaya|mangwa|order\s+kiya|book\s+kiya)\b/i,
  /\border\s+(?:hi\s+)?(?:nahi|nahin|nai)\s+(?:kiya|kari|mangaya)\b/i,
  /(?:मैंने|मैने)\s*(?:यह|ये|इसे|इसको|कोई)?\s*(?:ऑर्डर|आर्डर|order)?\s*(?:नहीं|नही)\s*(?:किया|मंगाया|मंगवाया|ऑर्डर\s*किया)/,
  /(?:ऑर्डर|आर्डर|order)\s*(?:मैंने\s*)?(?:नहीं|नही)\s*(?:किया|मंगाया)/,
  /(?:நான்|நாங்கள்)?\s*(?:இதை|இந்த|எந்த)?\s*(?:ஆர்டர்|ஆர்டரை|ஆர்டர்)\s*(?:செய்யவில்லை|செய்ய\s*வில்லை|இடவில்லை|பண்ணவில்லை)/,
  /(?:ஆர்டர்|ஆர்டரை)\s*(?:செய்யவில்லை|செய்ய\s*வில்லை)/,
  /(?:இது\s*)?என்\s*ஆர்டர்\s*இல்லை/,
];

const REFUSAL_RES: RegExp[] = [
  /\b(?:cancel(?:\s+(?:it|this|the\s+order|my\s+order|order))?|cancelled?|cancel\s+karo|cancel\s+kar\s+do|cancel\s+kardo|cancel\s+karwa)\b/i,
  /\b(?:return\s+(?:it|this|the\s+order|my\s+order|order|to\s+sender)|send\s+(?:it\s+)?back|take\s+(?:it\s+)?back|send\s+it\s+back|return\s+karo|return\s+kar\s+do|return\s+karwa)\b/i,
  /\b(?:don'?t|do\s+not|dont)\s+(?:want|need)\s+(?:it|this|the\s+order|this\s+order|the\s+product|anything)?\s*(?:anymore|now|at\s+all)?\b/i,
  /\b(?:not\s+interested|no\s+longer\s+(?:need|want)|won'?t\s+(?:take|accept|buy)|will\s+not\s+(?:take|accept|buy)|i\s+refuse|refuse\s+(?:it|the\s+order|delivery))\b/i,
  /\b(?:nahi|nahin|nai)\s+(?:chahiye|chaiye|chahie|chahiye\s+ab)\b/i,
  /\b(?:nahi|nahin|nai)\s+(?:lunga|lengi|lana|lana|lena|le\s+lunga|lungi)\b/i,
  /\b(?:ab\s+)?nahi\s+chahiye\b/i,
  /\b(?:wapas|waps|vapas)\s*(?:le\s*jao|le\s*jaiye|le\s*ja|le\s*jana|bhej\s*do|bhejo|kar\s*do|karo|de\s*do|de\s*dijiye|le\s*lo)\b/i,
  /\b(?:wapas|waps|vapas)\s+(?:le|bhej|kar)\b/i,
  /\b(?:wapas|waps)\s+le\s+jao\b/i,
  /\b(?:nahi|nahin)\s+(?:karna|chahiye)\s+(?:hai)?\b/i,
  /(?:नहीं|नही)\s*चाहिए/,
  /(?:अब\s*)?नहीं\s*(?:चाहिए|लूंगा|लूँगा|लूंगी|चाहिये)/,
  /(?:वापस|वापिस)\s*(?:ले\s*जाओ|ले\s*जाइए|भेज\s*दो|भेज\s*दीजिए|कर\s*दो|करो|ले\s*लो)/,
  /(?:ऑर्डर|आर्डर|order)\s*(?:रद्द|कैंसिल|कॅन्सल)/,
  /(?:रद्द|कैंसिल|कॅन्सल)\s*(?:कर|करो|कर\s*दो|कीजिए|कर\s*दीजिए)/,
  /(?:वापस|वापिस)\s*(?:भेज|ले|कर)/,
  /(?:இனி\s*)?வேண்டாம்(?:\s|$|[,.!])/,
  /(?:திருப்பி|திரும்ப)\s*(?:அனுப்புங்கள்|அனுப்பு|அனுப்ப\s*வேண்டாம்|கொடுங்கள்|கொடு|எடுத்துச்\s*செல்லுங்கள்|கொண்டு\s*வாருங்கள்)/,
  /(?:ரத்து|கேன்சல்|நிறுத்து|நிறுத்துங்கள்)/,
  /(?:வாங்க\s*மாட்டேன்|எடுத்துக்கொள்ள\s*மாட்டேன்|எடுக்க\s*மாட்டேன்|வேண்டாம்\s*எனக்கு)/,
];

const PAYMENT_WORDS_RE =
  /\b(?:online|upi|prepaid|pre-paid|payment|pay|link|card|netbanking|net\s*banking|gpay|google\s*pay|phonepe|paytm|razorpay)\b|(?:ऑनलाइन|ऑनलाईन|ऑन-लाइन|यूपीआई|यूपीअाई|पेमेंट|भुगतान|लिंक|कार्ड|ऑनलाइन\s+भुगतान)|(?:ஆன்லைன்|ஆன்லைனில்|ஆன்\s*லைன்|யுபிஐ|தளம்|இணைப்பு|பணம்\s*செலுத்த|ஆன்லைனில்\s*செலுத்த)/i;

function isNegatedCancel(t: string, index: number): boolean {
  const prefix = t.slice(Math.max(0, index - 28), index);
  return /\b(?:don'?t|do\s+not|dont|not|never|no)\s*$/.test(prefix) || /(?:मत|नहीं|नही|வேண்டாம்)\s*$/.test(prefix);
}

export function isNeverOrdered(text: string): boolean {
  const t = foldText(text);
  return NEVER_ORDERED_RES.some((re) => re.test(t));
}

export function detectRefusal(text: string): boolean {
  const t = foldText(text);
  if (!t) return false;
  if (isNeverOrdered(t)) return true;
  const talksPayment = PAYMENT_WORDS_RE.test(t);
  // "I don't want online payment / UPI / prepaid" is declining online payment, not the order.
  const declinedPayment =
    /\b(?:don'?t|do\s+not|dont|no)\s+(?:want|need|wish)?\s*(?:to\s+)?(?:pay\s+)?(?:online|upi|prepaid|pre-?paid|payment|link|card|netbanking|net\s*banking|gpay|phonepe|paytm)\b/i.test(
      t,
    ) ||
    /(?:online|upi|prepaid|pre-?paid|payment|link|ऑनलाइन|ऑनलाईन|यूपीआई|प्रीपेड|पेमेंट|लिंक|ஆன்லைன்|யுபிஐ|ப்ரீபெயிட்|இணைப்பு)[^.!?।]{0,14}(?:nahi|nahin|nai|not|नहीं|नही|ना|इल्लै|இல்லை|வேண்டாம்)/i.test(
      t,
    );
  for (const re of REFUSAL_RES) {
    const m = re.exec(t);
    if (!m) continue;
    const matched = m[0];
    if (/\bcancel/.test(matched) || /(?:कैंसिल|कॅन्सल|रद्द|ரத்து|கேன்சல்)/.test(matched)) {
      if (isNegatedCancel(t, m.index)) continue;
    }
    if (/\b(?:don'?t|do\s+not|dont)\s+(?:want|need)\b/i.test(matched)) {
      if (declinedPayment) continue;
      // If the thing not wanted is cash / COD and payment is mentioned, skip.
      const tail = t.slice(m.index, m.index + 40);
      if (talksPayment && /\b(?:cash|cod|नकद|कैश|பணம்)\b/i.test(tail)) continue;
      // "don't want it to be delayed" / "don't want any problem" are not refusals.
      if (/\b(?:delay|problem|trouble|issue|wrong|again|wait)\b/i.test(tail)) continue;
    }
    if (/(?:nahi|nahin|nai)\s+chahiye/i.test(matched)) {
      if (declinedPayment) continue;
      if (talksPayment) {
        // "cash nahi chahiye, online karunga"
        const seg = t.slice(Math.max(0, m.index - 20), m.index + 25);
        if (/\b(?:cash|cod|paise|paisa)\b/i.test(seg)) continue;
      }
    }
    if (matched.includes('வேண்டாம்') && declinedPayment) continue;
    return true;
  }
  return false;
}

export function containsPaymentWord(text: string): boolean {
  return PAYMENT_WORDS_RE.test(foldText(text));
}

/* -------------------------------------------------------------------------- */
/* Payment / prepaid willingness                                               */
/* -------------------------------------------------------------------------- */

export interface PaymentDetection {
  explicit: boolean;
  cashIssue: boolean;
  question: boolean;
  directive: boolean;
}

const PAYMENT_EXPLICIT_RE = new RegExp(
  [
    '\\b(?:online|upi|prepaid|pre-paid|payment\\s*link|pay\\s*link|payment\\s*mode|pay\\s+online|online\\s+pay|pay\\s+now|abhi\\s+pay|pay\\s+karta|pay\\s+sakta|pay\\s+kar\\s+(?:do|dunga|doonga)|send\\s+(?:me\\s+)?(?:a\\s+)?(?:payment\\s+|upi\\s+)?link|send\\s+link|link\\s+bhej\\w*|link\\s+send|link\\s+de\\s*do|link\\s+do|google\\s*pay|gpay|phonepe|paytm|razorpay|card\\s+se|netbanking|net\\s+banking|net\\s+bank)\\b',
    '(?:ऑनलाइन|ऑनलाईन|ऑन-लाइन|ऑनलाइन\\s*भुगतान|ऑनलाइन\\s*पेमेंट|यूपीआई|यूपीआई\\s*से|पेमेंट\\s*लिंक|लिंक\\s*भेज|पेमेंट\\s*कर|ऑनलाइन\\s*पे|कार्ड\\s*से|नेट\\s*बैंकिंग|फोनपे|पेटीएम|गूगल\\s*पे)',
    '(?:ஆன்லைன்|ஆன்லைனில்|ஆன்லைனில்\\s*செலுத்த|ஆன்லைன்\\s*பணம்|இணையத்தில்|யுபிஐ|யூபிஐ|பணம்\\s*செலுத்த|பணம்\\s*கட்ட|பணம்\\s*செலுத்தலாமா|பணம்\\s*செலுத்த\\s*முடியுமா|லிங்க்|இணைப்பு\\s*அனுப்ப|இணைப்பை\\s*அனுப்ப)',
  ].join('|'),
  'i',
);

const CASH_ISSUE_RE = new RegExp(
  [
    '(?:\\b(?:cash|cod|cash\\s+on\\s+delivery)\\b[^.!?।]{0,30}\\b(?:nahi|nahin|nai|not|no|none|short|less|problem|issue)\\b)',
    '(?:\\b(?:nahi|nahin|nai|not|no|didn\'?t|did\\s+not|couldn\'?t|could\\s+not|don\'?t|do\\s+not)\\b[^.!?।]{0,25}\\b(?:have\\s+|had\\s+)?(?:cash|cod|change|money)\\b)',
    '(?:\\bcash\\s+(?:was\\s+)?not\\s+(?:ready|available|there|enough)\\b)',
    '(?:\\bno\\s+cash\\b|\\bcash\\s+problem\\b|\\bcash\\s+nhi\\b|\\bcash\\s+nahi\\b|\\bcod\\s+nahi\\b)',
    '(?:पैसा\\s*(?:नहीं|नही)|पैसे\\s*(?:नहीं|नही)|नकद\\s*(?:नहीं|नही)|कैश\\s*(?:नहीं|नही)|नकद\\s+नहीं\\s+था|पैसे\\s+नहीं\\s+थे|छुट्टा\\s*(?:नहीं|नही))',
    '(?:பணம்\\s*(?:இல்லை|இல்ல|இல்லாமல்|கிடையாது)|நகத\\s*(?:இல்லை|இல்ல)|கேஷ்\\s*(?:இல்லை|இல்ல)|பணம்\\s+இல்லாததால்)',
  ].join('|'),
  'i',
);

export function detectPayment(text: string): PaymentDetection {
  const t = foldText(text);
  const explicit = PAYMENT_EXPLICIT_RE.test(t);
  const cashIssue = CASH_ISSUE_RE.test(t);
  const question =
    /[?]/.test(t) ||
    /\b(?:can\s+i|could\s+i|is\s+it\s+possible|may\s+i|shall\s+i|should\s+i|do\s+you|can\s+you|is\s+there)\b/i.test(t) ||
    /(?:kya\s+(?:main|mai|hum|aap|ye)|sakta\s+hoon|sakti\s+hoon|sakta\s+hu|sakte\s+hai|kar\s+sakta|ho\s+sakta|chalega\s+kya)/i.test(t) ||
    /(?:क्या\s+(?:मैं|हम|आप)|सकता\s+हूँ|सकता\s+हूं|सकती\s+हूँ|सकते\s+हैं|हो\s+सकता)/.test(t) ||
    /(?:செலுத்தலாமா|முடியுமா|முடியுமா\?|செய்யலாமா|வேண்டுமா)/.test(t);
  const directive = !question && (explicit || /\b(?:bhej\s*do|bhejo|karo|kar\s*do|send|switch|change|link)\b/i.test(t));
  return { explicit, cashIssue, question, directive };
}

/* -------------------------------------------------------------------------- */
/* Yes / No                                                                    */
/* -------------------------------------------------------------------------- */

const YES_START_RE =
  /^(?:yes|yeah|yep|yup|ya|y|sure|ok|okay|okey|fine|correct|right|absolutely|definitely|please|go\s+ahead|do\s+it|book\s+it|confirm|confirmed|sounds\s+good|that\s+works|works\s+for\s+me|works|haan|han|haanji|hanji|ha|haa|haan\s+ji|ji|jee|ji\s+haan|sahi|sahi\s+hai|theek|thik|theek\s+hai|thik\s+hai|bilkul|chalega|chalo|kar\s+do|kardo|bhej\s+do|bhejo|confirm\s+karo|ஆம்|ஆமா|ஆமாம்|சரி|சரியானது|ஓகே|செய்யுங்கள்|அனுப்புங்கள்)(?=$|[\s,.!?।;:])/i;

const YES_DEVANAGARI_RE = /^(?:हाँ|हां|हा|जी|जी\s+हाँ|जी\s+हां|सही|सही\s+है|ठीक|ठीक\s+है|बिल्कुल|कर\s+दो|भेज\s+दो|चलो|हाँ\s+जी)(?=$|[\s,.!?।;:])/;

const YES_PHRASE_RE =
  /\b(?:that'?s\s+(?:correct|right)|that\s+is\s+(?:correct|right)|sounds\s+good|works\s+for\s+me|please\s+do|go\s+ahead|yes\s+please|yes\s+sure|yes\s+ok|ok\s+sure|okay\s+sure|sure\s+please|of\s+course)\b/i;

const NO_START_RE =
  /^(?:no|nope|nop|nahi|nahin|nhi|nai|na|nay|never|wrong|incorrect|galat|galat\s+hai|not\s+(?:correct|right|ok|okay|needed|required|now|interested)|don'?t|do\s+not|dont|doesn'?t|does\s+not|won'?t|will\s+not|cancel|change|badlo|badal|badal\s+do|not\s+ok|isn'?t\s+right|sahi\s+nahi|nahi\s+sahi|नहीं|नही|ना|गलत|सही\s+नहीं|नहीं\s+सही|बदल|இல்லை|இல்ல|வேண்டாம்|வேணாம்|தவறு|சரி\s*இல்லை|மாற்ற|மாத்த)/i;

export function detectYes(text: string): boolean {
  const t = foldText(text);
  if (!t) return false;
  // Strip a leading "yes" that's part of "yes, but ..." is still an affirmation.
  if (YES_DEVANAGARI_RE.test(t)) return true;
  if (YES_START_RE.test(t)) return true;
  if (YES_PHRASE_RE.test(t)) return true;
  return false;
}

export function detectNo(text: string): boolean {
  let t = foldText(text);
  if (!t) return false;
  // "no problem", "no worries", "no issue" are not negative answers.
  t = t.replace(/\bno\s+(?:problem|worries|issue|need\s+to\s+worry)\b/gi, ' ').replace(/\bnot\s+bad\b/gi, ' ').trim();
  if (!t) return false;
  if (NO_START_RE.test(t)) return true;
  return false;
}

/* -------------------------------------------------------------------------- */
/* Greetings / thanks / off-topic                                              */
/* -------------------------------------------------------------------------- */

export function isGreeting(text: string): boolean {
  const t = compact(text);
  return /^(?:hi+|hello+|hey+|namaste|namaskar|pranam|vanakkam|good\s+(?:morning|afternoon|evening)|gm|hlo|हैलो|नमस्ते|नमस्कार|வணக்கம்)(?:\s+(?:sir|madam|bhaiya|ji|team|dellivery|dellivery))?$/i.test(
    t,
  );
}

export function isThanks(text: string): boolean {
  const t = compact(text);
  return /^(?:(?:ok|okay|thanks|thank\s+you|thankyou|thx|tysm|great|done|got\s+it|fine|dhanyavaad|shukriya|धन्यवाद|शुक्रिया|நன்றி)(?:\s+(?:a\s+lot|so\s+much|very\s+much|ji|bhai|bhaiya|sir|madam))*[\s.!]*)$/i.test(
    t,
  );
}

const OFF_TOPIC_TOPIC_RE = new RegExp(
  [
    '\\b(?:cricket|scores?|football|match\\s+(?:score|result|kaun|who)|who\\s+won|kisne\\s+jeeta|kaun\\s+jeeta|jeeta|jeet|ipl|fifa)\\b',
    '\\b(?:weather|mausam|temperature|barish|rain\\s+forecast)\\b',
    '\\b(?:joke|jokes|chutkula|funny\\s+video|hasao|hansao|shayari|poem|kavita|kahani|story\\s+sunao)\\b',
    '\\b(?:movie|film|web\\s+series|song|gaana|gana|playlist|netflix|youtube\\s+video|reel)\\b',
    '\\b(?:news|samachar|headlines|politics|election|chunav|prime\\s+minister|who\\s+is\\s+(?:the\\s+)?(?:pm|president|cm)|president\\s+kaun|pm\\s+kaun|cm\\s+kaun|stock\\s+(?:price|market)|share\\s+market|crypto|bitcoin|lottery|horoscope|rashifal|astrology)\\b',
    '\\b(?:recipe|khana\\s+banana|how\\s+to\\s+cook|write\\s+(?:a\\s+)?(?:code|essay|email|letter)|homework|maths?\\s+problem|solve\\s+this|translate\\s+(?:this|into))\\b',
    '\\b(?:recommend|suggest|suggestion|which\\s+(?:phone|mobile|laptop|car)|best\\s+(?:phone|mobile|laptop|car)|accha\\s+(?:phone|mobile|laptop|gaana|movie)|achha\\s+(?:phone|mobile)|batao\\s+(?:koi|ek)\\s+(?:accha|achha)?\\s*(?:phone|mobile|laptop)|phone\\s+batao|mobile\\s+batao)\\b',
    '(?:क्रिकेट|मैच|स्कोर|मौसम|मज़ाक|मजाक|चुटकुला|फिल्म|फ़िल्म|गाना|गाने|खबर|समाचार|चुनाव|राजनीति|कविता|कहानी|राशिफल|खाना\s+बनाना|नौकरी|स्टॉक|शेयर\s+बाजार)',
    '(?:கிரிக்கெட்|மேட்ச்|ஸ்கோர்|வானிலை|நகைச்சுவை|ஜோக்|படம்|சினிமா|பாடல்|பாட்டு|செய்தி|அரசியல்|தேர்தல்|கவிதை|கதை|ராசிபலன்|சமையல்|வேலை)',
    '(?:जोक|मौसम|मूवी|न्यूज़|वेदर|கிரிக்கெட்|ஸ்கோர்)',
  ].join('|'),
  'i',
);

const SERVICE_CONTEXT_RE = new RegExp(
  [
    '\\b(?:delivery|deliver|delivered|order|orders|ordered|courier|parcel|package|shipment|shipping|product|item|address|pincode|pin\\s*code|landmark|house|flat|plot|building|street|cash|cod|pay|payment|online|upi|prepaid|link|refund|discount|return|replace|exchange|exchange\\s+order|delivery\\s+slot|slot|reschedule|re-?attempt|attempt|drop|dispatch|tracking|track|awb|courier\\s+boy|boy|delivery\\s+boy|delivery\\s+man|doorstep|door|reach|call|phone|missed|unreachable|switch(?:ed)?\\s+off|switched\\s+off|busy|not\\s+at\\s+home|travel(?:l)?ing|out\\s+of\\s+station|hospital|out\\s+of\\s+town|ghar|bahar|office)\\b',
    '(?:डिलीवरी|डिलिवरी|ऑर्डर|आर्डर|पार्सल|पैकेज|पता|पिनकोड|नकद|पेमेंट|भुगतान|ऑनलाइन|छूट|रिफंड|वापस|स्लॉट|फोन|कॉल|घर|बाहर|दफ्तर|कूरियर|डिलीवरी\s+बॉय)',
    '(?:டெலிவரி|டெலிவரி|ஆர்டர்|பார்சல்|முகவரி|பின்கோடு|பணம்|பணம்\s*செலுத்த|ஆன்லைன்|திருப்பி|செய்தி|அழைப்பு|தொலைபேசி|வீடு|வெளியூர்|மருத்துவமனை|அலுவலகம்|கூரியர்)',
  ].join('|'),
  'i',
);

const CHITCHAT_QUESTION_RE =
  /(?:^|\s)(?:what|who|which|when|where|why|how|can\s+you|could\s+you|do\s+you\s+know|tell\s+me|recommend|suggest|any\s+idea)(?:\s|\?|$)|(?:\?$)|(?:क्या|कौन|कब|कहाँ|कहां|क्यों|कैसे|बताओ|बताइए)(?:\s|$|\?)|(?:என்ன|யார்|எப்போது|எங்கே|ஏன்|எப்படி|சொல்லுங்கள்)/i;

export function isOffTopic(text: string): boolean {
  const t = foldText(text);
  if (!t) return false;
  if (OFF_TOPIC_TOPIC_RE.test(t)) return true;
  if (SERVICE_CONTEXT_RE.test(t)) return false;
  // A general knowledge / chit-chat question with no delivery context at all.
  if (CHITCHAT_QUESTION_RE.test(t) && t.split(/\s+/).length >= 2) return true;
  return false;
}

export { compact, PAYMENT_WORDS_RE };
