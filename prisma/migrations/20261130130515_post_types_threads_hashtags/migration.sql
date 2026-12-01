-- AlterTable
ALTER TABLE `MetaConnection` ADD COLUMN `kind` ENUM('FACEBOOK', 'THREADS') NOT NULL DEFAULT 'FACEBOOK';

-- AlterTable
ALTER TABLE `Post` ADD COLUMN `options` JSON NULL,
    ADD COLUMN `postType` ENUM('FEED', 'REEL', 'STORY') NOT NULL DEFAULT 'FEED';

-- AlterTable
ALTER TABLE `SocialAccount` MODIFY `platform` ENUM('FACEBOOK', 'INSTAGRAM', 'THREADS') NOT NULL;

-- CreateTable
CREATE TABLE `HashtagSet` (
    `id` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `name` VARCHAR(60) NOT NULL,
    `tags` TEXT NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `HashtagSet_userId_name_key`(`userId`, `name`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `HashtagSet` ADD CONSTRAINT `HashtagSet_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
