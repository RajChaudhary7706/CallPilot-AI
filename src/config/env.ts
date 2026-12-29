import dotenv from 'dotenv';
import { z } from 'zod';

dotenv.config();

const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  LOG_LEVEL: z
    .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
    .default('info'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  HOST: z.string().min(1).default('0.0.0.0'),
  PUBLIC_BASE_URL: z.string().url().optional(),
  GEMINI_API_KEY: z.string().optional(),
  GOOGLE_API_KEY: z.string().optional(),
  GEMINI_MODEL: z.string().min(1).default('gemini-3.1-flash-lite'),
  GEMINI_FALLBACK_MODEL: z.string().default('gemini-3.5-flash-lite'),
  /** `relay` uses ConversationRelay (upgraded accounts); `gather` also works on trial. */
  VOICE_MODE: z.enum(['relay', 'gather']).optional(),
  /** e.g. `whatsapp:+14155238886` (the Twilio sandbox). Empty disables WhatsApp. */
  TWILIO_WHATSAPP_FROM: z.string().optional(),
  /** Callers from this number can press 9 for a report of the day. */
  OWNER_PHONE: z.string().optional(),
  CALL_RATING: z.enum(['true', 'false']).optional(),
  LLM_TIMEOUT_MS: z.coerce.number().int().min(1000).optional(),
  DATABASE_URL: z.string().optional(),
  DB_USER: z.string().optional(),
  DB_PASSWORD: z.string().optional(),
  DB_NAME: z.string().optional(),
  DB_HOST: z.string().optional(),
  DB_PORT: z.coerce.number().int().min(1).max(65535).optional(),
  TWILIO_ACCOUNT_SID: z.string().optional(),
  TWILIO_AUTH_TOKEN: z.string().optional(),
  TWILIO_PHONE_NUMBER: z.string().optional(),
  TWILIO_VALIDATE_SIGNATURE: z
    .enum(['true', 'false'])
    .default('true')
    .transform((v) => v === 'true'),
  MAX_CALL_DURATION_MS: z.coerce.number().int().min(10000).default(5 * 60 * 1000),
  DASHBOARD_USERNAME: z.string().min(1).default('admin'),
  DASHBOARD_PASSWORD: z.string().optional(),
  DASHBOARD_TOKEN_SECRET: z.string().optional(),
});

export type AppEnv = z.infer<typeof EnvSchema> & {
  resolvedGeminiApiKey?: string;
  resolvedDatabaseUrl?: string;
};

export function loadEnv(source: NodeJS.ProcessEnv = process.env): AppEnv {
  // A blank line such as `PUBLIC_BASE_URL=` means "not set", not an invalid value.
  const provided = Object.fromEntries(Object.entries(source).filter(([, value]) => value !== ''));
  const parsed = EnvSchema.safeParse(provided);
  if (!parsed.success) {
    throw new Error(`Invalid environment configuration: ${parsed.error.message}`);
  }
  const data = parsed.data;

  const resolvedGeminiApiKey =
    data.GEMINI_API_KEY && data.GEMINI_API_KEY !== 'your_gemini_api_key_here'
      ? data.GEMINI_API_KEY
      : data.GOOGLE_API_KEY;

  let resolvedDatabaseUrl = data.DATABASE_URL;
  if (!resolvedDatabaseUrl && data.DB_USER && data.DB_HOST && data.DB_NAME) {
    const user = encodeURIComponent(data.DB_USER);
    const password = encodeURIComponent(data.DB_PASSWORD ?? '');
    const port = data.DB_PORT ?? 3306;
    resolvedDatabaseUrl = `mysql://${user}:${password}@${data.DB_HOST}:${port}/${data.DB_NAME}`;
  }

  if (data.NODE_ENV === 'production') {
    const problems = [
      ...(resolvedDatabaseUrl ? [] : ['DATABASE_URL is required']),
      ...(data.TWILIO_AUTH_TOKEN ? [] : ['TWILIO_AUTH_TOKEN is required']),
      ...(data.TWILIO_VALIDATE_SIGNATURE ? [] : ['TWILIO_VALIDATE_SIGNATURE must be true']),
    ];
    if (problems.length > 0) {
      throw new Error(`Invalid production configuration: ${problems.join('; ')}`);
    }
  }

  return {
    ...data,
    ...(resolvedGeminiApiKey ? { resolvedGeminiApiKey } : {}),
    ...(resolvedDatabaseUrl ? { resolvedDatabaseUrl } : {}),
  };
}
