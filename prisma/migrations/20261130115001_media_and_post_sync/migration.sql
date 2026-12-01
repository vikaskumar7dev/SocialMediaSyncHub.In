-- AlterTable
ALTER TABLE `Post` ADD COLUMN `lastCheckedAt` DATETIME(3) NULL,
    ADD COLUMN `mediaId` VARCHAR(191) NULL,
    ADD COLUMN `removedAt` DATETIME(3) NULL,
    MODIFY `status` ENUM('DRAFT', 'SCHEDULED', 'PUBLISHING', 'PUBLISHED', 'FAILED', 'CANCELLED', 'REMOVED') NOT NULL DEFAULT 'DRAFT';

-- CreateTable
CREATE TABLE `Media` (
    `id` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `kind` ENUM('IMAGE', 'VIDEO') NOT NULL,
    `mime` VARCHAR(64) NOT NULL,
    `ext` VARCHAR(8) NOT NULL,
    `size` INTEGER NOT NULL,
    `width` INTEGER NULL,
    `height` INTEGER NULL,
    `duration` DOUBLE NULL,
    `originalName` VARCHAR(255) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `Media_userId_createdAt_idx`(`userId`, `createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateIndex
CREATE INDEX `Post_status_lastCheckedAt_idx` ON `Post`(`status`, `lastCheckedAt`);

-- AddForeignKey
ALTER TABLE `Post` ADD CONSTRAINT `Post_mediaId_fkey` FOREIGN KEY (`mediaId`) REFERENCES `Media`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Media` ADD CONSTRAINT `Media_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
