-- CreateTable
CREATE TABLE "instruments" (
    "symbol" VARCHAR(32) NOT NULL,
    "name" VARCHAR(128) NOT NULL,
    "sector" VARCHAR(64) NOT NULL,

    CONSTRAINT "instruments_pkey" PRIMARY KEY ("symbol")
);

-- CreateTable
CREATE TABLE "daily_prices" (
    "id" SERIAL NOT NULL,
    "symbol" VARCHAR(32) NOT NULL,
    "date" DATE NOT NULL,
    "open" DECIMAL(14,4) NOT NULL,
    "high" DECIMAL(14,4) NOT NULL,
    "low" DECIMAL(14,4) NOT NULL,
    "close" DECIMAL(14,4) NOT NULL,
    "volume" INTEGER NOT NULL,

    CONSTRAINT "daily_prices_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "daily_prices_positive_prices_chk" CHECK ("open" > 0 AND "high" > 0 AND "low" > 0 AND "close" > 0),
    CONSTRAINT "daily_prices_non_negative_volume_chk" CHECK ("volume" >= 0),
    CONSTRAINT "daily_prices_ohlc_chk" CHECK (
        "low" <= "high"
        AND "open" >= "low" AND "open" <= "high"
        AND "close" >= "low" AND "close" <= "high"
    )
);

-- CreateTable
CREATE TABLE "watchlist" (
    "symbol" VARCHAR(32) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "watchlist_pkey" PRIMARY KEY ("symbol")
);

-- CreateIndex
CREATE INDEX "daily_prices_date_idx" ON "daily_prices"("date");

-- CreateIndex
CREATE INDEX "daily_prices_symbol_date_idx" ON "daily_prices"("symbol", "date" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "daily_prices_symbol_date_key" ON "daily_prices"("symbol", "date");

-- AddForeignKey
ALTER TABLE "daily_prices" ADD CONSTRAINT "daily_prices_symbol_fkey" FOREIGN KEY ("symbol") REFERENCES "instruments"("symbol") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "watchlist" ADD CONSTRAINT "watchlist_symbol_fkey" FOREIGN KEY ("symbol") REFERENCES "instruments"("symbol") ON DELETE CASCADE ON UPDATE CASCADE;
