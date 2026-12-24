-- CreateTable
CREATE TABLE `businesses` (
    `id` VARCHAR(64) NOT NULL,
    `name` VARCHAR(120) NOT NULL,
    `category` VARCHAR(64) NOT NULL,
    `phone` VARCHAR(24) NOT NULL,
    `staff_phone` VARCHAR(24) NOT NULL,
    `timezone` VARCHAR(64) NOT NULL DEFAULT 'Asia/Kolkata',
    `hours` JSON NOT NULL,
    `faq` JSON NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `businesses_phone_key`(`phone`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `services` (
    `id` VARCHAR(64) NOT NULL,
    `business_id` VARCHAR(64) NOT NULL,
    `name` VARCHAR(120) NOT NULL,
    `aliases` JSON NOT NULL,
    `duration` INTEGER NOT NULL,
    `price` INTEGER NOT NULL,

    INDEX `services_business_id_idx`(`business_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `bookings` (
    `id` VARCHAR(64) NOT NULL,
    `business_id` VARCHAR(64) NOT NULL,
    `service_id` VARCHAR(64) NOT NULL,
    `customer_name` VARCHAR(120) NOT NULL,
    `caller_phone` VARCHAR(24) NOT NULL,
    `starts_at` DATETIME(3) NOT NULL,
    `slot_lock_key` VARCHAR(128) NULL,
    `status` ENUM('confirmed', 'cancelled') NOT NULL DEFAULT 'confirmed',
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `bookings_slot_lock_key_key`(`slot_lock_key`),
    INDEX `bookings_business_id_starts_at_idx`(`business_id`, `starts_at`),
    INDEX `bookings_business_id_caller_phone_idx`(`business_id`, `caller_phone`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `booking_history` (
    `id` VARCHAR(64) NOT NULL,
    `booking_id` VARCHAR(64) NOT NULL,
    `business_id` VARCHAR(64) NOT NULL,
    `old_booking_data` JSON NOT NULL,
    `reason` ENUM('cancelled', 'rescheduled') NOT NULL,
    `changed_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `booking_history_booking_id_idx`(`booking_id`),
    INDEX `booking_history_business_id_idx`(`business_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `calls` (
    `id` VARCHAR(64) NOT NULL,
    `twilio_call_sid` VARCHAR(64) NOT NULL,
    `business_id` VARCHAR(64) NOT NULL,
    `caller_phone` VARCHAR(24) NULL,
    `language` VARCHAR(16) NOT NULL DEFAULT 'hinglish',
    `summary` TEXT NULL,
    `started_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `ended_at` DATETIME(3) NULL,

    UNIQUE INDEX `calls_twilio_call_sid_key`(`twilio_call_sid`),
    INDEX `calls_business_id_started_at_idx`(`business_id`, `started_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `handoffs` (
    `id` VARCHAR(64) NOT NULL,
    `call_id` VARCHAR(64) NOT NULL,
    `reason` VARCHAR(255) NOT NULL,
    `summary` TEXT NOT NULL,
    `status` ENUM('requested', 'transferred', 'callback_saved') NOT NULL DEFAULT 'requested',
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `handoffs_call_id_idx`(`call_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `services` ADD CONSTRAINT `services_business_id_fkey` FOREIGN KEY (`business_id`) REFERENCES `businesses`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `bookings` ADD CONSTRAINT `bookings_business_id_fkey` FOREIGN KEY (`business_id`) REFERENCES `businesses`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `bookings` ADD CONSTRAINT `bookings_service_id_fkey` FOREIGN KEY (`service_id`) REFERENCES `services`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `booking_history` ADD CONSTRAINT `booking_history_booking_id_fkey` FOREIGN KEY (`booking_id`) REFERENCES `bookings`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `booking_history` ADD CONSTRAINT `booking_history_business_id_fkey` FOREIGN KEY (`business_id`) REFERENCES `businesses`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `calls` ADD CONSTRAINT `calls_business_id_fkey` FOREIGN KEY (`business_id`) REFERENCES `businesses`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `handoffs` ADD CONSTRAINT `handoffs_call_id_fkey` FOREIGN KEY (`call_id`) REFERENCES `calls`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
