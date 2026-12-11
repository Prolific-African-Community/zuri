ALTER TABLE "AccessUser"
  ADD COLUMN "passwordHash" TEXT,
  ADD COLUMN "passwordAttempts" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "passwordWindowEnd" TIMESTAMP(3);
