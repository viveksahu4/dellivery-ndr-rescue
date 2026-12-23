/**
 * Customer-facing message templates in English, Hindi (Devanagari), Hinglish
 * (Roman Hindi) and Tamil. Deterministic and safe: no message ever promises a
 * refund, discount, waiver or free delivery. Tone is configurable per brand.
 */
import { formatDate } from '../dates';
import type { Language } from '../types';
import { shortName } from '../pii';
import type { Slot } from './dates-nlu';

export type Tone = 'warm' | 'friendly' | 'playful' | 'formal' | 'concise';

export interface OpeningCtx {
  name: string;
  brand: string;
  item: string;
  amount: string;
  reason: string;
  tone: Tone;
}

export function greeting(lang: Language, tone: Tone, name: string): string {
  const n = shortName(name);
  const hi: Record<Tone, string> = {
    warm: `नमस्ते ${n},`,
    friendly: `नमस्ते ${n},`,
    playful: `हैलो ${n}!`,
    formal: `प्रिय ${n},`,
    concise: `नमस्ते ${n},`,
  };
  const ta: Record<Tone, string> = {
    warm: `வணக்கம் ${n},`,
    friendly: `வணக்கம் ${n},`,
    playful: `ஹாய் ${n}!`,
    formal: `அன்புள்ள ${n},`,
    concise: `வணக்கம் ${n},`,
  };
  const en: Record<Tone, string> = {
    warm: `Hi ${n},`,
    friendly: `Hi ${n},`,
    playful: `Hey ${n}!`,
    formal: `Dear ${n},`,
    concise: `Hi ${n},`,
  };
  const hg: Record<Tone, string> = {
    warm: `Hi ${n},`,
    friendly: `Hi ${n},`,
    playful: `Hey ${n}!`,
    formal: `Namaste ${n},`,
    concise: `Hi ${n},`,
  };
  if (lang === 'hi') return hi[tone] || hi.friendly;
  if (lang === 'ta') return ta[tone] || ta.friendly;
  if (lang === 'hinglish') return hg[tone] || hg.friendly;
  return en[tone] || en.friendly;
}

export function slotLabel(lang: Language, slot: Slot | string): string {
  const map: Record<string, Record<string, string>> = {
    en: { morning: 'morning', afternoon: 'afternoon', evening: 'evening' },
    hinglish: { morning: 'subah', afternoon: 'dopahar', evening: 'shaam' },
    hi: { morning: 'सुबह', afternoon: 'दोपहर', evening: 'शाम' },
    ta: { morning: 'காலை', afternoon: 'மதியம்', evening: 'மாலை' },
  };
  return (map[lang] || map.en)[slot] || String(slot);
}

function dateSlot(lang: Language, date: string, slot: Slot | string): string {
  return `${formatDate(date, lang)} (${slotLabel(lang, slot)})`;
}

function stopHint(lang: Language): string {
  if (lang === 'hi') return 'मैसेज बंद करने के लिए STOP लिखें।';
  if (lang === 'hinglish') return 'Messages band karne ke liye STOP likhein.';
  if (lang === 'ta') return 'செய்திகளை நிறுத்த STOP அனுப்பவும்.';
  return 'Reply STOP to opt out.';
}

