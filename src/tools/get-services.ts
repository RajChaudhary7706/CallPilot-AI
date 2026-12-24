import type { ServiceDefinition } from '../types/business.js';
import type { ToolResult } from '../types/agent.js';
import { GetServicesInputSchema } from './schemas.js';
import type { BusinessStore } from './store.js';
import { AppError, getErrorMessage } from '../utils/errors.js';

export interface GetServicesOutput {
  services: ServiceDefinition[];
}

export async function executeGetServices(
  store: BusinessStore,
  rawInput: unknown,
): Promise<ToolResult<GetServicesOutput>> {
  const parsed = GetServicesInputSchema.safeParse(rawInput);
  if (!parsed.success) {
    return {
      ok: false,
      toolName: 'get_services',
      error: parsed.error.issues.map((i) => i.message).join('; '),
      errorCode: 'INVALID_INPUT',
    };
  }

  try {
    const services = await store.getServices(parsed.data.businessId);
    return { ok: true, toolName: 'get_services', data: { services } };
  } catch (error) {
    return {
      ok: false,
      toolName: 'get_services',
      error: getErrorMessage(error),
      errorCode: error instanceof AppError ? error.code : 'TOOL_ERROR',
    };
  }
}
