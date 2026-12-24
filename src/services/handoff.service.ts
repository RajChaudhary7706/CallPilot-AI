import type { HandoffRecord } from '../types/call.js';
import type { CallRepository } from '../db/repositories/call.repository.js';
import type { BusinessRepository } from '../db/repositories/business.repository.js';
import { NotFoundError } from '../utils/errors.js';

export class HandoffService {
  constructor(
    private readonly businessRepo: BusinessRepository,
    private readonly callRepo: CallRepository,
  ) {}

  public async requestHandoff(params: {
    businessId: string;
    callSid: string;
    callerPhone: string;
    reason: string;
    summary: string;
    status?: HandoffRecord['status'];
  }): Promise<HandoffRecord> {
    const business = await this.businessRepo.findById(params.businessId);
    if (!business) {
      throw new NotFoundError(`Business not found: ${params.businessId}`, 'BUSINESS_NOT_FOUND');
    }

    return this.callRepo.createHandoff({
      businessId: params.businessId,
      twilioCallSid: params.callSid,
      callerPhone: params.callerPhone,
      reason: params.reason,
      summary: params.summary,
      status: params.status ?? 'callback_saved',
    });
  }
}
