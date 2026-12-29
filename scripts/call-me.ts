/**
 * Asks Twilio to ring your phone and connect it to the assistant. On a trial account the
 * number must be a verified caller ID. Needs the server and the tunnel to be running.
 *
 *   npm run call-me                 rings SALON_STAFF_PHONE
 *   npm run call-me -- +91XXXXXXXXXX
 */
import 'dotenv/config';
import twilio from 'twilio';

const { TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_PHONE_NUMBER, PUBLIC_BASE_URL } = process.env;
const to = process.argv[2] ?? process.env['SALON_STAFF_PHONE'];
if (!TWILIO_ACCOUNT_SID || !TWILIO_AUTH_TOKEN || !TWILIO_PHONE_NUMBER || !PUBLIC_BASE_URL || !to) {
  throw new Error('Set the TWILIO_* values, PUBLIC_BASE_URL and a phone number in .env');
}

const health = await fetch(new URL('/health', PUBLIC_BASE_URL)).catch(() => null);
if (!health?.ok) throw new Error(`${PUBLIC_BASE_URL} is not reachable. Start the server and ngrok first.`);

const call = await twilio(TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN).calls.create({
  to,
  from: TWILIO_PHONE_NUMBER,
  url: new URL('/twilio/voice', PUBLIC_BASE_URL).href,
  method: 'POST',
});
console.log(`Calling ${to} now (call ${call.sid}). Answer your phone.`);
