import { PrismaClient } from '@prisma/client';
import { BUSINESSES } from '../src/config/businesses.js';

const prisma = new PrismaClient();

async function main(): Promise<void> {
  console.log('Seeding businesses and services...');

  for (const biz of BUSINESSES) {
    await prisma.business.upsert({
      where: { id: biz.id },
      update: {
        name: biz.name,
        category: biz.category,
        phone: biz.phone,
        staffPhone: biz.staffPhone,
        timezone: biz.timezone,
        address: biz.address,
        hours: biz.hours as unknown as object,
        faq: biz.faqs as unknown as object,
      },
      create: {
        id: biz.id,
        name: biz.name,
        category: biz.category,
        phone: biz.phone,
        staffPhone: biz.staffPhone,
        timezone: biz.timezone,
        address: biz.address,
        hours: biz.hours as unknown as object,
        faq: biz.faqs as unknown as object,
      },
    });

    for (const svc of biz.services) {
      await prisma.service.upsert({
        where: { id: svc.id },
        update: {
          businessId: biz.id,
          name: svc.name,
          aliases: svc.aliases,
          duration: svc.durationMinutes,
          price: svc.priceInr,
        },
        create: {
          id: svc.id,
          businessId: biz.id,
          name: svc.name,
          aliases: svc.aliases,
          duration: svc.durationMinutes,
          price: svc.priceInr,
        },
      });
    }
  }

  console.log(`Seeded ${BUSINESSES.length} businesses successfully.`);
}

main()
  .catch((err) => {
    console.error('Seed failed:', err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
