-- AlterTable
ALTER TABLE `calls` ADD COLUMN `insight` VARCHAR(400) NULL,
    ADD COLUMN `rating` INTEGER NULL;

-- CreateTable
CREATE TABLE `waitlist` (
    `id` VARCHAR(64) NOT NULL,
    `business_id` VARCHAR(64) NOT NULL,
    `service_id` VARCHAR(64) NOT NULL,
    `customer_name` VARCHAR(120) NOT NULL,
    `caller_phone` VARCHAR(24) NOT NULL,
    `date` VARCHAR(10) NOT NULL,
    `status` ENUM('waiting', 'offered', 'booked') NOT NULL DEFAULT 'waiting',
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `waitlist_business_id_date_status_idx`(`business_id`, `date`, `status`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `waitlist` ADD CONSTRAINT `waitlist_business_id_fkey` FOREIGN KEY (`business_id`) REFERENCES `businesses`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
