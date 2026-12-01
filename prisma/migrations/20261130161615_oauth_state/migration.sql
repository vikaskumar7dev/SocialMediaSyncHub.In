-- CreateTable
CREATE TABLE `OAuthState` (
    `id` VARCHAR(191) NOT NULL,
    `stateHash` VARCHAR(64) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `provider` VARCHAR(20) NOT NULL,
    `expiresAt` DATETIME(3) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `OAuthState_stateHash_key`(`stateHash`),
    INDEX `OAuthState_expiresAt_idx`(`expiresAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
