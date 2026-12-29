/**
 * Checks that must not depend on the language model. Callers speak English, romanised
 * Hindi or Devanagari, so every list covers all three.
 */

// \b only understands ASCII, so word edges are matched with Unicode classes.
const words = (alternatives: string): RegExp =>
  new RegExp(`(?<![\\p{L}\\p{M}])(?:${alternatives})(?![\\p{L}\\p{M}])`, 'iu');

const EMERGENCY = words(
  'suicide|kill myself|end my life|self[- ]harm|hurt myself|heart attack|chest pain|(?:cannot|can\'t) breathe|unconscious|bleeding heavily|ambulance|there is a fire|' +
    'marna chaht[ai]|jaan dena|bachao|aag lag gayi|' +
    'आत्महत्या|खुदकुशी|जान देना|मरना चाहत[ाी]|सीने में (?:बहुत )?दर्द|हार्ट अटैक|दिल का दौरा|सांस नहीं|साँस नहीं|बेहोश|एम्बुलेंस|एंबुलेंस|बचाओ|आग लग गई',
);

const HUMAN = [
  words('(?:talk|speak|connect|transfer)\\b.{0,30}\\b(?:human|real person|someone|somebody|manager|owner|staff|representative)'),
  words('(?:human|insaan|manager|owner|staff|aadmi) se (?:baat|connect)\\p{L}*'),
  words('real person'),
  words('(?:इंसान|मैनेजर|मालिक|स्टाफ|आदमी) से (?:बात|कनेक्ट)\\p{L}*'),
];

const AFFIRMATIVE = words(
  'yes|yeah|yep|yup|sure|ok|okay|confirm(?:ed)?|correct|go ahead|please do|book it|do it|' +
    'haan?|han|hanji|ji|bilkul|kar ?d(?:o|ijiye|ein)|theek|thik|sahi|' +
    'हाँ|हां|हा|जी|बिल्कुल|बिलकुल|कर दो|कर दीजिए|कर दें|कर दीजिये|ठीक|सही|कन्फर्म|ओके|यस',
);

const NEGATIVE = words(
  'no|nope|nah|not|don\'t|do not|wait|stop|instead|nahin?|mat|ruk(?:o|iye)|galat|नहीं|नही|मत|रुको|रुकिए|गलत',
);

export const isEmergency = (text: string): boolean => EMERGENCY.test(text);

export const isHumanRequest = (text: string): boolean => HUMAN.some((p) => p.test(text));

/** True only for a clear yes. "No", "wait" or "not that one" anywhere cancels it. */
export const isAffirmative = (text: string): boolean =>
  AFFIRMATIVE.test(text) && !NEGATIVE.test(text);

// Clear requests to end the call. Subtler goodbyes are left to the model's end_call tool.
const HANG_UP = [
  words('(?:phone|call|फोन|फ़ोन|कॉल) (?:cut|kat|kaat|rakh|कट|काट|रख) ?(?:kar |कर )?(?:do|dijiye|dein|दो|दीजिए|दीजिये|दें)'),
  words('hang up(?: the (?:phone|call))?|(?:end|cut|disconnect) (?:the|this) call'),
  /^\W*(?:ok(?:ay)? )?(?:good ?bye|bye(?: bye)?|अलविदा|बाय(?: बाय)?)\W*$/iu,
];
const KEEP_OPEN = words("don't|do not|not|mat|मत");

export const isHangUpRequest = (text: string): boolean =>
  !KEEP_OPEN.test(text) && HANG_UP.some((p) => p.test(text));
