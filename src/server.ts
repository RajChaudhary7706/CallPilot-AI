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
      logger.warn(
        { err: getErrorMessage(err) },
        'MySQL connection unavailable; falling back to in-memory MockBusinessStore',
      );
      store = new MockBusinessStore();
      storeType = 'mock';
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
    ? new GeminiProvider({ apiKey: geminiKey, model: env.GEMINI_MODEL })
    : null;

  const agent =
    options.agent ??
    new VoiceAgent({
      llmProvider,
      toolRegistry,
      deferTransferToTelephony: true,
    });
  const sessionManager = new CallSessionManager();

  app.get('/health', async () => ({
    status: 'ok',
    activeCalls: sessionManager.count(),
    storeType,
    llmEnabled: Boolean(llmProvider),
    llmModel: llmProvider ? env.GEMINI_MODEL : null,
    timestamp: new Date().toISOString(),
  }));

  await registerTwilioRoutes(app, {
    agent,
    store,
    ...(callService ? { callService } : {}),
    sessionManager,
    authToken: env.TWILIO_AUTH_TOKEN ?? '',
    validateSignature: env.TWILIO_VALIDATE_SIGNATURE,
    ...(env.PUBLIC_BASE_URL ? { publicBaseUrl: env.PUBLIC_BASE_URL } : {}),
    maxCallDurationMs: env.MAX_CALL_DURATION_MS,
  });

  await registerDashboardRoutes(app, {
    store,
    ...(prismaClient ? { prisma: prismaClient } : {}),
    nodeEnv: env.NODE_ENV,
    username: env.DASHBOARD_USERNAME,
    ...(env.DASHBOARD_PASSWORD ? { password: env.DASHBOARD_PASSWORD } : {}),
    ...(env.DASHBOARD_TOKEN_SECRET ? { tokenSecret: env.DASHBOARD_TOKEN_SECRET } : {}),
  });

  return app;
}

async function start(): Promise<void> {
  const env = loadEnv();
  const app = await buildServer({ env });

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