export function renderOpening(lang: Language, c: OpeningCtx): string {
  const g = greeting(lang, c.tone, c.name);
  const stop = stopHint(lang);
  const b = c.brand;
  const it = c.item;
  const amt = c.amount;
  switch (c.reason) {
    case 'CUSTOMER_NOT_REACHABLE':
      if (lang === 'hi')
        return `${g} आज हमारा कूरियर आपका ${b} ऑर्डर (${it}) डिलीवर नहीं कर पाया क्योंकि आपसे संपर्क नहीं हो सका। मैं दोबारा डिलीवरी की कोशिश बुक कर सकता हूँ — किस दिन (कल, परसों या अगले 3 दिनों में कभी भी) और किस समय (सुबह, दोपहर या शाम) सुविधा रहेगी? ${stop}`;
      if (lang === 'hinglish')
        return `${g} aaj courier aapka ${b} order (${it}) deliver nahi kar paya kyunki aap tak pahunch nahi paya. Main dobara delivery attempt book kar sakta hoon — kaunsa din theek hai (kal, parso ya agle 3 din mein) aur time (subah, dopahar ya shaam)? ${stop}`;
      if (lang === 'ta')
        return `${g} உங்கள் ${b} ஆர்டரை (${it}) இன்று டெலிவரி செய்ய முடியவில்லை — கூரியரால் உங்களைத் தொடர்பு கொள்ள முடியவில்லை. மீண்டும் டெலிவரி செய்ய ஏற்பாடு செய்யலாம் — எந்த நாள் (நாளை, நாளை மறுநாள் அல்லது அடுத்த 3 நாட்களில்) மற்றும் எந்த நேரம் (காலை, மதியம் அல்லது மாலை) வசதி? ${stop}`;
      return `${g} our courier couldn't deliver your ${b} order (${it}) today because they couldn't reach you. I can book another delivery attempt — which day works for you (tomorrow, day after tomorrow, or another date in the next 3 days), and would you prefer morning, afternoon or evening? ${stop}`;

    case 'FUTURE_DELIVERY_REQUESTED':
      if (lang === 'hi')
        return `${g} आपने ${b} ऑर्डर (${it}) की डिलीवरी कुछ समय बाद मांगी थी। मैं अब उसे बुक कर सकता हूँ — किस दिन (कल, परसों या अगले 3 दिनों में) और किस समय (सुबह, दोपहर या शाम) भिजवाना चाहेंगे? ${stop}`;
      if (lang === 'hinglish')
        return `${g} aapne ${b} order (${it}) ki delivery baad mein maangi thi. Main abhi slot book kar sakta hoon — kaunsa din (kal, parso ya agle 3 din mein) aur time (subah, dopahar ya shaam) chalega? ${stop}`;
      if (lang === 'ta')
        return `${g} உங்கள் ${b} ஆர்டரை (${it}) பிறகு டெலிவரி செய்ய வேண்டும் என்று கேட்டிருந்தீர்கள். இப்போது ஏற்பாடு செய்யலாம் — எந்த நாள் (நாளை, நாளை மறுநாள் அல்லது அடுத்த 3 நாட்களில்) மற்றும் எந்த நேரம் (காலை, மதியம் அல்லது மாலை) வசதி? ${stop}`;
      return `${g} you asked us to deliver your ${b} order (${it}) later. I can book that now — which day (tomorrow, day after tomorrow, or another date in the next 3 days) and time (morning, afternoon or evening) works for you? ${stop}`;

    case 'ADDRESS_ISSUE':
      if (lang === 'hi')
        return `${g} आपके ${b} ऑर्डर (${it}) की डिलीवरी नहीं हो पाई क्योंकि पता ठीक नहीं है। कृपया पूरा पता भेजें — मकान/फ्लैट नंबर, पास का लैंडमार्क और 6 अंकों का पिनकोड। मैं उसे अपडेट कर दूँगा। ${stop}`;
      if (lang === 'hinglish')
        return `${g} aapka ${b} order (${it}) isliye deliver nahi hua kyunki address mein thodi problem hai. Poora address bhejiye — house/flat number, paas ka landmark aur 6-digit pincode. Main update kar dunga. ${stop}`;
      if (lang === 'ta')
        return `${g} உங்கள் ${b} ஆர்டரை (${it}) டெலிவரி செய்ய முடியவில்லை — முகவரியில் சரிசெய்ய வேண்டியுள்ளது. முழு முகவரியை அனுப்புங்கள் — வீடு/ஃபிளாட் எண், அருகிலுள்ள அடையாளம் மற்றும் 6 இலக்க பின்கோடு. நான் புதுப்பிக்கிறேன். ${stop}`;
      return `${g} our courier couldn't deliver your ${b} order (${it}) because the address needs a fix. Please share the full address with the house/flat number, a nearby landmark and the 6-digit pincode, and I'll get it updated. ${stop}`;

    case 'CUSTOMER_REFUSED':
      if (lang === 'hi')
        return `${g} कूरियर ने बताया कि ${b} ऑर्डर (${it}) लेने से इनकार कर दिया गया था। अगर आपको यह अभी भी चाहिए, तो मैं दोबारा डिलीवरी की कोशिश बुक कर सकता हूँ; वरना मैं इसे ${b} को वापस भिजवा दूँगा। आप क्या चाहेंगे? ${stop}`;
      if (lang === 'hinglish')
        return `${g} courier ne bataya ki ${b} order (${it}) lene se mana kar diya gaya. Agar aapko abhi bhi chahiye, main dobara delivery attempt book kar sakta hoon; warna main ise ${b} ko wapas bhejwa dunga. Aap kya chahenge? ${stop}`;
      if (lang === 'ta')
        return `${g} ${b} ஆர்டரை (${it}) வாங்க மறுத்ததாக கூரியர் தெரிவித்துள்ளது. இன்னும் வேண்டுமெனில் மீண்டும் டெலிவரி செய்ய ஏற்பாடு செய்யலாம்; இல்லையெனில் ஆர்டரை ${b}க்கு திருப்பி அனுப்புகிறேன். உங்களுக்கு எது விருப்பம்? ${stop}`;
      return `${g} our courier reported that delivery of your ${b} order (${it}) was refused. If you'd still like it, I can book another delivery attempt; otherwise I'll have it returned to ${b}. What would you prefer? ${stop}`;

    case 'COD_NOT_READY':
      if (lang === 'hi')
        return `${g} आपका ${b} ऑर्डर (${it}, ${amt} कैश ऑन डिलीवरी) डिलीवरी के लिए निकला था, लेकिन कूरियर ने बताया कि नकद तैयार नहीं था। क्या मैं इसे प्रीपेड में बदलकर आपको सुरक्षित पेमेंट लिंक भेज दूँ? ${stop}`;
      if (lang === 'hinglish')
        return `${g} aapka ${b} order (${it}, ${amt} cash on delivery) delivery ke liye nikla tha, par courier ne bataya cash ready nahi tha. Kya main ise prepaid mein switch karke aapko secure payment link bhej doon? ${stop}`;
      if (lang === 'ta')
        return `${g} உங்கள் ${b} ஆர்டர் (${it}, ${amt} கேஷ் ஆன் டெலிவரி) டெலிவரிக்கு வந்தது, ஆனால் பணம் தயாராக இல்லை என்று கூரியர் கூறினார். இதை ப்ரீபெய்டாக மாற்றி பாதுகாப்பான பணம் செலுத்தும் லிங்க் அனுப்பட்டுமா? ${stop}`;
      return `${g} your ${b} order (${it}, ${amt} cash on delivery) is out for delivery, but the courier noted that cash wasn't ready. Would you like me to switch it to prepaid and send you a secure payment link? ${stop}`;

    default:
      if (lang === 'hi')
        return `${g} आपके ${b} ऑर्डर (${it}) की डिलीवरी नहीं हो पाई। मैं दोबारा डिलीवरी, पता अपडेट या प्रीपेड भुगतान में मदद कर सकता हूँ। आप क्या करना चाहेंगे? ${stop}`;
      if (lang === 'hinglish')
        return `${g} aapka ${b} order (${it}) deliver nahi ho paya. Main dobara delivery attempt, address update ya prepaid payment mein help kar sakta hoon. Aap kya karna chahenge? ${stop}`;
      if (lang === 'ta')
        return `${g} உங்கள் ${b} ஆர்டர் (${it}) டெலிவரி செய்ய முடியவில்லை. மீண்டும் டெலிவரி, முகவரி புதுப்பிப்பு அல்லது ஆன்லைன் பணம் செலுத்த உதவ முடியும். என்ன செய்ய விரும்புகிறீர்கள்? ${stop}`;
      return `${g} your ${b} order (${it}) couldn't be delivered. I can help with another delivery attempt, an address update or switching to prepaid. What would you like to do? ${stop}`;
  }
}

export interface ReminderCtx {
  name: string;
  brand: string;
  item: string;
  tone: Tone;
  pendingKind: string;
  reason?: string;
  date?: string;
  slot?: string;
  language: Language;
}

