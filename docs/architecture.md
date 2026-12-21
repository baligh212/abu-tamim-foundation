# المعمارية التأسيسية لمنظومة متجر أبوتميم (`abu-tamim-foundation` v6.9.0)

## القواعد الهندسية الثابتة
- **أسلوب Modular Monolith:** وحدات مجال مستقلة داخل `server/modules/` بلا أي ازدواجية ولا ملفات مرقّمة بالإصدارات، مع التزام بسقف أقل من **500 سطر** لكل ملف شيفرة.
- **العملة الأساسية الافتراضية:** الريال السعودي (`SAR`) مع تثبيت السعر التاريخي (`fx_rate_at_txn`, `base_currency`, `base_amount`) ومنع ازدواج القيود (`source_ref`).
- **العزل الصارم للفروع:** كل موظف يرتبط إلزامياً بفرع واحد (`abutamim` أو `galaxy` أو `trading`). المدير العام فقط يرى جميع الفروع ومقارنتها وترحيل البيانات ونشر إصدارات Android.
- **فصل أدوار مركز الخدمة:** `service_advisor` (الاستقبال)، `repair_technician` (الهاردوير)، `software_technician` (البرمجة والسوفتوير) إلى جانب `branch_manager`، `sales`، `cashier`، `warehouse`، و`super_admin`.
- **الأمان والتدقيق:** سياسات RLS كاملة على PostgreSQL/Supabase (**72 جدولاً** بما يشمل `schema_migrations`)، تحقق بصمة **`SHA-256`** للترحيلات المطبّقة مسبقاً، جلسات 7 أيام (`Bearer` + خيار `HttpOnly; SameSite=Lax Cookie`)، `2FA (TOTP)`، قفل بعد 5 محاولات، و`audit_logs` مع فلاتر متقدمة وتصدير CSV.

## خريطة الوحدات والترحيلات (001–008)
- **001 — النواة التأسيسية (`001_core_foundation.sql`):** `/api/v1/auth`, `/api/v1/branches`, `/api/v1/staff`, `/api/v1/settings`, `/api/v1/audit`.
- **002 — المخزون والـ IMEI (`002_inventory_imei.sql`):** `/api/v1/inventory`, `/api/v1/imei`, `/api/v1/purchases`, `/api/v1/transfers`, `/api/v1/stocktakes`.
- **003 — نقطة البيع (`003_pos_sales.sql`):** `/api/v1/shifts`, `/api/v1/pos`, `/api/v1/installments`, `/api/v1/returns`, `/api/v1/warranties`.
- **004 — الصيانة والبرمجة وCRM (`004_repairs_crm.sql`):** `/api/v1/repairs` (مقسّمة إلى `repairs.service.js` + `repairs-ops.service.js` + `quotes-abandoned.service.js`) و`/api/v1/crm`.
- **005 — المحاسبة والتقارير (`005_accounting_reports.sql`):** `/api/v1/accounting` و`/api/v1/reports` (الأرباح اليومية/الشهرية، التحليلات المتقدمة، كشوف الحساب، `Z-Report`).
- **006 — المتجر العام والمزامنة وAndroid (`006_storefront_sync_ai.sql`):** `/api/v1/storefront` + `/store` (SEO `JSON-LD` + صور المنتجات + روابط التواصل)، `/api/v1/sync` (ترقيم `cursor` + 14 عملية أوفلاين)، `/api/v1/ai`, `/api/v1/mobile` (تفرّد `(app_id, version_code)` لكل من `android/` و`android-customers/`)، `/api/v1/migration`.
- **007 — ترقيات v6.8.0 (`007_v680_platform_upgrades.sql`):** `/api/v1/backups` (`backup_snapshots`)، `/api/v1/notifications` (`whatsapp_notifications`)، `/api/v1/alerts` (`app_alert_rules`).
- **008 — ترقيات v6.9.0 (`008_v690_upgrades.sql`):** `/api/v1/used-purchases` (`used_phone_purchases`)، `/api/v1/media` (`media_attachments`)، إشعارات داخلية (`in_app_notifications`)، `/api/v1/hr` (`staff_commissions`, `staff_advances`, `staff_attendance`).
