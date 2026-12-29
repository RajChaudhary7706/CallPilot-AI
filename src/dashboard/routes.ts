import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { PrismaClient } from '@prisma/client';
import { listBusinesses } from '../config/businesses.js';
import type { BusinessStore } from '../tools/store.js';
import { MockBusinessStore } from '../tools/mock-store.js';

export interface DashboardRoutesDeps {
  store: BusinessStore;
  prisma?: PrismaClient;
  nodeEnv: 'development' | 'test' | 'production';
  username: string;
  password?: string;
  tokenSecret?: string;
  staticDir?: string;
}

const LoginSchema = z.object({
  username: z.string().min(1),
  password: z.string().min(1),
});

const TOKEN_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8',
  '.woff2': 'font/woff2',
};

function safeCompare(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) {
    return false;
  }
  return timingSafeEqual(bufA, bufB);
}

function signToken(username: string, secret: string): string {
  const payload = Buffer.from(
    JSON.stringify({ sub: username, exp: Date.now() + TOKEN_TTL_MS }),
    'utf8',
  ).toString('base64url');
  const sig = createHmac('sha256', secret).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

function verifyToken(token: string, secret: string): { sub: string } | null {
  const parts = token.split('.');
  if (parts.length !== 2) {
    return null;
  }
  const [payload, providedSig] = parts;
  if (!payload || !providedSig) {
    return null;
  }
  const expectedSig = createHmac('sha256', secret).update(payload).digest('base64url');
  if (!safeCompare(providedSig, expectedSig)) {
    return null;
  }
  try {
    const decoded = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {
      sub?: string;
      exp?: number;
    };
    if (!decoded.sub || !decoded.exp || decoded.exp < Date.now()) {
      return null;
    }
    return { sub: decoded.sub };
  } catch {
    return null;
  }
}

export async function registerDashboardRoutes(
  app: FastifyInstance,
  deps: DashboardRoutesDeps,
): Promise<void> {
  const secret = deps.tokenSecret ?? randomBytes(32).toString('hex');
  const configuredPassword =
    deps.password ?? (deps.nodeEnv === 'production' ? undefined : 'callpilot-demo');

  function getAuthUser(req: FastifyRequest): { sub: string } | null {
    const header = req.headers.authorization;
    if (!header || !header.startsWith('Bearer ')) {
      return null;
    }
    return verifyToken(header.slice('Bearer '.length).trim(), secret);
  }

  function requireAuth(req: FastifyRequest, reply: FastifyReply): { sub: string } | null {
    const user = getAuthUser(req);
    if (!user) {
      void reply.code(401).send({ error: 'Unauthorized' });
      return null;
    }
    return user;
  }

  // At most 10 login attempts per address in 15 minutes.
  const attempts = new Map<string, { count: number; resetAt: number }>();
  function tooManyAttempts(ip: string): boolean {
    const now = Date.now();
    const entry = attempts.get(ip);
    if (!entry || entry.resetAt < now) {
      attempts.set(ip, { count: 1, resetAt: now + 15 * 60_000 });
      return false;
    }
    entry.count += 1;
    return entry.count > 10;
  }

  app.post('/api/auth/login', async (req, reply) => {
    if (tooManyAttempts(req.ip)) {
      return reply.code(429).send({ error: 'Too many attempts. Try again later.' });
    }
    if (!configuredPassword) {
      return reply.code(503).send({
        error: 'Dashboard login is disabled until DASHBOARD_PASSWORD is configured.',
      });
    }
    const parsed = LoginSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Username and password are required.' });
    }
    const userMatch = safeCompare(parsed.data.username, deps.username);
    const passMatch = safeCompare(parsed.data.password, configuredPassword);
    if (!userMatch || !passMatch) {
      return reply.code(401).send({ error: 'Invalid credentials.' });
    }
    const token = signToken(parsed.data.username, secret);
    return { token, username: parsed.data.username, expiresInMs: TOKEN_TTL_MS };
  });

  app.get('/api/auth/me', async (req, reply) => {
    const user = requireAuth(req, reply);
    if (!user) return;
    return { username: user.sub };
  });

  app.get('/api/businesses', async (req, reply) => {
    const user = requireAuth(req, reply);
    if (!user) return;

    if (deps.prisma) {
      const rows = await deps.prisma.business.findMany({
        include: { services: { orderBy: { price: 'asc' } } },
        orderBy: { name: 'asc' },
      });
      return {
        businesses: rows.map((b) => ({
          id: b.id,
          name: b.name,
          category: b.category,
          phone: b.phone,
          timezone: b.timezone,
          hours: b.hours,
          services: b.services.map((s) => ({
            id: s.id,
            name: s.name,
            durationMinutes: s.duration,
            priceInr: s.price,
          })),
        })),
      };
    }

    return {
      businesses: listBusinesses().map((b) => ({
        id: b.id,
        name: b.name,
        category: b.category,
        phone: b.phone,
        timezone: b.timezone,
        hours: b.hours,
        services: b.services.map((s) => ({
          id: s.id,
          name: s.name,
          durationMinutes: s.durationMinutes,
          priceInr: s.priceInr,
        })),
      })),
    };
  });

  app.get('/api/bookings', async (req, reply) => {
    const user = requireAuth(req, reply);
    if (!user) return;
    const { businessId } = (req.query ?? {}) as { businessId?: string };

    if (deps.prisma) {
      const rows = await deps.prisma.booking.findMany({
        ...(businessId ? { where: { businessId } } : {}),
        include: {
          service: { select: { name: true, duration: true, price: true } },
          business: { select: { name: true } },
        },
        orderBy: { startsAt: 'asc' },
        take: 100,
      });
      return {
        bookings: rows.map((r) => ({
          id: r.id,
          businessId: r.businessId,
          businessName: r.business.name,
          serviceId: r.serviceId,
          serviceName: r.service.name,
          customerName: r.customerName,
          callerPhone: r.callerPhone,
          startsAt: r.startsAt.toISOString(),
          durationMinutes: r.service.duration,
          priceInr: r.service.price,
          status: r.status,
          createdAt: r.createdAt.toISOString(),
        })),
      };
    }

    return { bookings: [] };
  });

  app.get('/api/booking-history', async (req, reply) => {
    const user = requireAuth(req, reply);
    if (!user) return;
    const { businessId } = (req.query ?? {}) as { businessId?: string };

    if (deps.prisma) {
      const rows = await deps.prisma.bookingHistory.findMany({
        ...(businessId ? { where: { businessId } } : {}),
        include: { business: { select: { name: true } } },
        orderBy: { changedAt: 'desc' },
        take: 100,
      });
      return {
        history: rows.map((r) => ({
          id: r.id,
          bookingId: r.bookingId,
          businessId: r.businessId,
          businessName: r.business.name,
          oldBookingData: r.oldBookingData,
          reason: r.reason,
          changedAt: r.changedAt.toISOString(),
        })),
      };
    }

    if (deps.store instanceof MockBusinessStore) {
      const history = deps.store
        .getBookingHistory()
        .filter((h) => !businessId || h.businessId === businessId);
      return { history };
    }

    return { history: [] };
  });

  app.get('/api/calls', async (req, reply) => {
    const user = requireAuth(req, reply);
    if (!user) return;
    const { businessId } = (req.query ?? {}) as { businessId?: string };

    if (deps.prisma) {
      const rows = await deps.prisma.call.findMany({
        ...(businessId ? { where: { businessId } } : {}),
        include: { business: { select: { name: true } } },
        orderBy: { startedAt: 'desc' },
        take: 100,
      });
      return {
        calls: rows.map((r) => ({
          id: r.id,
          twilioCallSid: r.twilioCallSid,
          businessId: r.businessId,
          businessName: r.business.name,
          callerPhone: r.callerPhone,
          language: r.language,
          summary: r.summary,
          startedAt: r.startedAt.toISOString(),
          endedAt: r.endedAt ? r.endedAt.toISOString() : null,
        })),
      };
    }

    return { calls: [] };
  });

  app.get('/api/handoffs', async (req, reply) => {
    const user = requireAuth(req, reply);
    if (!user) return;
    const { businessId } = (req.query ?? {}) as { businessId?: string };

    if (deps.prisma) {
      const rows = await deps.prisma.handoff.findMany({
        ...(businessId ? { where: { call: { businessId } } } : {}),
        include: {
          call: {
            select: {
              twilioCallSid: true,
              businessId: true,
              callerPhone: true,
              business: { select: { name: true } },
            },
          },
        },
        orderBy: { createdAt: 'desc' },
        take: 100,
      });
      return {
        handoffs: rows.map((r) => ({
          id: r.id,
          callSid: r.call.twilioCallSid,
          businessId: r.call.businessId,
          businessName: r.call.business.name,
          callerPhone: r.call.callerPhone,
          reason: r.reason,
          summary: r.summary,
          status: r.status,
          createdAt: r.createdAt.toISOString(),
        })),
      };
    }

    if (deps.store instanceof MockBusinessStore) {
      const handoffs = deps.store
        .getHandoffs()
        .filter((h) => !businessId || h.businessId === businessId);
      return { handoffs };
    }

    return { handoffs: [] };
  });

  app.get('/api/stats', async (req, reply) => {
    if (!requireAuth(req, reply)) return;
    const { businessId } = (req.query ?? {}) as { businessId?: string };
    if (!deps.prisma) {
      return { totalCalls: 0, completedCalls: 0, upcomingBookings: 0, totalBookings: 0, pendingCallbacks: 0 };
    }
    const where = businessId ? { businessId } : {};
    const [totalCalls, completedCalls, upcomingBookings, totalBookings, pendingCallbacks] = await Promise.all([
      deps.prisma.call.count({ where }),
      deps.prisma.call.count({ where: { ...where, endedAt: { not: null } } }),
      deps.prisma.booking.count({ where: { ...where, status: 'confirmed', startsAt: { gt: new Date() } } }),
      deps.prisma.booking.count({ where }),
      deps.prisma.callbackRequest.count({ where: { ...where, status: 'pending' } }),
    ]);
    return { totalCalls, completedCalls, upcomingBookings, totalBookings, pendingCallbacks };
  });

  app.get('/api/callbacks', async (req, reply) => {
    if (!requireAuth(req, reply)) return;
    const { businessId } = (req.query ?? {}) as { businessId?: string };
    if (!deps.prisma) return { callbacks: [] };
    const callbacks = await deps.prisma.callbackRequest.findMany({
      ...(businessId ? { where: { businessId } } : {}),
      include: { business: { select: { name: true } } },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
    return { callbacks: callbacks.map(({ business, ...c }) => ({ ...c, businessName: business.name })) };
  });

  app.get('/api/repairs', async (req, reply) => {
    if (!requireAuth(req, reply)) return;
    const { businessId } = (req.query ?? {}) as { businessId?: string };
    if (!deps.prisma) return { repairs: [] };
    const repairs = await deps.prisma.repairRequest.findMany({
      ...(businessId ? { where: { businessId } } : {}),
      include: { business: { select: { name: true } } },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
    return { repairs: repairs.map(({ business, ...r }) => ({ ...r, businessName: business.name })) };
  });

  /** Validates the body and applies one staff edit. The agent reads these on the next turn. */
  function staffUpdate<T>(
    url: string,
    schema: z.ZodType<T>,
    apply: (prisma: PrismaClient, id: string, data: T) => Promise<{ count: number }>,
  ): void {
    app.patch(url, async (req, reply) => {
      if (!requireAuth(req, reply)) return;
      if (!deps.prisma) return reply.code(503).send({ error: 'Database required.' });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) return reply.code(400).send({ error: 'Invalid values.' });
      const { count } = await apply(deps.prisma, (req.params as { id: string }).id, parsed.data);
      return count ? { ok: true } : reply.code(404).send({ error: 'Not found.' });
    });
  }

  staffUpdate(
    '/api/services/:id',
    z.strictObject({ priceInr: z.number().int().min(0).max(1_000_000) }),
    (prisma, id, data) => prisma.service.updateMany({ where: { id }, data: { price: data.priceInr } }),
  );
  staffUpdate(
    '/api/repairs/:id',
    z.strictObject({ status: z.enum(['received', 'in_progress', 'ready', 'delivered', 'cancelled']) }),
    (prisma, id, data) => prisma.repairRequest.updateMany({ where: { id }, data }),
  );
  staffUpdate(
    '/api/callbacks/:id',
    z.strictObject({ status: z.enum(['pending', 'done']) }),
    (prisma, id, data) => prisma.callbackRequest.updateMany({ where: { id }, data }),
  );

  // Serve built React frontend (`web/dist`) if present — zero extra runtime server needed in prod.
  const staticRoot = path.resolve(deps.staticDir ?? path.join(process.cwd(), 'web', 'dist'));
  if (existsSync(path.join(staticRoot, 'index.html'))) {
    app.get('/', async (_req, reply) => {
      const html = await readFile(path.join(staticRoot, 'index.html'));
      return reply.type('text/html; charset=utf-8').send(html);
    });

    app.get('/assets/*', async (req, reply) => {
      const rawPath = req.url.split('?')[0] ?? '';
      const resolved = path.resolve(staticRoot, `.${rawPath}`);
      if (!resolved.startsWith(staticRoot + path.sep) || !existsSync(resolved)) {
        return reply.code(404).send('Not Found');
      }
      const ext = path.extname(resolved).toLowerCase();
      const contentType = MIME_TYPES[ext] ?? 'application/octet-stream';
      const data = await readFile(resolved);
      return reply.type(contentType).send(data);
    });
  }
}
