import { randomUUID } from 'node:crypto';
import type { PrismaClient } from '@prisma/client';
import type { HandoffRecord } from '../../types/call.js';
import { normalizePhoneNumber } from '../../utils/phone.js';

export class CallRepository {
  constructor(private readonly prisma: PrismaClient) {}

  public async ensureCall(params: {
    twilioCallSid: string;
    businessId: string;
    callerPhone: string;
    language?: string;
  }): Promise<{ id: string; twilioCallSid: string }> {
    const existing = await this.prisma.call.findUnique({
      where: { twilioCallSid: params.twilioCallSid },
      select: { id: true, twilioCallSid: true },
    });
    if (existing) {
      return existing;
    }

    return this.prisma.call.create({
      data: {
        id: `call_${randomUUID().slice(0, 12)}`,
        twilioCallSid: params.twilioCallSid,
        businessId: params.businessId,
        callerPhone: normalizePhoneNumber(params.callerPhone),
        language: params.language ?? 'hinglish',
      },
      select: { id: true, twilioCallSid: true },
    });
  }

  public async saveTranscript(twilioCallSid: string, transcript: string): Promise<void> {
    await this.prisma.call.updateMany({ where: { twilioCallSid }, data: { summary: transcript } });
  }

  public async finishCall(params: {
    twilioCallSid: string;
    language?: string;
    summary?: string;
  }): Promise<void> {
    await this.prisma.call.updateMany({
      where: { twilioCallSid: params.twilioCallSid },
      data: {
        ...(params.language ? { language: params.language } : {}),
        ...(params.summary ? { summary: params.summary } : {}),
        endedAt: new Date(),
      },
    });
  }

  public async createHandoff(params: {
    businessId: string;
    twilioCallSid: string;
    callerPhone: string;
    reason: string;
    summary: string;
    status: HandoffRecord['status'];
  }): Promise<HandoffRecord> {
    const call = await this.ensureCall({
      twilioCallSid: params.twilioCallSid,
      businessId: params.businessId,
      callerPhone: params.callerPhone,
    });

    const row = await this.prisma.handoff.create({
      data: {
        id: `ho_${randomUUID().slice(0, 12)}`,
        callId: call.id,
        reason: params.reason,
        summary: params.summary,
        status: params.status,
      },
    });

    return {
      id: row.id,
      callSid: params.twilioCallSid,
      businessId: params.businessId,
      callerPhone: normalizePhoneNumber(params.callerPhone),
      reason: row.reason,
      summary: row.summary,
      status: row.status,
      createdAt: row.createdAt.toISOString(),
    };
  }
}