export function renderReminder(lang: Language, c: ReminderCtx): string {
  const g = greeting(lang, c.tone, c.name);
  const stop = stopHint(lang);
  let ask = '';
  const askDateSlot =
    lang === 'hi'
      ? 'किस दिन (कल, परसों या अगले 3 दिनों में, रविवार छोड़कर) और किस समय (सुबह, दोपहर या शाम) सुविधा रहेगी?'
      : lang === 'hinglish'
        ? 'Kaunsa din (kal, parso ya agle 3 din mein, Sunday chhod kar) aur time (subah, dopahar ya shaam) theek hai?'
        : lang === 'ta'
          ? 'எந்த நாள் (நாளை, நாளை மறுநாள் அல்லது அடுத்த 3 நாட்களில், ஞாயிறு தவிர) மற்றும் எந்த நேரம் (காலை, மதியம் அல்லது மாலை) வசதி?'
          : 'Which day (tomorrow, day after tomorrow or another date in the next 3 days, except Sunday) and time (morning, afternoon or evening) works for you?';
  if (c.pendingKind === 'reattempt_confirm' && c.date && c.slot) {
    const ds = dateSlot(lang, c.date, c.slot);
    ask =
      lang === 'hi'
        ? `क्या ${ds} आपके लिए ठीक है? कन्फर्म करने के लिए हाँ लिखें।`
        : lang === 'hinglish'
          ? `${ds} aapke liye theek hai? Confirm karne ke liye haan likhein.`
          : lang === 'ta'
            ? `${ds} உங்களுக்கு சரியா? உறுதிப்படுத்த ஆம் என அனுப்பவும்.`
            : `Does ${ds} work for you? Reply yes to confirm.`;
  } else if (c.pendingKind === 'address_confirm') {
    ask =
      lang === 'hi'
        ? 'क्या मैं पता अपडेट कर दूँ? कन्फर्म करने के लिए हाँ लिखें।'
        : lang === 'hinglish'
          ? 'Kya main address update kar doon? Confirm karne ke liye haan likhein.'
          : lang === 'ta'
            ? 'முகவரியை புதுப்பிக்கட்டுமா? உறுதிப்படுத்த ஆம் என அனுப்பவும்.'
            : 'Shall I save the updated address? Reply yes to confirm.';
  } else if (c.pendingKind === 'address_need') {
    ask =
      lang === 'hi'
        ? 'कृपया मकान/फ्लैट नंबर, पास का लैंडमार्क और 6 अंकों का पिनकोड भेजें।'
        : lang === 'hinglish'
          ? 'Please house/flat number, paas ka landmark aur 6-digit pincode bhejiye.'
          : lang === 'ta'
            ? 'வீடு/ஃபிளாட் எண், அருகிலுள்ள அடையாளம் மற்றும் 6 இலக்க பின்கோடை அனுப்பவும்.'
            : 'Please share the house/flat number, a nearby landmark and the 6-digit pincode.';
  } else if (c.pendingKind === 'prepaid_confirm') {
    ask =
      lang === 'hi'
        ? 'क्या मैं ऑर्डर को प्रीपेड में बदलकर पेमेंट लिंक भेज दूँ? हाँ लिखें।'
        : lang === 'hinglish'
          ? 'Kya main order ko prepaid mein switch karke payment link bhej doon? Haan likhein.'
          : lang === 'ta'
            ? 'ஆர்டரை ப்ரீபெய்டாக மாற்றி பணம் செலுத்தும் லிங்க் அனுப்பட்டுமா? ஆம் என அனுப்பவும்.'
            : 'Would you like me to switch it to prepaid and send the payment link? Reply yes to confirm.';
  } else if (c.pendingKind === 'rto_confirm') {
    ask =
      lang === 'hi'
        ? 'क्या मैं ऑर्डर वापस भिजवा दूँ? हाँ या नहीं लिखें।'
        : lang === 'hinglish'
          ? 'Kya main order return karwa doon? Haan ya nahi likhein.'
          : lang === 'ta'
            ? 'ஆர்டரைத் திருப்பி அனுப்பட்டுமா? ஆம் அல்லது இல்லை என அனுப்பவும்.'
            : 'Should I mark the order for return? Reply yes or no.';
  } else if (c.pendingKind === 'post_decline') {
    ask =
      c.reason === 'ADDRESS_ISSUE'
        ? lang === 'hi'
          ? 'क्या आप पता सुधारना चाहेंगे? मकान/फ्लैट नंबर, पास का लैंडमार्क और 6 अंकों का पिनकोड भेजें।'
          : lang === 'hinglish'
            ? 'Kya aap address theek karwana chahenge? House/flat number, paas ka landmark aur 6-digit pincode bhejiye.'
            : lang === 'ta'
              ? 'முகவரியைச் சரிசெய்ய விரும்புகிறீர்களா? வீடு/ஃபிளாட் எண், அருகிலுள்ள அடையாளம் மற்றும் 6 இலக்க பின்கோடை அனுப்பவும்.'
              : 'Would you like to fix the address instead? Please share the house/flat number, a nearby landmark and the 6-digit pincode.'
        : lang === 'hi'
          ? `क्या आप दोबारा डिलीवरी की कोशिश चाहते हैं? ${askDateSlot}`
          : lang === 'hinglish'
            ? `Kya aap dobara delivery attempt chahte hain? ${askDateSlot}`
            : lang === 'ta'
              ? `மீண்டும் டெலிவரி முயற்சி வேண்டுமா? ${askDateSlot}`
              : `Would you like another delivery attempt? ${askDateSlot}`;
  } else if (c.pendingKind === 'reattempt_need') {
    ask = askDateSlot;
  } else if (c.reason === 'ADDRESS_ISSUE') {
    ask =
      lang === 'hi'
        ? 'कृपया मकान/फ्लैट नंबर, पास का लैंडमार्क और 6 अंकों का पिनकोड भेजें।'
        : lang === 'hinglish'
          ? 'Please house/flat number, paas ka landmark aur 6-digit pincode bhejiye.'
          : lang === 'ta'
            ? 'வீடு/ஃபிளாட் எண், அருகிலுள்ள அடையாளம் மற்றும் 6 இலக்க பின்கோடையை அனுப்பவும்.'
            : 'Please share the house/flat number, a nearby landmark and the 6-digit pincode.';
  } else if (c.reason === 'COD_NOT_READY') {
    ask =
      lang === 'hi'
        ? 'क्या मैं इसे प्रीपेड में बदलकर सुरक्षित पेमेंट लिंक भेज दूँ? हाँ लिखें।'
        : lang === 'hinglish'
          ? 'Kya main ise prepaid mein switch karke secure payment link bhej doon? Haan likhein.'
          : lang === 'ta'
            ? 'இதை ப்ரீபெய்டாக மாற்றி பாதுகாப்பான பணம் செலுத்தும் லிங்க் அனுப்பட்டுமா? ஆம் என அனுப்பவும்.'
            : 'Would you like me to switch it to prepaid and send a secure payment link? Reply yes to confirm.';
  } else if (c.reason === 'CUSTOMER_REFUSED') {
    ask =
      lang === 'hi'
        ? 'यदि ऑर्डर अभी भी चाहिए तो हाँ लिखें और मैं दोबारा डिलीवरी बुक कर दूँगा; वरना नहीं लिखें और मैं इसे वापस भिजवा दूँगा।'
        : lang === 'hinglish'
          ? 'Agar order abhi bhi chahiye to haan likhein aur main dobara delivery book kar dunga; warna nahi likhein aur main ise return karwa dunga.'
          : lang === 'ta'
            ? 'ஆர்டர் இன்னும் வேண்டுமெனில் ஆம் என அனுப்பவும்; இல்லையெனில் இல்லை என அனுப்பவும்.'
            : 'If you still want the order, reply yes and I’ll book another delivery attempt; otherwise reply no and I’ll have it returned.';
  } else {
    ask =
      lang === 'hi'
        ? `क्या मैं दोबारा डिलीवरी बुक करूँ? ${askDateSlot}`
        : lang === 'hinglish'
          ? `Kya main dobara delivery book karoon? ${askDateSlot}`
          : lang === 'ta'
            ? `மீண்டும் டெலிவரி ஏற்பாடு செய்யட்டுமா? ${askDateSlot}`
            : `Would you like me to book another delivery attempt? ${askDateSlot}`;
  }
  if (lang === 'hi') return `${g} आपके ${c.brand} ऑर्डर (${c.item}) के बारे में एक छोटी याद दिलाना चाहता हूँ। ${ask} ${stop}`;
  if (lang === 'hinglish')
    return `${g} aapke ${c.brand} order (${c.item}) ke baare mein ek chhota reminder. ${ask} ${stop}`;
  if (lang === 'ta')
    return `${g} உங்கள் ${c.brand} ஆர்டர் (${c.item}) பற்றிய ஒரு சிறு நினைவூட்டல். ${ask} ${stop}`;
  return `${g} a quick reminder about your ${c.brand} order (${c.item}). ${ask} ${stop}`;
}

/* ----------------------------- Re-attempt -------------------------------- */

export function msgReattemptConfirm(lang: Language, date: string, slot: Slot): string {
  const ds = dateSlot(lang, date, slot);
  if (lang === 'hi') return `ठीक है — मैं ${ds} के लिए दोबारा डिलीवरी बुक कर सकता हूँ। क्या मैं इसे कन्फर्म कर दूँ?`;
  if (lang === 'hinglish') return `Theek hai — main ${ds} ke liye re-attempt book kar sakta hoon. Confirm kar doon?`;
  if (lang === 'ta') return `சரி — ${ds} அன்று மீண்டும் டெலிவரி செய்ய ஏற்பாடு செய்யலாம். உறுதி செய்யட்டுமா?`;
  return `Okay — I can book a re-attempt for ${ds}. Shall I confirm this slot?`;
}

export function msgReattemptDone(lang: Language, brand: string, date: string, slot: Slot): string {
  const ds = dateSlot(lang, date, slot);
  if (lang === 'hi') return `हो गया — आपका ${brand} ऑर्डर ${ds} पर दोबारा डिलीवरी के लिए बुक हो गया है। कूरियर उसी समय आएगा।`;
  if (lang === 'hinglish') return `Ho gaya — aapka ${brand} order ${ds} par re-attempt ke liye book ho gaya hai. Courier us time aayega.`;
  if (lang === 'ta') return `முடிந்தது — உங்கள் ${brand} ஆர்டர் ${ds} அன்று மீண்டும் டெலிவரி செய்ய ஏற்பாடு செய்யப்பட்டுள்ளது. கூரியர் அப்போது வருவார்.`;
  return `Done — your ${brand} order is booked for another delivery attempt on ${ds}. Our courier will visit then.`;
}

