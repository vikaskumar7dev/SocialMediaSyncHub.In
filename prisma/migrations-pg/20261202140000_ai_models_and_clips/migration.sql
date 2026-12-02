-- CreateTable
CREATE TABLE "AiProviderKey" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "provider" VARCHAR(32) NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "baseUrl" VARCHAR(500),
    "keyEnc" TEXT NOT NULL,
    "hint" VARCHAR(64) NOT NULL,
    "models" JSONB,
    "lastError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AiProviderKey_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AiPreference" (
    "userId" TEXT NOT NULL,
    "writingModel" VARCHAR(300),
    "replyModel" VARCHAR(300),
    "clipModel" VARCHAR(300),
    "creativity" VARCHAR(16) NOT NULL DEFAULT 'balanced',
    "brandVoice" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AiPreference_pkey" PRIMARY KEY ("userId")
);

-- CreateTable
CREATE TABLE "ClipJob" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "title" VARCHAR(200) NOT NULL,
    "sourceUrl" TEXT,
    "sourceMediaId" VARCHAR(64),
    "status" VARCHAR(16) NOT NULL DEFAULT 'QUEUED',
    "progress" INTEGER NOT NULL DEFAULT 0,
    "message" VARCHAR(300),
    "options" JSONB NOT NULL,
    "durationSec" DOUBLE PRECISION,
    "transcript" JSONB,
    "clips" JSONB,
    "error" TEXT,
    "workflowRunId" VARCHAR(64),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "finishedAt" TIMESTAMP(3),

    CONSTRAINT "ClipJob_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "AiProviderKey_userId_idx" ON "AiProviderKey"("userId");

-- CreateIndex
CREATE INDEX "ClipJob_userId_createdAt_idx" ON "ClipJob"("userId", "createdAt");

-- AddForeignKey
ALTER TABLE "AiProviderKey" ADD CONSTRAINT "AiProviderKey_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiPreference" ADD CONSTRAINT "AiPreference_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ClipJob" ADD CONSTRAINT "ClipJob_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

