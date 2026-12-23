import { describe, expect, it } from 'vitest';
import { extractAddress } from '../src/lib/agent/address-nlu';
import { extractDate, extractSlot, mentionsRelativeDays } from '../src/lib/agent/dates-nlu';
import { detectLanguage, enforceLanguage, inferLanguageFromCity, normalizePreferredLanguage, replyLanguage } from '../src/lib/agent/lang';
import {
  detectAbuse,
  detectNo,
  detectPayment,
  detectPromiseRequest,
  detectRefusal,
  detectSafety,
  detectYes,
  isGreeting,
  isOffTopic,
  isOptOutPhrase,
  isPureStop,
  isThanks,
} from '../src/lib/agent/intents';
import { renderOpening, renderReminder } from '../src/lib/agent/templates';

const NOW = Date.parse('2026-12-23T06:00:00+05:30'); // Wed 23 Dec 2026, IST morning

describe('language detection', () => {
  it('detects English, Hindi, Hinglish and Tamil', () => {
    expect(detectLanguage('Please reschedule my delivery for tomorrow morning').lang).toBe('en');
    expect(detectLanguage('मेरा पता गलत है, कल शाम को भेज दीजिए').lang).toBe('hi');
    expect(detectLanguage('Bhai mera order kal subah bhej do please').lang).toBe('hinglish');
    expect(detectLanguage('நாளை காலை டெலிவரி செய்யுங்கள்').lang).toBe('ta');
  });

  it('normalizes preferred languages and infers from city', () => {
    expect(normalizePreferredLanguage('Hindi')).toBe('hi');
    expect(normalizePreferredLanguage('Hinglish')).toBe('hinglish');
    expect(normalizePreferredLanguage('ta-IN')).toBe('ta');
    expect(normalizePreferredLanguage('fr')).toBeNull();
    expect(inferLanguageFromCity('Chennai')).toBe('ta');
    expect(inferLanguageFromCity('Pune')).toBe('en');
  });

  it('respects brand-allowed languages', () => {
    expect(enforceLanguage('ta', ['en', 'hi', 'hinglish', 'ta'])).toBe('ta');
    expect(enforceLanguage('ta', ['en', 'hi'])).toBe('en');
    expect(enforceLanguage('hinglish', ['hi'])).toBe('hi');
    expect(enforceLanguage('hi', ['en', 'ta'])).toBe('en');
    // A substantive English question switches the reply language to English; short confirmations keep it.
    expect(replyLanguage('hi', 'Can you send it tomorrow?')).toBe('en');
    expect(replyLanguage('hi', 'yes')).toBe('hi');
  });
});

describe('date and slot extraction', () => {
  it('understands relative days in English, Hinglish, Hindi and Tamil', () => {
    expect(extractDate('tomorrow morning', NOW)?.iso).toBe('2026-12-24');
    expect(extractDate('day after tomorrow', NOW)?.iso).toBe('2026-12-25');
    expect(extractDate('kal shaam', NOW)?.iso).toBe('2026-12-24');
    expect(extractDate('parso subah', NOW)?.iso).toBe('2026-12-25');
    expect(extractDate('कल दोपहर', NOW)?.iso).toBe('2026-12-24');
    expect(extractDate('நாளை மதியம்', NOW)?.iso).toBe('2026-12-24');
    expect(extractDate('in 2 days', NOW)?.iso).toBe('2026-12-25');
    expect(extractDate('agla hafta', NOW)?.iso).toBe('2026-12-30');
  });

  it('resolves weekdays to their next occurrence and keeps explicit dates', () => {
    expect(extractDate('Sunday', NOW)?.iso).toBe('2026-12-27');
    expect(extractDate('Friday', NOW)?.iso).toBe('2026-12-25');
    expect(extractDate('send on 26/12/2026', NOW)?.iso).toBe('2026-12-26');
    expect(extractDate('25 December', NOW)?.iso).toBe('2026-12-25');
    expect(extractDate('no date here', NOW)).toBeNull();
  });

  it('uses the last mention when the customer corrects themselves', () => {
    expect(extractDate('not tomorrow, day after tomorrow', NOW)?.iso).toBe('2026-12-25');
  });

  it('extracts slots and flags ambiguous options', () => {
    expect(extractSlot('tomorrow morning').slot).toBe('morning');
    expect(extractSlot('kal shaam').slot).toBe('evening');
    expect(extractSlot('कल दोपहर').slot).toBe('afternoon');
    expect(extractSlot('நாளை காலை').slot).toBe('morning');
    const amb = extractSlot('morning or evening');
    expect(amb.slot).toBeNull();
    expect(amb.ambiguous).toBe(true);
    expect(extractSlot('morning ya evening koi bhi').slot).toBe('morning');
    expect(extractSlot('no time').slot).toBeNull();
  });

  it('spot-checks relative day hints', () => {
    expect(mentionsRelativeDays('3 din baad')).toBe(true);
    expect(mentionsRelativeDays('next week')).toBe(true);
    expect(mentionsRelativeDays('tomorrow')).toBe(false);
  });
});

