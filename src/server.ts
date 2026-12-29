import { pathToFileURL } from 'node:url';
import Fastify, { type FastifyInstance } from 'fastify';
import formbody from '@fastify/formbody';
import websocket from '@fastify/websocket';
import { loadEnv, type AppEnv } from './config/env.js';
import { GeminiProvider } from './agent/gemini-provider.js';
import { VoiceAgent } from './agent/agent.js';
import { disconnectPrisma, getPrismaClient } from './db/prisma.js';
import { PrismaBusinessStore } from './db/prisma-business-store.js';
import { CallService } from './services/call.service.js';
import { MockBusinessStore } from './tools/mock-store.js';
import { ToolRegistry } from './tools/registry.js';
import type { BusinessStore } from './tools/store.js';
import { CallSessionManager } from './twilio/call-session.js';
import { registerTwilioRoutes } from './twilio/routes.js';
import { registerDashboardRoutes } from './dashboard/routes.js';
import { logger } from './utils/logger.js';
import { createTwilioMessenger, Engagement } from './services/engagement.js';
import { getErrorMessage } from './utils/errors.js';
import type { PrismaClient } from '@prisma/client';

export interface BuildServerOptions {
  env?: AppEnv;
  store?: BusinessStore;
  agent?: VoiceAgent;
  useDatabase?: boolean;
}

