-- CreateTable
CREATE TABLE "StationsCache" (
    "key" TEXT NOT NULL,
    "fetchedAt" TIMESTAMP(3) NOT NULL,
    "stations" JSONB NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "StationsCache_pkey" PRIMARY KEY ("key")
);

