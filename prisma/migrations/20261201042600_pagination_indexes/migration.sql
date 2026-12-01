-- CreateIndex
CREATE INDEX `ActivityLog_userId_success_createdAt_idx` ON `ActivityLog`(`userId`, `success`, `createdAt`);

-- CreateIndex
CREATE INDEX `ActivityLog_accountId_createdAt_idx` ON `ActivityLog`(`accountId`, `createdAt`);

-- CreateIndex
CREATE INDEX `Post_userId_createdAt_idx` ON `Post`(`userId`, `createdAt`);

-- CreateIndex
CREATE INDEX `Post_userId_scheduledAt_idx` ON `Post`(`userId`, `scheduledAt`);

-- CreateIndex
CREATE INDEX `Post_userId_publishedAt_idx` ON `Post`(`userId`, `publishedAt`);

-- CreateIndex
CREATE INDEX `Post_accountId_createdAt_idx` ON `Post`(`accountId`, `createdAt`);

-- CreateIndex
CREATE INDEX `Post_batchId_idx` ON `Post`(`batchId`);

-- CreateIndex
CREATE INDEX `SocialAccount_userId_brandId_idx` ON `SocialAccount`(`userId`, `brandId`);

-- CreateIndex
CREATE INDEX `SocialAccount_userId_status_idx` ON `SocialAccount`(`userId`, `status`);

-- CreateIndex
CREATE INDEX `User_createdAt_idx` ON `User`(`createdAt`);