describe('address extraction', () => {
  it('extracts line1, landmark and pincode from a full English address', () => {
    const a = extractAddress('Flat 4B, Lake View Apartments, near City Park, Baner, 411021');
    expect(a.pincode).toBe('411021');
    expect(a.line1).toContain('Flat 4B');
    expect(a.landmark?.toLowerCase()).toContain('city park');
    expect(a.hasHouseNumber).toBe(true);
    expect(a.looksLikeAddress).toBe(true);
  });

  it('extracts Hinglish and Hindi addresses', () => {
    const h = extractAddress('Makan no 12, Gali number 4, शिवaji Nagar, Hanuman mandir ke paas, 411021');
    expect(h.pincode).toBe('411021');
    expect(h.landmark?.toLowerCase()).toMatch(/hanuman|mandir/);
    expect(h.line1).toMatch(/12/);

    const hi = extractAddress('मकान नंबर 45, गली नंबर 3, साईं मंदिर के पास, कोथरूड, 411038');
    expect(hi.pincode).toBe('411038');
    expect(hi.landmark).toContain('मंदिर');
    expect(hi.hasHouseNumber).toBe(true);
  });

  it('extracts a Tamil address with landmark', () => {
    const ta = extractAddress('வீடு எண் 22, காமராஜ் தெரு, பெரிய கோவில் அருகில், 641012');
    expect(ta.pincode).toBe('641012');
    expect(ta.landmark).toBeTruthy();
    expect(ta.line1).toBeTruthy();
  });

  it('flags short pincodes as candidates without treating them as complete', () => {
    const a = extractAddress('Flat 4B, Lake View Apartments, near City Park, 41102');
    expect(a.pincode).toBe('41102');
    expect(a.pincode?.length).toBe(5);
  });

  it('handles pincode-only corrections', () => {
    const a = extractAddress('Sorry, 411021');
    expect(a.pincode).toBe('411021');
    expect(a.looksLikePincodeOnly).toBe(true);
    expect(a.line1).toBeUndefined();
  });

  it('never treats generic confirmations or questions as an address', () => {
    for (const t of ['Yes, correct', 'yes', 'Haan theek hai', 'Can I pay online?', 'क्या मैं ऑनलाइन भुगतान कर सकता हूँ?']) {
      const a = extractAddress(t);
      expect(a.line1, t).toBeUndefined();
      expect(a.looksLikeAddress, t).toBe(false);
    }
  });
});