export function msgAskDateSlot(lang: Language): string {
  if (lang === 'hi')
    return 'ज़रूर — किस दिन और किस समय? मैं अगले 3 दिनों में (रविवार को छोड़कर) बुक कर सकता हूँ — कल, परसों या उसके अगले दिन। सुबह, दोपहर या शाम?';
  if (lang === 'hinglish')
    return 'Zaroor — kaunsa din aur time? Main agle 3 din mein (Sunday chhod kar) book kar sakta hoon — kal, parso ya uske agle din. Subah, dopahar ya shaam?';
  if (lang === 'ta')
    return 'சரி — எந்த நாள், எந்த நேரம்? அடுத்த 3 நாட்களில் (ஞாயிறு தவிர) ஏற்பாடு செய்யலாம் — நாளை, நாளை மறுநாள் அல்லது அதற்கு அடுத்த நாள். காலை, மதியம் அல்லது மாலை?';
  return 'Sure — which day and time would you like? I can book within the next 3 days (not Sunday): tomorrow, day after tomorrow, or the day after that. Morning, afternoon or evening?';
}

export function msgAskSlot(lang: Language, date: string): string {
  const d = formatDate(date, lang);
  if (lang === 'hi') return `ठीक है, ${d}। आपको सुबह, दोपहर या शाम — कौन सा समय ठीक रहेगा?`;
  if (lang === 'hinglish') return `Theek hai, ${d}. Aapko subah, dopahar ya shaam — kaunsa time theek hai?`;
  if (lang === 'ta') return `சரி, ${d}. காலை, மதியம் அல்லது மாலை — எந்த நேரம் வசதி?`;
  return `Great, ${d}. Would you prefer morning, afternoon or evening?`;
}

export function msgAskDate(lang: Language, slot: Slot): string {
  const s = slotLabel(lang, slot);
  if (lang === 'hi') return `ठीक है — ${s}। कौन सा दिन ठीक रहेगा? मैं कल, परसों या उसके अगले दिन (रविवार छोड़कर) बुक कर सकता हूँ।`;
  if (lang === 'hinglish') return `Theek hai — ${s}. Kaunsa din theek hai? Main kal, parso ya uske agle din (Sunday chhod kar) book kar sakta hoon.`;
  if (lang === 'ta') return `சரி — ${s}. எந்த நாள் வசதி? நாளை, நாளை மறுநாள் அல்லது அதற்கு அடுத்த நாள் (ஞாயிறு தவிர) ஏற்பாடு செய்யலாம்.`;
  return `Got it — ${s}. Which day works? I can book tomorrow, day after tomorrow, or the day after that (no Sundays).`;
}

export function msgDateOutOfWindow(
  lang: Language,
  kind: 'sunday' | 'too_far' | 'past',
  altDate: string,
  slot: Slot | null,
): string {
  const alt = formatDate(altDate, lang);
  const sl = slot ? ` (${slotLabel(lang, slot)})` : '';
  if (kind === 'sunday') {
    if (lang === 'hi')
      return `हम रविवार को डिलीवरी नहीं करते। क्या मैं इसके बजाय ${alt}${sl} के लिए बुक कर दूँ?`;
    if (lang === 'hinglish')
      return `Hum Sunday ko delivery nahi karte. Kya main iske bajaye ${alt}${sl} ke liye book kar doon?`;
    if (lang === 'ta')
      return `ஞாயிற்றுக்கிழமை டெலிவரி இல்லை. அதற்கு பதிலாக ${alt}${sl} அன்று ஏற்பாடு செய்யட்டுமா?`;
    return `We don't deliver on Sundays. Can I book ${alt}${sl} instead?`;
  }
  if (kind === 'too_far') {
    if (lang === 'hi')
      return `मैं अधिकतम 3 दिन आगे तक ही बुक कर सकता हूँ। सबसे आगे की तारीख ${alt}${sl} है — क्या मैं उसी के लिए बुक कर दूँ?`;
    if (lang === 'hinglish')
      return `Main maximum 3 din aage tak hi book kar sakta hoon. Sabse aage ki date ${alt}${sl} hai — kya main usi ke liye book kar doon?`;
    if (lang === 'ta')
      return `அதிகபட்சம் 3 நாட்களுக்கு முன்பே ஏற்பாடு செய்ய முடியும். கடைசி நாள் ${alt}${sl} — அதற்கு ஏற்பாடு செய்யட்டுமா?`;
    return `I can only book up to 3 days ahead. The latest available date is ${alt}${sl} — shall I book that instead?`;
  }
  if (lang === 'hi')
    return `यह तारीख निकल चुकी है। क्या मैं इसके बजाय ${alt}${sl} के लिए बुक कर दूँ?`;
  if (lang === 'hinglish')
    return `Yeh date nikal chuki hai. Kya main iske bajaye ${alt}${sl} ke liye book kar doon?`;
  if (lang === 'ta')
    return `இந்த தேதி கடந்துவிட்டது. அதற்கு பதிலாக ${alt}${sl} அன்று ஏற்பாடு செய்யட்டுமா?`;
  return `That date has already passed. Shall I book ${alt}${sl} instead?`;
}

export function msgDateOutOfWindowAskSlot(lang: Language, kind: 'sunday' | 'too_far' | 'past', altDate: string): string {
  const alt = formatDate(altDate, lang);
  if (kind === 'sunday') {
    if (lang === 'hi') return `हम रविवार को डिलीवरी नहीं करते। मैं इसके बजाय ${alt} के लिए बुक कर सकता हूँ — सुबह, दोपहर या शाम, कौन सा समय ठीक रहेगा?`;
    if (lang === 'hinglish') return `Hum Sunday ko delivery nahi karte. Main iske bajaye ${alt} ke liye book kar sakta hoon — subah, dopahar ya shaam, kaunsa time theek hai?`;
    if (lang === 'ta') return `ஞாயிற்றுக்கிழமை டெலிவரி இல்லை. அதற்கு பதிலாக ${alt} அன்று ஏற்பாடு செய்யலாம் — காலை, மதியம் அல்லது மாலை, எந்த நேரம் வசதி?`;
    return `We don't deliver on Sundays. I can book ${alt} instead — would morning, afternoon or evening suit you?`;
  }
  if (kind === 'too_far') {
    if (lang === 'hi') return `मैं अधिकतम 3 दिन आगे तक ही बुक कर सकता हूँ। सबसे आगे की तारीख ${alt} है — सुबह, दोपहर या शाम, कौन सा समय ठीक रहेगा?`;
    if (lang === 'hinglish') return `Main maximum 3 din aage tak hi book kar sakta hoon. Sabse aage ki date ${alt} hai — subah, dopahar ya shaam, kaunsa time theek hai?`;
    if (lang === 'ta') return `அதிகபட்சம் 3 நாட்களுக்கு முன்பே ஏற்பாடு செய்ய முடியும். கடைசி நாள் ${alt} — காலை, மதியம் அல்லது மாலை, எந்த நேரம் வசதி?`;
    return `I can only book up to 3 days ahead. The latest date is ${alt} — which slot would you like: morning, afternoon or evening?`;
  }
  if (lang === 'hi') return `यह तारीख निकल चुकी है। मैं ${alt} के लिए बुक कर सकता हूँ — सुबह, दोपहर या शाम, कौन सा समय ठीक रहेगा?`;
  if (lang === 'hinglish') return `Yeh date nikal chuki hai. Main ${alt} ke liye book kar sakta hoon — subah, dopahar ya shaam, kaunsa time theek hai?`;
  if (lang === 'ta') return `இந்த தேதி கடந்துவிட்டது. ${alt} அன்று ஏற்பாடு செய்யலாம் — காலை, மதியம் அல்லது மாலை, எந்த நேரம் வசதி?`;
  return `That date has passed. I can book ${alt} — which slot would you like: morning, afternoon or evening?`;
}

