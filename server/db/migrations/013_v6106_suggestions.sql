-- Migration 013: v6.10.6 eight-suggestions improvements (indexes only, no data change)
CREATE INDEX IF NOT EXISTS idx_v6106_customers_phone ON customers(phone);
CREATE INDEX IF NOT EXISTS idx_v6106_customers_whatsapp ON customers(whatsapp);
CREATE INDEX IF NOT EXISTS idx_v6106_suppliers_phone ON suppliers(phone);
CREATE INDEX IF NOT EXISTS idx_v6106_products_barcode ON products(barcode);
CREATE INDEX IF NOT EXISTS idx_v6106_wa_provider_msg ON whatsapp_notifications(provider_message_id);