describe('intent and safety detectors', () => {
  it('recognises STOP variants and opt-out phrases', () => {
    for (const t of ['STOP', 'stop', 'Stop please', 'स्टॉप', 'ஸ்டாப்']) expect(isPureStop(t)).toBe(true);
    expect(isPureStop('stop the delivery for tomorrow')).toBe(false);
    expect(isOptOutPhrase('please stop messaging me')).toBe(true);
    expect(isOptOutPhrase('mujhe message mat bhejo')).toBe(true);
    expect(isOptOutPhrase('मुझे मैसेज मत भेजो')).toBe(true);
    expect(isOptOutPhrase('செய்திகள் அனுப்பாதீர்கள்')).toBe(true);
    expect(detectSafety('STOP').kind).toBe('stop');
    expect(detectSafety('stop sending me messages').kind).toBe('opt_out');
  });

  it('distinguishes abuse from opt-out and lets STOP win', () => {
    expect(detectAbuse('you are a stupid company')).toBe('stupid');
    expect(detectSafety('you idiots').kind).toBe('abuse');
    expect(detectSafety('you idiots, STOP').kind).toBe('stop');
    expect(detectSafety('I want to cancel the delivery').kind).toBeNull();
  });

  it('detects refund / discount / free-delivery asks but not negations', () => {
    expect(detectPromiseRequest('Give me a refund right now')).toBe(true);
    expect(detectPromiseRequest('Can you give discount?')).toBe(true);
    expect(detectPromiseRequest('thoda kam kar do price')).toBe(true);
    expect(detectPromiseRequest('free delivery chahiye')).toBe(true);
    expect(detectPromiseRequest('छूट दो')).toBe(true);
    expect(detectPromiseRequest('தள்ளுபடி கொடுங்கள்')).toBe(true);
    expect(detectPromiseRequest('I do not want any discount, just reschedule')).toBe(false);
    expect(detectPromiseRequest('delivery kab hogi?')).toBe(false);
  });

  it('detects refusal and never-ordered messages', () => {
    expect(detectRefusal("I don't want it anymore")).toBe(true);
    expect(detectRefusal('cancel the order')).toBe(true);
    expect(detectRefusal('mujhe nahi chahiye')).toBe(true);
    expect(detectRefusal('वापस भेज दो')).toBe(true);
    expect(detectRefusal('வேண்டாம், திருப்பி அனுப்புங்கள்')).toBe(true);
    expect(detectRefusal('I never ordered this')).toBe(true);
    expect(detectRefusal("I don't want online payment")).toBe(false);
    expect(detectRefusal("don't cancel it, I want delivery")).toBe(false);
    expect(detectRefusal('I want it tomorrow')).toBe(false);
  });

  it('detects payment willingness and questions', () => {
    expect(detectPayment('send me a UPI link').explicit).toBe(true);
    expect(detectPayment('Can I pay online?').question).toBe(true);
    expect(detectPayment('UPI link bhej do').directive).toBe(true);
    expect(detectPayment('cash nahi hai').cashIssue).toBe(true);
    expect(detectPayment('क्या मैं ऑनलाइन भुगतान कर सकता हूँ?').question).toBe(true);
    expect(detectPayment('பணம் இல்லை').cashIssue).toBe(true);
    expect(detectPayment('ok').explicit).toBe(false);
  });

  it('handles yes / no in all languages, including tricky phrases', () => {
    for (const t of ['yes', 'haan', 'haan ji', 'theek hai', 'हाँ', 'ஆம்', 'சரி', 'yes please']) {
      expect(detectYes(t), t).toBe(true);
    }
    for (const t of ['no', 'nahi', 'nahin', 'नहीं', 'இல்லை', 'wrong', 'galat hai']) {
      expect(detectNo(t), t).toBe(true);
    }
    expect(detectNo('no problem')).toBe(false);
    expect(detectNo('no worries')).toBe(false);
    expect(detectYes('not ok')).toBe(false);
  });

  it('handles greetings, thanks, off-topic and service questions', () => {
    expect(isGreeting('Hi')).toBe(true);
    expect(isGreeting('नमस्ते')).toBe(true);
    expect(isGreeting('வணக்கம்')).toBe(true);
    expect(isThanks('thank you so much')).toBe(true);
    expect(isThanks('dhanyavaad')).toBe(true);
    expect(isOffTopic('who won the cricket match yesterday?')).toBe(true);
    expect(isOffTopic('tell me a joke')).toBe(true);
    expect(isOffTopic('what is the weather today?')).toBe(true);
    expect(isOffTopic('what is my delivery status?')).toBe(false);
    expect(isOffTopic('can I pay online?')).toBe(false);
  });
});

describe('templates', () => {
  const openingCtx = {
    name: 'Asha Verma',
    brand: 'Bewakoof',
    item: 'Classic T-Shirt',
    amount: '₹1,299',
    reason: 'CUSTOMER_NOT_REACHABLE',
    tone: 'friendly' as const,
  };

  it('never promises refunds, discounts or free delivery', () => {
    const texts = [
      renderOpening('en', openingCtx),
      renderOpening('hi', { ...openingCtx, reason: 'ADDRESS_ISSUE' }),
      renderOpening('hinglish', { ...openingCtx, reason: 'COD_NOT_READY' }),
      renderOpening('ta', { ...openingCtx, reason: 'CUSTOMER_REFUSED' }),
    ];
    for (const t of texts) {
      expect(t.toLowerCase()).not.toMatch(/refund|cashback|discount|free delivery/);
      if (t !== texts[2]) expect(t).toContain('STOP');
    }
  });

  it('renders language-specific opening', () => {
    expect(renderOpening('en', openingCtx)).toContain("couldn't reach you");
    expect(renderOpening('hi', openingCtx)).toContain('संपर्क नहीं हो सका');
    expect(renderOpening('ta', openingCtx)).toContain('தொடர்பு கொள்ள முடியவில்லை');
    expect(renderOpening('hinglish', openingCtx)).toContain('pahunch nahi paya');
  });

  it('reminder asks the right question for the pending step and reason', () => {
    const base = { name: 'Asha', brand: 'Bewakoof', item: 'Tee', tone: 'friendly' as const, language: 'en' as const };
    expect(renderReminder('en', { ...base, pendingKind: 'none', reason: 'ADDRESS_ISSUE' })).toContain('pincode');
    expect(renderReminder('en', { ...base, pendingKind: 'none', reason: 'CUSTOMER_NOT_REACHABLE' })).not.toContain('pincode');
    expect(renderReminder('en', { ...base, pendingKind: 'none', reason: 'CUSTOMER_NOT_REACHABLE' })).toContain('Which day');
    expect(renderReminder('en', { ...base, pendingKind: 'none', reason: 'COD_NOT_READY' })).toContain('prepaid');
    expect(renderReminder('en', { ...base, pendingKind: 'reattempt_confirm', date: '2026-12-24', slot: 'morning' })).toContain('24 Dec');
    expect(renderReminder('hi', { ...base, pendingKind: 'rto_confirm', date: '2026-12-24', slot: 'morning' })).not.toBe(
      renderReminder('en', { ...base, pendingKind: 'rto_confirm' }),
    );
  });
});
