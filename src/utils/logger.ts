import pino from 'pino';

export function createLogger(level = process.env['LOG_LEVEL'] ?? 'info'): pino.Logger {
  const isDev = (process.env['NODE_ENV'] ?? 'development') === 'development';

  return pino({
    level,
    ...(isDev
      ? {
          transport: {
            target: 'pino-pretty',
            options: {
              colorize: true,
              translateTime: 'SYS:standard',
              ignore: 'pid,hostname',
            },
          },
        }
      : {}),
  });
}

export const logger = createLogger();
