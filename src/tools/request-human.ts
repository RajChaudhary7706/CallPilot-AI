import type { HandoffRecord } from '../types/call.js';
import type { ToolResult } from '../types/agent.js';
import { RequestHumanInputSchema } from './schemas.js';
import type { BusinessStore } from './store.js';
import { AppError, getErrorMessage } from '../utils/errors.js';

export interface RequestHumanOutput {
  handoff: HandoffRecord;
}

export async function executeRequestHuman(
  store: BusinessStore,
  rawInput: unknown,
): Promise<ToolResult<RequestHumanOutput>> {
  const parsed = RequestHumanInputSchema.safeParse(rawInput);
  if (!parsed.success) {
    return {
      ok: false,
      toolName: 'request_human',
      error: parsed.error.issues.map((i) => i.message).join('; '),
      errorCode: 'INVALID_INPUT',
    };
  }

  try {
    const handoff = await store.createHandoff(parsed.data);
    return { ok: true, toolName: 'request_human', data: { handoff } };
  } catch (error) {
    return {
      ok: false,
      toolName: 'request_human',
      error: getErrorMessage(error),
      errorCode: error instanceof AppError ? error.code : 'TOOL_ERROR',
    };
  }
}
