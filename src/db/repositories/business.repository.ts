import type { PrismaClient } from '@prisma/client';
import type { BusinessConfig, BusinessFaq, BusinessHours, ServiceDefinition } from '../../types/business.js';

function mapBusinessRow(row: {
  id: string;
  name: string;
  category: string;
  phone: string;
  staffPhone: string;
  timezone: string;
  address: string;
  hours: unknown;
  faq: unknown;
  services: Array<{
    id: string;
    businessId: string;
    name: string;
    aliases: unknown;
    duration: number;
    price: number;
  }>;
}): BusinessConfig {
  return {
    id: row.id,
    name: row.name,
    category: row.category,
    phone: row.phone,
    staffPhone: row.staffPhone,
    timezone: row.timezone,
    address: row.address,
    hours: (row.hours ?? {}) as BusinessHours,
    faqs: Array.isArray(row.faq) ? (row.faq as BusinessFaq[]) : [],
    services: row.services.map(
      (s): ServiceDefinition => ({
        id: s.id,
        businessId: s.businessId,
        name: s.name,
        aliases: Array.isArray(s.aliases) ? (s.aliases as string[]) : [],
        durationMinutes: s.duration,
        priceInr: s.price,
      }),
    ),
  };
}

export class BusinessRepository {
  constructor(private readonly prisma: PrismaClient) {}

  public async findById(businessId: string): Promise<BusinessConfig | null> {
    const row = await this.prisma.business.findUnique({
      where: { id: businessId },
      include: { services: true },
    });
    return row ? mapBusinessRow(row) : null;
  }

  public async findByPhone(phone: string): Promise<BusinessConfig | null> {
    const row = await this.prisma.business.findUnique({
      where: { phone },
      include: { services: true },
    });
    return row ? mapBusinessRow(row) : null;
  }

  public async listAll(): Promise<BusinessConfig[]> {
    const rows = await this.prisma.business.findMany({
      include: { services: true },
      orderBy: { name: 'asc' },
    });
    return rows.map(mapBusinessRow);
  }

  public async getServices(businessId: string): Promise<ServiceDefinition[]> {
    const rows = await this.prisma.service.findMany({
      where: { businessId },
      orderBy: { price: 'asc' },
    });
    return rows.map((s) => ({
      id: s.id,
      businessId: s.businessId,
      name: s.name,
      aliases: Array.isArray(s.aliases) ? (s.aliases as string[]) : [],
      durationMinutes: s.duration,
      priceInr: s.price,
    }));
  }

  public async findService(businessId: string, serviceId: string): Promise<ServiceDefinition | null> {
    const row = await this.prisma.service.findFirst({
      where: { id: serviceId, businessId },
    });
    if (!row) return null;
    return {
      id: row.id,
      businessId: row.businessId,
      name: row.name,
      aliases: Array.isArray(row.aliases) ? (row.aliases as string[]) : [],
      durationMinutes: row.duration,
      priceInr: row.price,
    };
  }
}
