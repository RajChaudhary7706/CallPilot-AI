-- AlterTable
ALTER TABLE `businesses` ADD COLUMN `address` VARCHAR(255) NOT NULL DEFAULT '';

-- CreateTable
CREATE TABLE `repair_requests` (
    `id` VARCHAR(64) NOT NULL,
    `business_id` VARCHAR(64) NOT NULL,
    `customer_name` VARCHAR(120) NOT NULL,
    `caller_phone` VARCHAR(24) NOT NULL,
    `device_type` VARCHAR(80) NOT NULL,
    `issue` VARCHAR(500) NOT NULL,
    `status` ENUM('received', 'in_progress', 'ready', 'delivered', 'cancelled') NOT NULL DEFAULT 'received',
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `repair_requests_business_id_caller_phone_idx`(`business_id`, `caller_phone`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `callback_requests` (
    `id` VARCHAR(64) NOT NULL,
    `business_id` VARCHAR(64) NOT NULL,
    `call_sid` VARCHAR(64) NOT NULL,
    `caller_phone` VARCHAR(24) NOT NULL,
    `reason` VARCHAR(255) NOT NULL,
    `preferred_time` VARCHAR(120) NULL,
    `status` ENUM('pending', 'done') NOT NULL DEFAULT 'pending',
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `callback_requests_call_sid_key`(`call_sid`),
    INDEX `callback_requests_business_id_status_idx`(`business_id`, `status`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `repair_requests` ADD CONSTRAINT `repair_requests_business_id_fkey` FOREIGN KEY (`business_id`) REFERENCES `businesses`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `callback_requests` ADD CONSTRAINT `callback_requests_business_id_fkey` FOREIGN KEY (`business_id`) REFERENCES `businesses`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
