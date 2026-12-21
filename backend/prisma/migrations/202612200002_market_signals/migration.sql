-- CreateEnum
CREATE TYPE "ResearchKind" AS ENUM ('GENERAL', 'LATEST_LAUNCHES', 'UPCOMING_PRODUCTS', 'COMPETITOR_RESEARCH');

-- CreateEnum
CREATE TYPE "LaunchStatus" AS ENUM ('UNCONFIRMED', 'ANNOUNCED', 'UPCOMING', 'RELEASED');

-- AlterTable
ALTER TABLE "ResearchRun" ADD COLUMN     "kind" "ResearchKind" NOT NULL DEFAULT 'GENERAL';

-- AlterTable
ALTER TABLE "AlertRule" ADD COLUMN     "region" VARCHAR(60);

-- CreateTable
CREATE TABLE "MarketLaunch" (
    "id" UUID NOT NULL,
    "sourceId" UUID NOT NULL,
    "categoryId" UUID,
    "name" VARCHAR(150) NOT NULL,
    "brandName" VARCHAR(100) NOT NULL,
    "model" VARCHAR(100) NOT NULL,
    "region" VARCHAR(60) NOT NULL,
    "status" "LaunchStatus" NOT NULL DEFAULT 'UNCONFIRMED',
    "announcedAt" TIMESTAMP(3),
    "releaseDate" TIMESTAMP(3),
    "evidenceUrl" TEXT NOT NULL,
    "provenance" VARCHAR(40) NOT NULL DEFAULT 'MANUAL_IMPORT',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MarketLaunch_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DemandSignal" (
    "id" UUID NOT NULL,
    "sourceId" UUID NOT NULL,
    "categoryId" UUID,
    "term" VARCHAR(150) NOT NULL,
    "region" VARCHAR(60) NOT NULL,
    "normalizationKey" VARCHAR(100) NOT NULL,
    "indexValue" DECIMAL(7,3) NOT NULL,
    "periodStart" TIMESTAMP(3) NOT NULL,
    "periodEnd" TIMESTAMP(3) NOT NULL,
    "observedAt" TIMESTAMP(3) NOT NULL,
    "evidenceUrl" TEXT NOT NULL,
    "provenance" VARCHAR(40) NOT NULL DEFAULT 'MANUAL_IMPORT',

    CONSTRAINT "DemandSignal_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "MarketLaunch_status_releaseDate_idx" ON "MarketLaunch"("status", "releaseDate");

-- CreateIndex
CREATE INDEX "MarketLaunch_region_createdAt_idx" ON "MarketLaunch"("region", "createdAt");

-- CreateIndex
CREATE INDEX "DemandSignal_term_region_periodStart_idx" ON "DemandSignal"("term", "region", "periodStart");

-- CreateIndex
CREATE UNIQUE INDEX "DemandSignal_sourceId_term_region_periodStart_periodEnd_key" ON "DemandSignal"("sourceId", "term", "region", "periodStart", "periodEnd");

-- AddForeignKey
ALTER TABLE "MarketLaunch" ADD CONSTRAINT "MarketLaunch_sourceId_fkey" FOREIGN KEY ("sourceId") REFERENCES "MarketSource"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MarketLaunch" ADD CONSTRAINT "MarketLaunch_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "Category"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DemandSignal" ADD CONSTRAINT "DemandSignal_sourceId_fkey" FOREIGN KEY ("sourceId") REFERENCES "MarketSource"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DemandSignal" ADD CONSTRAINT "DemandSignal_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "Category"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


ALTER TABLE "DemandSignal" ADD CONSTRAINT "DemandSignal_valid_index" CHECK ("indexValue" BETWEEN 0 AND 100 AND "periodStart" < "periodEnd");
CREATE TRIGGER "MarketObservation_immutable" BEFORE UPDATE OR DELETE ON "MarketObservation" FOR EACH ROW EXECUTE FUNCTION "brandmart_immutable_record"();
CREATE TRIGGER "ResearchEvidence_immutable" BEFORE UPDATE OR DELETE ON "ResearchEvidence" FOR EACH ROW EXECUTE FUNCTION "brandmart_immutable_record"();
CREATE TRIGGER "DemandSignal_immutable" BEFORE UPDATE OR DELETE ON "DemandSignal" FOR EACH ROW EXECUTE FUNCTION "brandmart_immutable_record"();
