-- CreateTable
CREATE TABLE `AiProviderKey` (
    `id` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `provider` VARCHAR(32) NOT NULL,
    `name` VARCHAR(120) NOT NULL,
    `baseUrl` VARCHAR(500) NULL,
    `keyEnc` TEXT NOT NULL,
    `hint` VARCHAR(64) NOT NULL,
    `models` JSON NULL,
    `lastError` TEXT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `AiProviderKey_userId_idx`(`userId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `AiPreference` (
    `userId` VARCHAR(191) NOT NULL,
    `writingModel` VARCHAR(300) NULL,
    `replyModel` VARCHAR(300) NULL,
    `clipModel` VARCHAR(300) NULL,
    `creativity` VARCHAR(16) NOT NULL DEFAULT 'balanced',
    `brandVoice` TEXT NULL,
    `updatedAt` DATETIME(3) NOT NULL,

    PRIMARY KEY (`userId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `ClipJob` (
    `id` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `title` VARCHAR(200) NOT NULL,
    `sourceUrl` TEXT NULL,
    `sourceMediaId` VARCHAR(64) NULL,
    `status` VARCHAR(16) NOT NULL DEFAULT 'QUEUED',
    `progress` INTEGER NOT NULL DEFAULT 0,
    `message` VARCHAR(300) NULL,
    `options` JSON NOT NULL,
    `durationSec` DOUBLE NULL,
    `transcript` JSON NULL,
    `clips` JSON NULL,
    `error` TEXT NULL,
    `workflowRunId` VARCHAR(64) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,
    `finishedAt` DATETIME(3) NULL,

    INDEX `ClipJob_userId_createdAt_idx`(`userId`, `createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `AiProviderKey` ADD CONSTRAINT `AiProviderKey_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `AiPreference` ADD CONSTRAINT `AiPreference_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `ClipJob` ADD CONSTRAINT `ClipJob_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

