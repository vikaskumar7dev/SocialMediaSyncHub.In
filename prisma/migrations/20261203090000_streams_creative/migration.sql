-- AlterTable
ALTER TABLE `AiPreference` ADD COLUMN `imageModel` VARCHAR(300) NULL,
    ADD COLUMN `voiceModel` VARCHAR(300) NULL,
    ADD COLUMN `voiceName` VARCHAR(40) NULL;

-- CreateTable
CREATE TABLE `StreamChannel` (
    `id` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `platform` VARCHAR(16) NOT NULL,
    `externalId` VARCHAR(100) NOT NULL,
    `name` VARCHAR(200) NOT NULL,
    `handle` VARCHAR(100) NULL,
    `pictureUrl` TEXT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `StreamChannel_userId_platform_externalId_key`(`userId`, `platform`, `externalId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `CreativeJob` (
    `id` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `type` VARCHAR(16) NOT NULL,
    `title` VARCHAR(200) NOT NULL,
    `status` VARCHAR(16) NOT NULL DEFAULT 'QUEUED',
    `progress` INTEGER NOT NULL DEFAULT 0,
    `message` VARCHAR(300) NULL,
    `input` JSON NOT NULL,
    `output` JSON NULL,
    `error` TEXT NULL,
    `workflowRunId` VARCHAR(64) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,
    `finishedAt` DATETIME(3) NULL,

    INDEX `CreativeJob_userId_createdAt_idx`(`userId`, `createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `StreamChannel` ADD CONSTRAINT `StreamChannel_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `CreativeJob` ADD CONSTRAINT `CreativeJob_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