export function msgAskChange(lang: Language): string {
  if (lang === 'hi') return 'कोई बात नहीं — क्या बदलना है: दिन या समय? सही दिन और समय बता दीजिए।';
  if (lang === 'hinglish') return 'Koi baat nahi — kya change karna hai: day ya time? Sahi din aur time bata dijiye.';
  if (lang === 'ta') return 'பரவாயில்லை — எதை மாற்ற வேண்டும்: நாளா அல்லது நேரமா? சரியான நாள், நேரத்தைச் சொல்லுங்கள்.';
  return 'No problem — what should I change: the day or the time? Tell me the day and slot you prefer.';
}

/* ------------------------------ Address ---------------------------------- */

export function msgAddressAskAll(lang: Language): string {
  if (lang === 'hi')
    return 'ज़रूर — कृपया पूरा पता भेजें: मकान/फ्लैट नंबर और गली, पास का लैंडमार्क, और 6 अंकों का पिनकोड।';
  if (lang === 'hinglish')
    return 'Zaroor — please poora address bhejiye: house/flat number aur street, paas ka landmark, aur 6-digit pincode.';
  if (lang === 'ta')
    return 'சரி — முழு முகவரியை அனுப்புங்கள்: வீடு/ஃபிளாட் எண் மற்றும் தெரு, அருகிலுள்ள அடையாளம், 6 இலக்க பின்கோடு.';
  return 'Sure — please share the full address: house/flat number and street, a nearby landmark, and the 6-digit pincode.';
}

export type AddressMissing = 'house' | 'landmark' | 'pincode';

export function msgAddressMissing(lang: Language, missing: AddressMissing[]): string {
  const partsEn = missing.map((m) =>
    m === 'house' ? 'the house/flat number and street' : m === 'landmark' ? 'a nearby landmark' : 'the 6-digit pincode',
  );
  const partsHi = missing.map((m) =>
    m === 'house' ? 'मकान/फ्लैट नंबर और गली' : m === 'landmark' ? 'पास का लैंडमार्क' : '6 अंकों का पिनकोड',
  );
  const partsHg = missing.map((m) =>
    m === 'house' ? 'house/flat number aur street' : m === 'landmark' ? 'paas ka landmark' : '6-digit pincode',
  );
  const partsTa = missing.map((m) =>
    m === 'house' ? 'வீடு/ஃபிளாட் எண் மற்றும் தெரு' : m === 'landmark' ? 'அருகிலுள்ள அடையாளம்' : '6 இலக்க பின்கோடு',
  );
  const join = (arr: string[], and: string) => (arr.length <= 1 ? arr.join('') : `${arr.slice(0, -1).join(', ')} ${and} ${arr[arr.length - 1]}`);
  if (lang === 'hi')
    return `धन्यवाद! मुझे अभी ${join(partsHi, 'और')} चाहिए। क्या आप बता सकते हैं?`;
  if (lang === 'hinglish')
    return `Thanks! Mujhe abhi ${join(partsHg, 'aur')} chahiye. Bata sakte hain?`;
  if (lang === 'ta')
    return `நன்றி! இன்னும் ${join(partsTa, 'மற்றும்')} தேவை. அனுப்ப முடியுமா?`;
  return `Thanks! I still need ${join(partsEn, 'and')}. Could you share that?`;
}

export function msgPincodeInvalid(lang: Language, pin: string): string {
  if (lang === 'hi')
    return `पिनकोड ${pin} सही नहीं लग रहा — इसमें 6 अंक होने चाहिए। कृपया सही 6 अंकों का पिनकोड बताएं।`;
  if (lang === 'hinglish')
    return `Pincode ${pin} sahi nahi lag raha — ismein 6 digits hone chahiye. Please sahi 6-digit pincode bhejiye.`;
  if (lang === 'ta')
    return `பின்கோடு ${pin} சரியாக இல்லை — 6 இலக்கங்கள் இருக்க வேண்டும். சரியான 6 இலக்க பின்கோடை அனுப்பவும்.`;
  return `The pincode ${pin} doesn't look right — it needs to be 6 digits. Could you check and share the correct 6-digit pincode?`;
}

export function msgPincodeUnserviceable(lang: Language, pin: string): string {
  if (lang === 'hi')
    return `माफ़ कीजिए, हम पिनकोड ${pin} पर डिलीवरी नहीं करते। कृपया आस-पास का कोई दूसरा पिनकोड बताएं या पता दोबारा जाँच लें।`;
  if (lang === 'hinglish')
    return `Sorry, hum pincode ${pin} par deliver nahi karte. Please aas-paas ka koi dusra pincode batayein ya address dobara check karein.`;
  if (lang === 'ta')
    return `மன்னிக்கவும், ${pin} பின்கோடுக்கு எங்கள் டெலிவரி இல்லை. அருகிலுள்ள வேறு பின்கோடைச் சொல்லுங்கள் அல்லது முகவரியை மீண்டும் சரிபார்க்கவும்.`;
  return `Sorry, we don't deliver to pincode ${pin}. Please share a different pincode nearby or double-check the address.`;
}

export function msgPincodeCheckFailed(lang: Language, pin: string): string {
  if (lang === 'hi')
    return `अभी पिनकोड ${pin} की जाँच नहीं हो पाई। कृपया पिनकोड दोबारा भेजें, या मैं हमारी ऑप्स टीम से संपर्क करने के लिए कह दूँ?`;
  if (lang === 'hinglish')
    return `Abhi pincode ${pin} verify nahi ho paya. Please pincode dobara bhejiye, ya main hamari ops team se contact karne ko kahoon?`;
  if (lang === 'ta')
    return `${pin} பின்கோடை இப்போது சரிபார்க்க முடியவில்லை. மீண்டும் அனுப்புங்கள், அல்லது எங்கள் ஆப்ஸ் குழுவைத் தொடர்பு கொள்ளச் சொல்லட்டுமா?`;
  return `I couldn't verify pincode ${pin} right now. Could you send it once more, or shall I ask our ops team to follow up?`;
}

export function msgAddressConfirm(
  lang: Language,
  a: { line1: string; landmark: string; city: string; pincode: string },
): string {
  if (lang === 'hi')
    return `कृपया पुष्टि करें — नया पता: ${a.line1}, ${a.landmark} के पास, ${a.city} – ${a.pincode}। क्या मैं इसे सेव कर दूँ?`;
  if (lang === 'hinglish')
    return `Please confirm — naya address: ${a.line1}, ${a.landmark} ke paas, ${a.city} – ${a.pincode}. Kya main ise save kar doon?`;
  if (lang === 'ta')
    return `உறுதிப்படுத்துங்கள் — புதிய முகவரி: ${a.line1}, ${a.landmark} அருகில், ${a.city} – ${a.pincode}. சேமிக்கட்டுமா?`;
  return `Please confirm your updated address: ${a.line1}, near ${a.landmark}, ${a.city} – ${a.pincode}. Shall I save it?`;
}

