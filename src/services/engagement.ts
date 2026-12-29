/**
 * Everything the assistant does off the current call: WhatsApp confirmations, ringing a
 * customer (waitlist offer, reminder, callback) and the context that call starts with.
 */
import twilio from 'twilio';
import type { BusinessStore } from '../tools/store.js';
import type { BusinessConfig } from '../types/business.js';
import type { BookingRecord } from '../types/call.js';
import { logger } from '../utils/logger.js';
import { maskPhoneNumber } from '../utils/phone.js';
import { getErrorMessage } from '../utils/errors.js';

export interface Messenger {
  /** Undefined when WhatsApp is not configured. */
  whatsapp?: (to: string, body: string) => Promise<void>;
  /** Returns the Twilio call SID. */
  call: (to: string, url: string) => Promise<string>;
}

export function createTwilioMessenger(config: {
  accountSid: string;
  authToken: string;
  from: string;
  whatsappFrom?: string;
}): Messenger {
  const client = twilio(config.accountSid, config.authToken);
  const whatsappFrom = config.whatsappFrom;
  return {
    call: async (to, url) => (await client.calls.create({ to, from: config.from, url, method: 'POST' })).sid,
    ...(whatsappFrom
      ? {
          whatsapp: async (to: string, body: string) => {
            await client.messages.create({ from: whatsappFrom, to: `whatsapp:${to}`, body });
          },
        }
      : {}),
  };
}

export interface CallContext {
  greeting: string;
  /** Told to the model so it knows why it rang. */
  instruction: string;
}

export interface BookingChange {
  type: 'booked' | 'rescheduled' | 'cancelled';
  business: BusinessConfig;
  booking: BookingRecord;
  /** The time that became free. */
  freed?: BookingRecord;
}

export class Engagement {
  private readonly contexts = new Map<string, CallContext>();

  constructor(
    private readonly store: BusinessStore,
    private readonly messenger: Messenger | null,
    private readonly publicBaseUrl?: string,
  ) {}

  public get canCall(): boolean {
    return Boolean(this.messenger && this.publicBaseUrl);
  }

  public contextFor(callSid: string): CallContext | undefined {
    return this.contexts.get(callSid);
  }

  public async ring(business: BusinessConfig, phone: string, context: CallContext): Promise<string> {
    if (!this.messenger || !this.publicBaseUrl) throw new Error('Outbound calling is not configured');
    const url = new URL(`/twilio/voice?businessId=${encodeURIComponent(business.id)}`, this.publicBaseUrl).href;
    const sid = await this.messenger.call(phone, url);
    this.contexts.set(sid, context);
    setTimeout(() => this.contexts.delete(sid), 15 * 60_000).unref();
    logger.info({ callSid: sid, to: maskPhoneNumber(phone) }, 'Outbound call placed');
    return sid;
  }

  /** Never throws: a failed message must not disturb the call that made the change. */
  public async onBookingChange(change: BookingChange): Promise<void> {
    const { business, booking, type } = change;
    const headline = { booked: 'confirmed', rescheduled: 'moved', cancelled: 'cancelled' }[type];
    await this.message(
      booking.callerPhone,
      `${business.name}: your ${booking.serviceName} appointment is ${headline}.\nDate: ${booking.date}\nTime: ${booking.time}\nName: ${booking.customerName}\nAddress: ${business.address}`,
    );
    if (change.freed) await this.offerToWaitlist(business, change.freed);
  }

  /** Offers a freed time to the first person waiting for that day whose service fits it. */
  public async offerToWaitlist(business: BusinessConfig, freed: BookingRecord): Promise<void> {
    try {
      if (new Date(freed.startsAt) <= new Date()) return;
      for (const entry of await this.store.findWaiting(business.id, freed.date)) {
        const free = await this.store.getAvailableSlots(business.id, entry.serviceId, freed.date);
        const service = business.services.find((s) => s.id === entry.serviceId);
        if (!service || !free.includes(freed.time) || entry.callerPhone === freed.callerPhone) continue;

        await this.store.markWaitlist(entry.id, 'offered');
        const offer = `${service.name} on ${freed.date} at ${freed.time}`;
        await this.message(entry.callerPhone, `${business.name}: a slot is free, ${offer}. Call us to book it.`);
        if (this.canCall) {
          await this.ring(business, entry.callerPhone, {
            greeting: `नमस्ते ${entry.customerName} जी! ${business.name} से बोल रही हूँ। आपने waitlist में नाम लिखवाया था, और ${freed.time} बजे का ${service.name} slot खाली हुआ है। क्या मैं book कर दूँ?`,
            instruction: `You called this customer (${entry.customerName}) from the waitlist. A slot is free: ${offer}. If they want it, call create_booking with exactly these details.`,
          });
        }
        return;
      }
    } catch (error) {
      logger.warn({ businessId: business.id, err: getErrorMessage(error) }, 'Waitlist offer failed');
    }
  }

  private async message(to: string, body: string): Promise<void> {
    try {
      await this.messenger?.whatsapp?.(to, body);
    } catch (error) {
      logger.warn({ to: maskPhoneNumber(to), err: getErrorMessage(error) }, 'WhatsApp message failed');
    }
  }
}
