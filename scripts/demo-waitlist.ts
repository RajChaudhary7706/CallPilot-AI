/**
 * Sets up the waitlist demo: another customer holds tomorrow 5 PM at the salon and your
 * phone is waiting for it. Cancel that booking on the dashboard and your phone rings.
 *
 *   npm run demo-waitlist
 */
import 'dotenv/config';
import { PrismaClient } from '@prisma/client';
import { PrismaBusinessStore } from '../src/db/prisma-business-store.js';
import { addDays, formatDateInTimezone, getDayOfWeek } from '../src/utils/time.js';

const phone = process.argv[2] ?? process.env['SALON_STAFF_PHONE'];
if (!phone) throw new Error('Set SALON_STAFF_PHONE or pass your phone number');

const db = new PrismaClient();
const store = new PrismaBusinessStore(db);
let date = addDays(formatDateInTimezone(new Date()), 1);
if (getDayOfWeek(date) === 'sunday') date = addDays(date, 1);

try {
  await store.createBooking({
    businessId: 'style-studio',
    serviceId: 'svc-haircut',
    customerName: 'Demo Customer',
    callerPhone: '+919000000000',
    date,
    time: '17:00',
  });
  await store.addToWaitlist({
    businessId: 'style-studio',
    serviceId: 'svc-haircut',
    customerName: 'आप',
    callerPhone: phone,
    date,
  });
  console.log(`Ready. On the dashboard, cancel "Demo Customer" on ${date} at 17:00.`);
} finally {
  await db.$disconnect();
}
