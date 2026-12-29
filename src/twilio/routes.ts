import type { FastifyInstance } from 'fastify';
import type { VoiceAgent } from '../agent/agent.js';
import type { CallService } from '../services/call.service.js';
import type { BusinessStore } from '../tools/store.js';
import type { CallSessionManager } from './call-session.js';
import { createVoiceWebhookHandlers } from './voice-webhook.js';
import { createConversationRelayHandler } from './websocket.js';
import { createGatherHandlers } from './gather.js';

export interface TwilioRoutesDeps {
  agent: VoiceAgent;
  store: BusinessStore;
  callService?: CallService;
  sessionManager: CallSessionManager;
  authToken: string;
  validateSignature: boolean;
  publicBaseUrl?: string;
  maxCallDurationMs: number;
  voiceMode?: 'relay' | 'gather';
}

export async function registerTwilioRoutes(
  app: FastifyInstance,
  deps: TwilioRoutesDeps,
): Promise<void> {
  const gather = createGatherHandlers({
    agent: deps.agent,
    sessionManager: deps.sessionManager,
    ...(deps.callService ? { callService: deps.callService } : {}),
    signature: {
      authToken: deps.authToken,
      validateEnabled: deps.validateSignature,
      ...(deps.publicBaseUrl ? { publicBaseUrl: deps.publicBaseUrl } : {}),
    },
    maxCallDurationMs: deps.maxCallDurationMs,
  });

  const webhookHandlers = createVoiceWebhookHandlers({
    ...(deps.voiceMode === 'gather' ? { gatherStart: gather.start } : {}),
    authToken: deps.authToken,
    validateSignature: deps.validateSignature,
    ...(deps.publicBaseUrl ? { publicBaseUrl: deps.publicBaseUrl } : {}),
    store: deps.store,
  });

  const wsHandler = createConversationRelayHandler({
    agent: deps.agent,
    sessionManager: deps.sessionManager,
    ...(deps.callService ? { callService: deps.callService } : {}),
    authToken: deps.authToken,
    validateSignature: deps.validateSignature,
    ...(deps.publicBaseUrl ? { publicBaseUrl: deps.publicBaseUrl } : {}),
    maxCallDurationMs: deps.maxCallDurationMs,
  });

  app.post('/twilio/voice', webhookHandlers.handleIncomingVoice);
  app.post('/twilio/select-business', webhookHandlers.handleSelectBusiness);
  app.post('/twilio/handoff-action', webhookHandlers.handleHandoffAction);
  app.post('/twilio/dial-status', webhookHandlers.handleDialStatusCallback);

  app.post('/twilio/gather', gather.handleSpeech);
  app.post('/twilio/gather-wait', gather.handleWait);

  app.get('/twilio/ws', { websocket: true }, wsHandler);
}
