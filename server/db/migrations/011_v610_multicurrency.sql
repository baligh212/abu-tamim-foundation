-- Migration 011: v6.10.0 multi-currency price book (YER/SAR/USD, never mixed)
CREATE TABLE IF NOT EXISTS product_prices (
  product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  currency TEXT NOT NULL CHECK (currency IN ('SAR','YER','USD')),
  retail_price NUMERIC NOT NULL DEFAULT 0 CHECK (retail_price >= 0),
  wholesale_price NUMERIC NOT NULL DEFAULT 0 CHECK (wholesale_price >= 0),
  cost_price NUMERIC NOT NULL DEFAULT 0 CHECK (cost_price >= 0),
  updated_by TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL,
  PRIMARY KEY (product_id, currency)
);
CREATE INDEX IF NOT EXISTS idx_product_prices_currency ON product_prices(currency);
-- Backfill each product's existing single-currency price into the price book.
INSERT INTO product_prices (product_id,currency,retail_price,wholesale_price,cost_price,updated_by,updated_at)
SELECT id, price_currency, retail_price, wholesale_price, cost_price, 'system', updated_at FROM products WHERE 1=1
ON CONFLICT (product_id, currency) DO NOTHING;
