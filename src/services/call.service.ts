import type { CallRepository } from '../db/repositories/call.repository.js';

export class CallService {
  constructor(private readonly callRepo: CallRepository) {}

  public async startCall(params: {
    twilioCallSid: string;
    businessId: string;
    callerPhone: string;
    language?: string;
  }): Promise<{ id: string; twilioCallSid: string }> {
    return this.callRepo.ensureCall(params);
  }

  /** Saved after every turn, so it survives even if the end of the call is never reported. */
  public async saveTranscript(twilioCallSid: string, transcript: string): Promise<void> {
    return this.callRepo.saveTranscript(twilioCallSid, transcript);
  }

  public async endCall(params: {
    twilioCallSid: string;
    language?: string;
    summary?: string;
  }): Promise<void> {
    return this.callRepo.finishCall(params);
  }
}
