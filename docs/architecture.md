# المعمارية التأسيسية لمنظومة متجر أبوتميم (`abu-tamim-erp` v6.1.1)

## القواعد الهندسية الثابتة
- **أسلوب Modular Monolith:** 24 وحدة مجال مستقلة داخل `server/modules/` بلا أي ازدواجية ولا ملفات مرقّمة بالإصدارات وبسقف أقل من 500 سطر لكل ملف.
- **العملة الأساسية الافتراضية:** الريال السعودي (`SAR`) مع تثبيت السعر التاريخي (`fx_rate_at_txn`, `base_currency`, `base_amount`) ومنع ازدواج القيود (`source_ref`).
- **العزل الصارم للفروع:** كل موظف يرتبط إلزامياً بفرع واحد (`abutamim` أو `galaxy` أو `trading`). المدير العام فقط يرى جميع الفروع ومقارنتها وترحيل البيانات ونشر إصدارات Android.
- **الأمان والتدقيق:** سياسات RLS كاملة على PostgreSQL/Supabase (**63 جدولاً**)، جلسات 7 أيام، 2FA، قفل بعد 5 محاولات، و`audit_logs`.

## خريطة الوحدات الموحّدة (المراحل 1–6)
- **المرحلة 1 (`001_core_foundation.sql`):** `/api/v1/auth`, `/api/v1/branches`, `/api/v1/staff`, `/api/v1/settings`, `/api/v1/audit`.
- **المرحلة 2 (`002_inventory_imei.sql`):** `/api/v1/inventory`, `/api/v1/imei`, `/api/v1/purchases`, `/api/v1/transfers`, `/api/v1/stocktakes`.
- **المرحلة 3 (`003_pos_sales.sql`):** `/api/v1/shifts`, `/api/v1/pos`, `/api/v1/installments`, `/api/v1/returns`, `/api/v1/warranties`.
- **المرحلة 4 (`004_repairs_crm.sql`):** `/api/v1/repairs` (صيانة هاردوير + برمجة وسوفتوير ببوابة إثبات الملكية والنسخ الاحتياطي وإقرار فقد البيانات وفحص الجودة + تسعيرات واتساب + قطع الغيار والأمانات + الأجهزة المهجورة) و`/api/v1/crm` (ملف العميل 360° بمجاميع منفصلة للعملات `totals_by_currency` ومؤشرات موحّدة بعملة الأساس).
- **المرحلة 5 (`005_accounting_reports.sql`):** `/api/v1/accounting` و`/api/v1/reports`.
- **المرحلة 6 (`006_storefront_sync_ai.sql`):** `/api/v1/storefront` + `/store`, `/api/v1/sync`, `/api/v1/ai`, `/api/v1/mobile` + `android/` (`com.abutamim.erp` v6.1.1), `/api/v1/migration` + `scripts/migrate-legacy-data.js`.
