import { randomUUID } from 'node:crypto';
import type { PrismaClient } from '@prisma/client';
import type { CallbackRequestRecord, RepairRecord } from '../../types/call.js';
import { normalizePhoneNumber } from '../../utils/phone.js';

/** Repair jobs and callback requests. */
export class RequestRepository {
  constructor(private readonly prisma: PrismaClient) {}

  public async createRepair(params: {
    businessId: string;
    customerName: string;
    callerPhone: string;
    deviceType: string;
    issue: string;
  }): Promise<RepairRecord> {
    const row = await this.prisma.repairRequest.create({
      data: {
        ...params,
        id: `rp_${randomUUID().slice(0, 12)}`,
        callerPhone: normalizePhoneNumber(params.callerPhone),
      },
    });
    return { ...row, createdAt: row.createdAt.toISOString() };
  }

  public async findRepairs(businessId: string, callerPhone: string): Promise<RepairRecord[]> {
    const rows = await this.prisma.repairRequest.findMany({
      where: { businessId, callerPhone: normalizePhoneNumber(callerPhone) },
      orderBy: { createdAt: 'desc' },
    });
    return rows.map((r) => ({ ...r, createdAt: r.createdAt.toISOString() }));
  }

  public async saveCallback(params: {
    businessId: string;
    callSid: string;
    callerPhone: string;
    reason: string;
    preferredTime?: string;
  }): Promise<CallbackRequestRecord> {
    const callerPhone = normalizePhoneNumber(params.callerPhone);
    const row = await this.prisma.callbackRequest.upsert({
      where: { callSid: params.callSid },
      create: { ...params, callerPhone, id: `cb_${randomUUID().slice(0, 12)}` },
      update: {
        reason: params.reason,
        ...(params.preferredTime ? { preferredTime: params.preferredTime } : {}),
      },
    });
    const { preferredTime, createdAt, ...rest } = row;
    return {
      ...rest,
      ...(preferredTime ? { preferredTime } : {}),
      createdAt: createdAt.toISOString(),
    };
  }
}
