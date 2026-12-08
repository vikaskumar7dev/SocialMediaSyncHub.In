-- AlterTable
ALTER TABLE "AiPreference" ADD COLUMN     "imageModel" VARCHAR(300),
ADD COLUMN     "voiceModel" VARCHAR(300),
ADD COLUMN     "voiceName" VARCHAR(40);

-- CreateTable
CREATE TABLE "StreamChannel" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "platform" VARCHAR(16) NOT NULL,
    "externalId" VARCHAR(100) NOT NULL,
    "name" VARCHAR(200) NOT NULL,
    "handle" VARCHAR(100),
    "pictureUrl" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StreamChannel_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CreativeJob" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "type" VARCHAR(16) NOT NULL,
    "title" VARCHAR(200) NOT NULL,
    "status" VARCHAR(16) NOT NULL DEFAULT 'QUEUED',
    "progress" INTEGER NOT NULL DEFAULT 0,
    "message" VARCHAR(300),
    "input" JSONB NOT NULL,
    "output" JSONB,
    "error" TEXT,
    "workflowRunId" VARCHAR(64),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "finishedAt" TIMESTAMP(3),

    CONSTRAINT "CreativeJob_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "StreamChannel_userId_platform_externalId_key" ON "StreamChannel"("userId", "platform", "externalId");

-- CreateIndex
CREATE INDEX "CreativeJob_userId_createdAt_idx" ON "CreativeJob"("userId", "createdAt");

-- AddForeignKey
ALTER TABLE "StreamChannel" ADD CONSTRAINT "StreamChannel_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CreativeJob" ADD CONSTRAINT "CreativeJob_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

