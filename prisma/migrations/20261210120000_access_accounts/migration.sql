-- AlterTable
ALTER TABLE "BillingCustomer" ADD COLUMN     "brandId" TEXT,
ADD COLUMN     "companyId" TEXT;

-- CreateTable
CREATE TABLE "AccessUser" (
    "id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "admin" BOOLEAN NOT NULL DEFAULT false,
    "companyIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "brandIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "modules" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "expiresAt" TIMESTAMP(3),
    "disabledAt" TIMESTAMP(3),
    "activatedAt" TIMESTAMP(3),
    "sessionVersion" INTEGER NOT NULL DEFAULT 0,
    "challengeHash" TEXT,
    "challengeUntil" TIMESTAMP(3),
    "challengeSentAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AccessUser_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "AccessUser_email_key" ON "AccessUser"("email");

-- CreateIndex
CREATE INDEX "BillingCustomer_companyId_workspaceId_idx" ON "BillingCustomer"("companyId", "workspaceId");

-- CreateIndex
CREATE INDEX "BillingCustomer_brandId_workspaceId_idx" ON "BillingCustomer"("brandId", "workspaceId");

-- AddForeignKey
ALTER TABLE "BillingCustomer" ADD CONSTRAINT "BillingCustomer_companyId_workspaceId_fkey" FOREIGN KEY ("companyId", "workspaceId") REFERENCES "BillingCompany"("id", "workspaceId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BillingCustomer" ADD CONSTRAINT "BillingCustomer_brandId_workspaceId_fkey" FOREIGN KEY ("brandId", "workspaceId") REFERENCES "Brand"("id", "workspaceId") ON DELETE RESTRICT ON UPDATE CASCADE;
