/**
 * Plays Twilio's side of a phone call against a running server: signed webhook, signed
 * ConversationRelay WebSocket, then spoken turns as text. Uses the live model and database.
 *
 *   npm run build && npm start          (terminal 1)
 *   npm run simulate                    (terminal 2)
 *
 * Test data (callers +9199000000xx) is deleted afterwards.
 */
import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import twilio from 'twilio';
import WebSocket from 'ws';
import { PrismaClient } from '@prisma/client';

const token = process.env['TWILIO_AUTH_TOKEN'] ?? '';
const local = `http://127.0.0.1:${process.env['PORT'] ?? 3000}`;
const publicBase = process.env['PUBLIC_BASE_URL'] || local;
const phone = (n: number) => `+9199000000${String(n).padStart(2, '0')}`;
const latencies: number[] = [];
const failures: string[] = [];

async function webhook(path: string, params: Record<string, string>): Promise<string> {
  const signature = twilio.getExpectedTwilioSignature(token, new URL(path, publicBase).href, params);
  const res = await fetch(new URL(path, local), {
    method: 'POST',
    headers: { 'x-twilio-signature': signature, 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(params),
  });
  if (!res.ok) throw new Error(`${path} returned ${res.status}`);
  return res.text();
}

async function dial(caller: string, business: 1 | 2) {
  const callSid = `CA_SIM_${randomUUID().slice(0, 12)}`;
  const base = { CallSid: callSid, From: caller, To: process.env['TWILIO_PHONE_NUMBER'] ?? '' };
  let twiml = await webhook('/twilio/voice', base);
  if (twiml.includes('<Gather')) twiml = await webhook('/twilio/select-business', { ...base, Digits: String(business) });
  const params = Object.fromEntries([...twiml.matchAll(/<Parameter name="(\w+)" value="([^"]*)"/g)].map((m) => [m[1]!, m[2]!]));

  const publicWs = new URL('/twilio/ws', publicBase).href.replace(/^http/, 'ws');
  const ws = new WebSocket(new URL('/twilio/ws', local).href.replace(/^http/, 'ws'), {
    headers: { 'x-twilio-signature': twilio.getExpectedTwilioSignature(token, publicWs, {}) },
  });
  await new Promise((resolve, reject) => ws.once('open', resolve).once('error', reject));
  ws.send(JSON.stringify({ type: 'setup', sessionId: `VX${callSid}`, callSid, from: caller, customParameters: params }));
  const log: string[] = [`\n=== call ${caller.slice(-2)} → ${params['businessId']}`];

  const say = (text: string): Promise<{ reply: string; ended: boolean }> =>
    new Promise((resolve, reject) => {
      const started = Date.now();
      let reply = '';
      const timer = setTimeout(() => reject(new Error(`No reply to: ${text}`)), 45_000);
      const onMessage = (data: WebSocket.RawData) => {
        const msg = JSON.parse(data.toString()) as { type: string; token?: string; last?: boolean };
        const filler = msg.token === 'One moment.' || msg.token === 'एक second.';
        if (msg.type === 'text' && !filler) reply += msg.token;
        if (msg.type === 'end' || (msg.type === 'text' && msg.last && !filler)) {
          clearTimeout(timer);
          ws.off('message', onMessage);
          const ms = Date.now() - started;
          latencies.push(ms);
          log.push(`  you: ${text}\n  AI : ${reply || '(transfer)'}  [${ms} ms]`);
          resolve({ reply, ended: msg.type === 'end' });
        }
      };
      ws.on('message', onMessage);
      ws.send(JSON.stringify({ type: 'prompt', voicePrompt: text, lang: 'multi', last: true }));
    });

  return {
    check: (label: string, ok: boolean) => {
      log.push(`   ${ok ? 'PASS' : 'FAIL'} ${label}`);
      if (!ok) failures.push(label);
    },
    say,
    interrupt: (text: string) => {
      ws.send(JSON.stringify({ type: 'prompt', voicePrompt: text, last: true }));
      ws.send(JSON.stringify({ type: 'interrupt', utteranceUntilInterrupt: '' }));
    },
    hangup: () => {
      ws.close();
      console.log(log.join('\n'));
    },
  };
}

const db = new PrismaClient();
const callers = { callerPhone: { startsWith: '+9199000000' } };
async function cleanup(): Promise<void> {
  await db.bookingHistory.deleteMany({ where: { booking: callers } });
  await db.booking.deleteMany({ where: callers });
  await db.call.deleteMany({ where: callers });
  await db.callbackRequest.deleteMany({ where: callers });
  await db.repairRequest.deleteMany({ where: callers });
  await db.waitlistEntry.deleteMany({ where: callers });
}
const confirmed = (n: number) => db.booking.findMany({ where: { callerPhone: phone(n), status: 'confirmed' } });
const istHour = (d?: Date) => (d ? new Date(d.getTime() + 5.5 * 3600_000).getUTCHours() : -1);

async function main(): Promise<void> {
  await cleanup();

  const salonCall = async () => {
  const salon = await dial(phone(1), 1);
  await salon.say('मुझे कल haircut book करवाना है');
  await salon.say('शाम चार बजे, मेरा नाम राहुल है');
  salon.check('nothing saved before the caller says yes', (await confirmed(1)).length === 0);
  await salon.say('हाँ, कर दीजिए');
  salon.check('Hindi booking saved at 16:00', istHour((await confirmed(1))[0]?.startsAt) === 16);
  await salon.say('Actually, can you move it to 5 PM?');
  await salon.say('Yes please');
  salon.check('rescheduled to 17:00 in English', istHour((await confirmed(1))[0]?.startsAt) === 17);
  const price = await salon.say('Hair spa kitne ka hai?');
  salon.check('quotes the configured price', /1,?200|बारह सौ/.test(price.reply));
  await salon.say('Please cancel my appointment');
  await salon.say('Yes, cancel it');
  salon.check('cancelled after confirmation', (await confirmed(1)).length === 0);
  salon.interrupt('Tell me everything about all your services');
  const after = await salon.say('Wait, just tell me the facial price');
  salon.check('answers the newest request after an interruption', /1,?500|पंद्रह सौ/.test(after.reply));
  salon.hangup();
  };

  const closedCall = async () => {
  const closed = await dial(phone(2), 1);
  await closed.say('Mujhe kal subah 8 baje facial chahiye, naam Priya hai');
  closed.check('does not book outside opening hours', (await confirmed(2)).length === 0);
  closed.hangup();
  };

  const repairCall = async () => {
  const repair = await dial(phone(3), 2);
  await repair.say('My laptop is not turning on. Please register it for repair, my name is Amit.');
  await repair.say('Yes, that is correct');
  repair.check('repair request saved', (await db.repairRequest.count({ where: { callerPhone: phone(3) } })) === 1);
  await repair.say('मेरे repair का status क्या है?');
  repair.hangup();
  };

  const humanCall = async () => {
  const human = await dial(phone(4), 1);
  const asked = await human.say('मुझे किसी इंसान से बात करनी है');
  if (asked.ended) {
    human.check('transferred to the configured staff number', true);
  } else {
    await human.say('शाम 6 बजे के बाद call कीजिए');
    const callback = await db.callbackRequest.findFirst({ where: { callerPhone: phone(4) } });
    human.check('callback saved with preferred time', Boolean(callback?.preferredTime));
  }
  human.hangup();
  };

  const urgentCall = async () => {
  const urgent = await dial(phone(5), 1);
  const emergency = await urgent.say('मेरे पापा को सीने में बहुत दर्द है');
  urgent.check('emergency is told to call 112', emergency.reply.includes('112'));
  urgent.hangup();
  };

  await Promise.all([salonCall(), closedCall(), repairCall(), humanCall(), urgentCall()]);

  latencies.sort((a, b) => a - b);
  console.log(`\nturns ${latencies.length} | median ${latencies[Math.floor(latencies.length / 2)]} ms | slowest ${latencies.at(-1)} ms`);
}

try {
  await main();
} catch (error) {
  failures.push(String(error));
  console.error(error);
} finally {
  await new Promise((resolve) => setTimeout(resolve, 500));
  await cleanup();
  await db.$disconnect();
}
console.log(failures.length ? `FAILED: ${failures.join('; ')}` : 'ALL CHECKS PASSED');
process.exit(failures.length ? 1 : 0);
