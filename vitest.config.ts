import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    env: { SALON_STAFF_PHONE: '+919800000001', SALON_PHONE_NUMBER: '+911100000001', REPAIR_PHONE_NUMBER: '+911100000002' },
    include: ['tests/**/*.test.ts'],
    restoreMocks: true,
    clearMocks: true,
  },
});
