-- CreateTable
CREATE TABLE "VideoPreset" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "kind" VARCHAR(16) NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "data" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "VideoPreset_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "VideoPreset_userId_kind_idx" ON "VideoPreset"("userId", "kind");

-- AddForeignKey
ALTER TABLE "VideoPreset" ADD CONSTRAINT "VideoPreset_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
