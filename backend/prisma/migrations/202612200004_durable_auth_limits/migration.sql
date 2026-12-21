CREATE TABLE "RateLimitBucket" (
 "key" VARCHAR(120) NOT NULL,
 "hits" INTEGER NOT NULL DEFAULT 0,
 "resetAt" TIMESTAMPTZ(3) NOT NULL,
 CONSTRAINT "RateLimitBucket_pkey" PRIMARY KEY ("key"),
 CONSTRAINT "RateLimitBucket_hits_nonnegative" CHECK (hits >= 0)
);
CREATE INDEX "RateLimitBucket_resetAt_idx" ON "RateLimitBucket" ("resetAt");