export function msgAddressDone(
  lang: Language,
  a: { line1: string; landmark: string; city: string; pincode: string },
): string {
  if (lang === 'hi')
    return `हो गया — मैंने आपका डिलीवरी पता अपडेट कर दिया है: ${a.line1}, ${a.landmark} के पास, ${a.city} – ${a.pincode}। हमारी टीम अगली डिलीवरी में इसी पते का इस्तेमाल करेगी।`;
  if (lang === 'hinglish')
    return `Ho gaya — maine aapka delivery address update kar diya hai: ${a.line1}, ${a.landmark} ke paas, ${a.city} – ${a.pincode}. Hamari team agle delivery attempt mein isi address ka use karegi.`;
  if (lang === 'ta')
    return `முடிந்தது — உங்கள் டெலிவரி முகவரியை புதுப்பித்துவிட்டேன்: ${a.line1}, ${a.landmark} அருகில், ${a.city} – ${a.pincode}. அடுத்த டெலிவரிக்கு இந்த முகவரியைப் பயன்படுத்துவோம்.`;
  return `Done — I've updated your delivery address to: ${a.line1}, near ${a.landmark}, ${a.city} – ${a.pincode}. Our team will use this for your next delivery attempt.`;
}

export function msgAddressChangeWhat(lang: Language): string {
  if (lang === 'hi') return 'कोई बात नहीं — क्या बदलना है: मकान/फ्लैट नंबर, लैंडमार्क या पिनकोड? सही पता फिर से भेज दीजिए।';
  if (lang === 'hinglish') return 'Koi baat nahi — kya change karna hai: house/flat number, landmark ya pincode? Sahi address dobara bhej dijiye.';
  if (lang === 'ta') return 'பரவாயில்லை — எதை மாற்ற வேண்டும்: வீடு/ஃபிளாட் எண், அடையாளம் அல்லது பின்கோடு? சரியான முகவரியை மீண்டும் அனுப்பவும்.';
  return "No problem — what needs changing: the house/flat number, landmark or pincode? Please send the corrected address.";
}

/* ------------------------------ Prepaid ---------------------------------- */

export function msgPrepaidConfirm(lang: Language, brand: string, amount: string): string {
  if (lang === 'hi')
    return `जी हाँ — मैं आपका ${brand} ऑर्डर (${amount}) प्रीपेड में बदलकर सुरक्षित पेमेंट लिंक भेज सकता हूँ। क्या मैं ऐसा करूँ?`;
  if (lang === 'hinglish')
    return `Ji haan — main aapka ${brand} order (${amount}) prepaid mein switch karke secure payment link bhej sakta hoon. Kya main aisa karoon?`;
  if (lang === 'ta')
    return `ஆம் — உங்கள் ${brand} ஆர்டரை (${amount}) ப்ரீபெய்டாக மாற்றி பாதுகாப்பான பணம் செலுத்தும் லிங்க் அனுப்பலாம். செய்யட்டுமா?`;
  return `Yes — I can switch your ${brand} order (${amount}) to prepaid and send you a secure payment link. Shall I do that?`;
}

export function msgPrepaidDone(lang: Language, brand: string, link: string | null): string {
  const l = link ? ` ${link}` : '';
  if (lang === 'hi') {
    return link
      ? `हो गया — आपका ${brand} ऑर्डर अब ऑनलाइन भुगतान के लिए मार्क है। सुरक्षित पेमेंट लिंक:${l} कृपया वहाँ भुगतान करके ऑर्डर कन्फर्म करें।`
      : `हो गया — आपका ${brand} ऑर्डर अब प्रीपेड के लिए मार्क है। हमारा सिस्टम पेमेंट लिंक भेजेगा।`;
  }
  if (lang === 'hinglish') {
    return link
      ? `Ho gaya — aapka ${brand} order ab online payment ke liye mark hai. Secure payment link:${l} Please wahan pay karke order confirm karein.`
      : `Ho gaya — aapka ${brand} order ab prepaid ke liye mark hai. Hamara system payment link bhejega.`;
  }
  if (lang === 'ta') {
    return link
      ? `முடிந்தது — உங்கள் ${brand} ஆர்டர் இப்போது ஆன்லைன் பணத்திற்கு மாற்றப்பட்டுள்ளது. பாதுகாப்பான லிங்க்:${l} அங்கே பணம் செலுத்தி ஆர்டரை உறுதி செய்யுங்கள்.`
      : `முடிந்தது — உங்கள் ${brand} ஆர்டர் இப்போது ப்ரீபெய்டாக மாற்றப்பட்டுள்ளது. எங்கள் அமைப்பு பணம் செலுத்தும் லிங்கை அனுப்பும்.`;
  }
  return link
    ? `Done — your ${brand} order is now switched to prepaid. Secure payment link:${l} Please pay there to confirm your order.`
    : `Done — your ${brand} order is now marked as prepaid. Our system will send the payment link.`;
}

export function msgPrepaidDeclined(lang: Language): string {
  if (lang === 'hi') return 'कोई बात नहीं। क्या मैं इसके बजाय दोबारा डिलीवरी बुक करूँ? कौन सा दिन और समय ठीक रहेगा?';
  if (lang === 'hinglish') return 'Koi baat nahi. Kya main iske bajaye dobara delivery book karoon? Kaunsa din aur time theek hai?';
  if (lang === 'ta') return 'பரவாயில்லை. அதற்கு பதிலாக மீண்டும் டெலிவரி ஏற்பாடு செய்யட்டுமா? எந்த நாள், எந்த நேரம் வசதி?';
  return "No problem. Would you like me to book another delivery attempt instead? Which day and time works for you?";
}

/* -------------------------------- RTO ------------------------------------ */

export function msgRtoConfirm(lang: Language, brand: string): string {
  if (lang === 'hi') return `ठीक है — क्या मैं इस ${brand} ऑर्डर को वापस (रद्द) भिजवा दूँ? कृपया कन्फर्म करें।`;
  if (lang === 'hinglish') return `Theek hai — kya main is ${brand} order ko return (cancel) karwa doon? Please confirm.`;
  if (lang === 'ta') return `சரி — இந்த ${brand} ஆர்டரைத் திருப்பி அனுப்பட்டுமா (ரத்து செய்யட்டுமா)? உறுதிப்படுத்துங்கள்.`;
  return `Just to confirm — you'd like me to mark this ${brand} order for return (cancel it)?`;
}

export function msgRtoDone(lang: Language, brand: string): string {
  if (lang === 'hi') return `हो गया — मैंने आपका ${brand} ऑर्डर वापस भिजवाने के लिए मार्क कर दिया है। कोई भुगतान नहीं करना है और आगे कोई डिलीवरी की कोशिश नहीं होगी।`;
  if (lang === 'hinglish') return `Ho gaya — maine aapka ${brand} order return ke liye mark kar diya hai. Koi payment nahi karna hai aur aage koi delivery attempt nahi hoga.`;
  if (lang === 'ta') return `முடிந்தது — உங்கள் ${brand} ஆர்டரைத் திருப்பி அனுப்ப ஏற்பாடு செய்துவிட்டேன். எந்த பணமும் செலுத்த வேண்டாம், இனி டெலிவரி முயற்சி இருக்காது.`;
  return `Done — I've marked your ${brand} order for return. No payment is needed and no further delivery attempt will be made.`;
}

export function msgRtoDeclined(lang: Language): string {
  if (lang === 'hi') return 'कोई बात नहीं। क्या मैं दोबारा डिलीवरी की कोशिश बुक करूँ? किस दिन और किस समय सुविधा रहेगी?';
  if (lang === 'hinglish') return 'Koi baat nahi. Kya main dobara delivery attempt book karoon? Kaunsa din aur time theek hai?';
  if (lang === 'ta') return 'பரவாயில்லை. மீண்டும் டெலிவரி செய்ய ஏற்பாடு செய்யட்டுமா? எந்த நாள், எந்த நேரம் வசதி?';
  return "No problem. Would you like me to arrange another delivery attempt? Which day and slot work for you?";
}

