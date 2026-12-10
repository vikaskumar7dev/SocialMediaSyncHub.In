-- CreateTable
CREATE TABLE `ModelHealth` (
    `id` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `kind` VARCHAR(8) NOT NULL,
    `ref` VARCHAR(300) NOT NULL,
    `successes` INTEGER NOT NULL DEFAULT 0,
    `failures` INTEGER NOT NULL DEFAULT 0,
    `streak` INTEGER NOT NULL DEFAULT 0,
    `avgMs` INTEGER NULL,
    `lastError` VARCHAR(300) NULL,
    `lastOkAt` DATETIME(3) NULL,
    `lastFailAt` DATETIME(3) NULL,
    `cooldownUntil` DATETIME(3) NULL,
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `ModelHealth_userId_kind_ref_key`(`userId`, `kind`, `ref`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `ModelHealth` ADD CONSTRAINT `ModelHealth_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
