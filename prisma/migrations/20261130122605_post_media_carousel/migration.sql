-- CreateTable
CREATE TABLE `PostMedia` (
    `postId` VARCHAR(191) NOT NULL,
    `mediaId` VARCHAR(191) NOT NULL,
    `position` INTEGER NOT NULL,
    INDEX `PostMedia_mediaId_idx`(`mediaId`),
    PRIMARY KEY (`postId`, `position`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- Keep existing single-media attachments as position 0
INSERT INTO `PostMedia` (`postId`, `mediaId`, `position`)
SELECT `id`, `mediaId`, 0 FROM `Post` WHERE `mediaId` IS NOT NULL;

-- DropForeignKey
ALTER TABLE `Post` DROP FOREIGN KEY `Post_mediaId_fkey`;
-- DropIndex
DROP INDEX `Post_mediaId_fkey` ON `Post`;
-- AlterTable
ALTER TABLE `Post` DROP COLUMN `mediaId`;

-- AddForeignKey
ALTER TABLE `PostMedia` ADD CONSTRAINT `PostMedia_postId_fkey` FOREIGN KEY (`postId`) REFERENCES `Post`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `PostMedia` ADD CONSTRAINT `PostMedia_mediaId_fkey` FOREIGN KEY (`mediaId`) REFERENCES `Media`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