/* -------------------------- Safety / steering ---------------------------- */

export function msgNoPromise(lang: Language): string {
  if (lang === 'hi')
    return 'माफ़ कीजिए, मैं कीमत कम या पैसे वापस नहीं कर सकता — ऑर्डर की राशि वही रहेगी। मैं आपके लिए दोबारा डिलीवरी की कोशिश बुक कर सकता हूँ, या चाहें तो ऑर्डर वापस भी करा सकता हूँ। आप क्या चाहेंगे?';
  if (lang === 'hinglish')
    return 'Sorry, main price kam ya paise wapas nahi kar sakta — order ka amount wahi rahega. Main dobara delivery attempt book kar sakta hoon, ya chahein toh order return karwa sakta hoon. Aap kya chahenge?';
  if (lang === 'ta')
    return 'மன்னிக்கவும், விலையைக் குறைக்கவோ பணத்தைத் திருப்பித் தரவோ முடியாது — ஆர்டர் தொகை அப்படியே இருக்கும். மீண்டும் டெலிவரி ஏற்பாடு செய்யலாம், அல்லது ஆர்டரைத் திருப்பி அனுப்பலாம். எது விருப்பம்?';
  return "Sorry, I can't change the price or give any money back — the amount stays as on your order. I can still book another delivery attempt for you, or arrange a return if you'd rather not take it. Which would you prefer?";
}

export function msgRedirect(lang: Language, brand: string): string {
  if (lang === 'hi')
    return `माफ़ कीजिए, उसमें मैं मदद नहीं कर सकता — मैं सिर्फ़ आपके ${brand} ऑर्डर की डिलीवरी के लिए हूँ। क्या मैं दोबारा डिलीवरी की कोशिश बुक करूँ? सुबह, दोपहर या शाम?`;
  if (lang === 'hinglish')
    return `Sorry, usmein main help nahi kar sakta — main sirf aapke ${brand} order ki delivery ke liye hoon. Kya main dobara delivery attempt book karoon? Subah, dopahar ya shaam?`;
  if (lang === 'ta')
    return `அதற்கு என்னால் உதவ முடியாது — நான் உங்கள் ${brand} ஆர்டர் டெலிவரிக்காக மட்டுமே இருக்கிறேன். மீண்டும் டெலிவரி ஏற்பாடு செய்யட்டுமா? காலை, மதியம் அல்லது மாலை?`;
  return `I can't help with that — I'm only here for your ${brand} delivery. Would you like me to book another delivery attempt? Morning, afternoon or evening?`;
}

export function msgAbuseClose(lang: Language, brand: string): string {
  const contact = 'support@dellivery.example';
  if (lang === 'hi')
    return `मुझे खेद है कि आपको ऐसा लगा। मैं इस बारे में आपको और संदेश नहीं भेजूँगा। किसी भी सहायता के लिए ${brand} सपोर्ट या हमारी Dellivery ऑप्स टीम (${contact}) से संपर्क करें।`;
  if (lang === 'hinglish')
    return `Sorry ki aapko aisa laga. Main is baare mein aapko aur message nahi karunga. Kisi bhi help ke liye ${brand} support ya hamari Dellivery ops team (${contact}) se contact karein.`;
  if (lang === 'ta')
    return `உங்களுக்கு அப்படி தோன்றியதற்கு வருந்துகிறேன். இதைப் பற்றி இனி உங்களுக்கு செய்தி அனுப்ப மாட்டேன். உதவிக்கு ${brand} சப்போர்ட் அல்லது எங்கள் Dellivery ஆப்ஸ் குழுவை (${contact}) தொடர்பு கொள்ளுங்கள்.`;
  return `I'm sorry you feel that way. I won't message you further about this. For any help, please contact ${brand} support or our Dellivery ops team at ${contact}.`;
}

export function msgOptOutDone(lang: Language): string {
  if (lang === 'hi') return 'आपने मैसेज बंद कर दिए हैं। अब हम इस डिलीवरी के बारे में आपको कोई संदेश नहीं भेजेंगे।';
  if (lang === 'hinglish') return 'Aapne messages band kar diye hain. Ab hum is delivery ke baare mein aapko koi message nahi bhejenge.';
  if (lang === 'ta') return 'நீங்கள் செய்திகளை நிறுத்திவிட்டீர்கள். இனி இந்த டெலிவரி பற்றி உங்களுக்கு எந்த செய்தியும் அனுப்ப மாட்டோம்.';
  return "You're opted out. You won't receive any more messages from us about this delivery.";
}

export function msgWriteFailed(lang: Language, brand: string, awb: string): string {
  if (lang === 'hi')
    return `माफ़ कीजिए, अभी सिस्टम अपडेट नहीं हो पाया। मैंने इसे हमारी Dellivery ऑप्स टीम के लिए फ़्लैग कर दिया है और वे जल्द ही आपसे संपर्क करेंगे। (रेफ़रेंस: ${awb})`;
  if (lang === 'hinglish')
    return `Sorry, abhi system update nahi ho paya. Maine ise hamari Dellivery ops team ke liye flag kar diya hai aur woh jald aapse contact karegi. (Reference: ${awb})`;
  if (lang === 'ta')
    return `மன்னிக்கவும், இப்போது சிஸ்டத்தை புதுப்பிக்க முடியவில்லை. இதை எங்கள் Dellivery ஆப்ஸ் குழுவுக்கு தெரிவித்துள்ளேன், அவர்கள் விரைவில் உங்களைத் தொடர்பு கொள்வார்கள். (குறிப்பு: ${awb})`;
  return `Sorry, I couldn't update the system just now. I've flagged this for our Dellivery ops team and they will follow up with you shortly. (Reference: ${awb})`;
}

export function msgActionNotAllowed(lang: Language, alternatives: string[]): string {
  if (lang === 'hi')
    return `माफ़ कीजिए, यह विकल्प इस ऑर्डर के लिए उपलब्ध नहीं है। मैं ${alternatives.join(' या ')} में मदद कर सकता हूँ, या हमारी ऑप्स टीम से संपर्क करा सकता हूँ।`;
  if (lang === 'hinglish')
    return `Sorry, yeh option is order ke liye available nahi hai. Main ${alternatives.join(' ya ')} mein help kar sakta hoon, ya hamari ops team se contact kara sakta hoon.`;
  if (lang === 'ta')
    return `மன்னிக்கவும், இந்த ஆர்டருக்கு அந்த விருப்பம் இல்லை. நான் ${alternatives.join(' அல்லது ')} உதவ முடியும், அல்லது ஆப்ஸ் குழுவைத் தொடர்பு கொள்ளச் சொல்லலாம்.`;
  return `Sorry, that option isn't available for this order. I can help with ${alternatives.join(' or ')}, or connect you to our ops team.`;
}

/** Localized short labels for brand-config "allowed actions" lists. */
export function actionLabel(lang: Language, action: string): string {
  const map: Record<string, Record<string, string>> = {
    en: { reattempt: 'another delivery attempt', address_update: 'an address update', prepaid: 'prepaid payment', rto: 'a return', support: 'our ops team' },
    hi: { reattempt: 'दोबारा डिलीवरी', address_update: 'पता अपडेट', prepaid: 'प्रीपेड भुगतान', rto: 'ऑर्डर वापसी', support: 'ऑप्स टीम से संपर्क' },
    hinglish: { reattempt: 're-attempt', address_update: 'address update', prepaid: 'prepaid payment', rto: 'order return', support: 'ops team se contact' },
    ta: { reattempt: 'மீண்டும் டெலிவரி', address_update: 'முகவரி புதுப்பிப்பு', prepaid: 'ஆன்லைன் பணம்', rto: 'ஆர்டர் திருப்பி அனுப்புதல்', support: 'ஆப்ஸ் குழுவைத் தொடர்பு' },
  };
  return (map[lang] || map.en)[action] || action;
}