export async function buildServer(options: BuildServerOptions = {}): Promise<FastifyInstance> {
  const env = options.env ?? loadEnv();
  const app = Fastify({ logger: false });

  await app.register(formbody);
  await app.register(websocket);

  let store: BusinessStore;
  let storeType: 'mysql' | 'mock' = 'mock';
  let callService: CallService | undefined;
  let prismaClient: PrismaClient | undefined;

  if (options.store) {
    store = options.store;
    storeType = options.store instanceof PrismaBusinessStore ? 'mysql' : 'mock';
    if (options.store instanceof PrismaBusinessStore) {
      callService = new CallService(options.store.callRepo);
    }
  } else if (options.useDatabase !== false && env.resolvedDatabaseUrl) {
    if (!process.env['DATABASE_URL']) {
      process.env['DATABASE_URL'] = env.resolvedDatabaseUrl;
    }
    try {
      const prisma = getPrismaClient();
      await prisma.$connect();
      prismaClient = prisma;
      const prismaStore = new PrismaBusinessStore(prisma);
      store = prismaStore;
      callService = new CallService(prismaStore.callRepo);
      storeType = 'mysql';
      app.addHook('onClose', async () => {
        await disconnectPrisma();
      });
      logger.info('Connected to MySQL database via Prisma');
    } catch (err) {
      // Never fall back to memory here: callers would hear "booked" for bookings that are not saved.
      throw new Error(`MySQL is configured but unreachable: ${getErrorMessage(err)}`);
    }
  } else {
    store = new MockBusinessStore();
    storeType = 'mock';
  }

  const toolRegistry = new ToolRegistry(store);
  const geminiKey =
    env.resolvedGeminiApiKey ??
    (env.GEMINI_API_KEY && env.GEMINI_API_KEY !== 'your_gemini_api_key_here'
      ? env.GEMINI_API_KEY
      : env.GOOGLE_API_KEY);
  const llmProvider = geminiKey
    ? new GeminiProvider({
        apiKey: geminiKey,
        model: env.GEMINI_MODEL,
        fallbackModel: env.GEMINI_FALLBACK_MODEL,
        ...(env.LLM_TIMEOUT_MS ? { timeoutMs: env.LLM_TIMEOUT_MS } : {}),
      })
    : null;

  const messenger =
    env.TWILIO_ACCOUNT_SID && env.TWILIO_AUTH_TOKEN && env.TWILIO_PHONE_NUMBER
      ? createTwilioMessenger({
          accountSid: env.TWILIO_ACCOUNT_SID,
          authToken: env.TWILIO_AUTH_TOKEN,
          from: env.TWILIO_PHONE_NUMBER,
          ...(env.TWILIO_WHATSAPP_FROM ? { whatsappFrom: env.TWILIO_WHATSAPP_FROM } : {}),
        })
      : null;
  const engagement = new Engagement(store, messenger, env.PUBLIC_BASE_URL);

  const agent =
    options.agent ??
    new VoiceAgent({
      llmProvider,
      toolRegistry,
      store,
      engagement,
      deferTransferToTelephony: true,
    });
  const sessionManager = new CallSessionManager();

  app.setErrorHandler((error, req, reply) => {
    const raised = (error as { statusCode?: number }).statusCode;
    const statusCode = raised && raised >= 400 ? raised : 500;
    logger.error(
      { method: req.method, path: req.routeOptions.url, statusCode, err: getErrorMessage(error) },
      'Request failed',
    );
    // A caller should hear an apology, not Twilio's generic "application error" message.
    if (statusCode >= 500 && req.url.startsWith('/twilio/')) {
      return reply
        .code(200)
        .type('text/xml')
        .send(
          '<Response><Say language="en-IN">Sorry, we are having a technical problem. Please call again shortly.</Say><Hangup/></Response>',
        );
    }
    return reply
      .code(statusCode)
      .send({ error: statusCode >= 500 ? 'Internal Server Error' : getErrorMessage(error) });
  });

  app.get('/health', async (_req, reply) => {
    let healthy = true;
    if (prismaClient) {
      try {
        await prismaClient.$queryRaw`SELECT 1`;
      } catch (err) {
        healthy = false;
        logger.error({ err: getErrorMessage(err) }, 'Health check database ping failed');
      }
    }
    return reply.code(healthy ? 200 : 503).send({
      status: healthy ? 'ok' : 'degraded',
      activeCalls: sessionManager.count(),
      storeType,
      llmEnabled: Boolean(llmProvider),
      llmModel: llmProvider ? env.GEMINI_MODEL : null,
      timestamp: new Date().toISOString(),
    });
  });

  await registerTwilioRoutes(app, {
    agent,
    store,
    ...(callService ? { callService } : {}),
    sessionManager,
    authToken: env.TWILIO_AUTH_TOKEN ?? '',
    validateSignature: env.TWILIO_VALIDATE_SIGNATURE,
    ...(env.PUBLIC_BASE_URL ? { publicBaseUrl: env.PUBLIC_BASE_URL } : {}),
    maxCallDurationMs: env.MAX_CALL_DURATION_MS,
    voiceMode: env.VOICE_MODE ?? 'relay',
    engagement,
    askRating: env.CALL_RATING === 'true',
    ...(env.OWNER_PHONE ? { ownerPhone: env.OWNER_PHONE } : {}),
  });

  await registerDashboardRoutes(app, {
    store,
    ...(prismaClient ? { prisma: prismaClient } : {}),
    nodeEnv: env.NODE_ENV,
    engagement,
    llm: llmProvider,
    username: env.DASHBOARD_USERNAME,
    ...(env.DASHBOARD_PASSWORD ? { password: env.DASHBOARD_PASSWORD } : {}),
    ...(env.DASHBOARD_TOKEN_SECRET ? { tokenSecret: env.DASHBOARD_TOKEN_SECRET } : {}),
  });

  return app;
}

async function start(): Promise<void> {
  const env = loadEnv();
  const app = await buildServer({ env });

  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.once(signal, () => {
      logger.info({ signal }, 'Shutting down');
      app.close().then(
        () => process.exit(0),
        (err) => {
          logger.error({ err: getErrorMessage(err) }, 'Shutdown failed');
          process.exit(1);
        },
      );
    });
  }

  await app.listen({ port: env.PORT, host: env.HOST });
  logger.info(
    { port: env.PORT, host: env.HOST, signatureValidation: env.TWILIO_VALIDATE_SIGNATURE },
    'CallPilot AI server listening',
  );
}

// Run server only when executed directly (not when imported in tests).
const isDirectExecution =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isDirectExecution) {
  start().catch((err) => {
    logger.fatal({ err }, 'Failed to start server');
    process.exit(1);
  });
}