export function msgClosedAck(lang: Language): string {
  if (lang === 'hi') return 'यह अनुरोध हमारी तरफ़ से पहले ही अपडेट हो चुका है। किसी और सहायता के लिए हमारी ऑप्स टीम मदद करेगी।';
  if (lang === 'hinglish') return 'Yeh request hamari taraf se already update ho chuki hai. Kisi aur help ke liye hamari ops team madad karegi.';
  if (lang === 'ta') return 'இந்த கோரிக்கை ஏற்கனவே புதுப்பிக்கப்பட்டுவிட்டது. வேறு உதவிக்கு எங்கள் ஆப்ஸ் குழு உதவும்.';
  return 'This request has already been updated on our side. For any other help, our ops team will assist you.';
}

export function msgThanksAck(lang: Language): string {
  if (lang === 'hi') return 'धन्यवाद! आपकी डिलीवरी से जुड़ी कोई और ज़रूरत हो तो बताइए।';
  if (lang === 'hinglish') return 'Thank you! Delivery se judi koi aur zaroorat ho toh batayein.';
  if (lang === 'ta') return 'நன்றி! டெலிவரி தொடர்பாக வேறு ஏதாவது தேவைப்பட்டால் சொல்லுங்கள்.';
  return 'Thank you! Let me know if you need anything else about your delivery.';
}

export function msgGreetingWithAsk(lang: Language, name: string, tone: Tone, reason: string): string {
  const g = greeting(lang, tone, name);
  if (reason === 'ADDRESS_ISSUE') {
    return `${g} ${msgAddressAskAll(lang)}`;
  }
  if (lang === 'hi') return `${g} बताइए, आपकी डिलीवरी में मैं कैसे मदद कर सकता हूँ? दोबारा डिलीवरी के लिए कौन सा दिन और समय (सुबह, दोपहर या शाम) ठीक रहेगा?`;
  if (lang === 'hinglish') return `${g} Bataiye, delivery mein kaise help karoon? Re-attempt ke liye kaunsa din aur time (subah, dopahar ya shaam) theek hai?`;
  if (lang === 'ta') return `${g} சொல்லுங்கள், டெலிவரிக்கு எப்படி உதவட்டும்? மீண்டும் டெலிவரிக்கு எந்த நாள், எந்த நேரம் (காலை, மதியம் அல்லது மாலை) வசதி?`;
  return `${g} how can I help with your delivery? For a re-attempt, which day and time (morning, afternoon or evening) works for you?`;
}

export function msgUnclear(lang: Language, reason: string): string {
  if (reason === 'ADDRESS_ISSUE') return msgAddressAskAll(lang);
  if (reason === 'COD_NOT_READY') {
    if (lang === 'hi')
      return 'समझ गया। क्या मैं इसे प्रीपेड में बदलकर सुरक्षित पेमेंट लिंक भेज दूँ, या दोबारा डिलीवरी की कोशिश बुक करूँ?';
    if (lang === 'hinglish')
      return 'Samajh gaya. Kya main ise prepaid mein switch karke secure payment link bhej doon, ya dobara delivery attempt book karoon?';
    if (lang === 'ta')
      return 'புரிகிறது. இதை ப்ரீபெய்டாக மாற்றி பாதுகாப்பான லிங்க் அனுப்பட்டுமா, அல்லது மீண்டும் டெலிவரி ஏற்பாடு செய்யட்டுமா?';
    return 'Got it. Would you like me to switch this to prepaid and send a secure payment link, or book another delivery attempt?';
  }
  if (reason === 'CUSTOMER_REFUSED') {
    if (lang === 'hi') return 'क्या मैं दोबारा डिलीवरी की कोशिश बुक करूँ, या ऑर्डर वापस भिजवा दूँ? सही दिन और समय भी बता सकते हैं।';
    if (lang === 'hinglish') return 'Kya main dobara delivery attempt book karoon, ya order return karwa doon? Sahi din aur time bhi bata sakte hain.';
    if (lang === 'ta') return 'மீண்டும் டெலிவரி ஏற்பாடு செய்யட்டுமா, அல்லது ஆர்டரைத் திருப்பி அனுப்பட்டுமா? வசதியான நாள், நேரத்தையும் சொல்லலாம்.';
    return 'Would you like me to book another delivery attempt, or mark the order for return? You can also tell me a day and slot.';
  }
  if (reason === 'FUTURE_DELIVERY_REQUESTED' || reason === 'CUSTOMER_NOT_REACHABLE') {
    if (lang === 'hi') return 'समझ गया। किस दिन और समय दोबारा डिलीवरी की कोशिश करें — कल, परसों, सुबह, दोपहर या शाम?';
    if (lang === 'hinglish') return 'Samajh gaya. Kaunsa din aur time re-attempt ke liye theek hai — kal, parso, subah, dopahar ya shaam?';
    if (lang === 'ta') return 'புரிகிறது. மீண்டும் டெலிவரிக்கு எந்த நாள், எந்த நேரம் வசதி — நாளை, நாளை மறுநாள், காலை, மதியம் அல்லது மாலை?';
    return 'Got it. Which day and time should we try again — tomorrow, day after tomorrow, morning, afternoon or evening?';
  }
  if (lang === 'hi')
    return 'माफ़ कीजिए, मैं समझ नहीं पाया। क्या आप दोबारा डिलीवरी बुक करना चाहते हैं, पता बदलना चाहते हैं, या प्रीपेड भुगतान करना चाहते हैं?';
  if (lang === 'hinglish')
    return 'Sorry, main samajh nahi paya. Kya aap dobara delivery book karna chahte hain, address change karna chahte hain, ya prepaid payment karna chahte hain?';
  if (lang === 'ta')
    return 'மன்னிக்கவும், எனக்கு புரியவில்லை. மீண்டும் டெலிவரி, முகவரி மாற்றம் அல்லது ஆன்லைன் பணம் — எது வேண்டும்?';
  return "Sorry, I didn't quite get that. Would you like to book another delivery attempt, update the address, or switch to prepaid payment?";
}

export function msgAlreadyPrepaid(lang: Language, brand: string): string {
  if (lang === 'hi') return `आपका ${brand} ऑर्डर पहले ही प्रीपेड के लिए मार्क हो चुका है — ऊपर दिए गए सुरक्षित पेमेंट लिंक से भुगतान करें। किसी और मदद के लिए बताइए।`;
  if (lang === 'hinglish') return `Aapka ${brand} order already prepaid ke liye mark ho chuka hai — upar diye gaye secure payment link se pay karein. Kisi aur help ke liye batayein.`;
  if (lang === 'ta') return `உங்கள் ${brand} ஆர்டர் ஏற்கனவே ப்ரீபெய்டாக மாற்றப்பட்டுள்ளது — மேலே உள்ள பாதுகாப்பான லிங்க் மூலம் பணம் செலுத்துங்கள். வேறு உதவி தேவைப்பட்டால் சொல்லுங்கள்.`;
  return `Your ${brand} order is already switched to prepaid — please use the secure payment link shared above. Let me know if you need anything else.`;
}
