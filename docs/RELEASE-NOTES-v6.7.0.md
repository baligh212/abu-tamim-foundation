# ملاحظات الإصدار `v6.7.0` (`versionCode = 21`) — قاعدة البيانات المتكاملة للعمل دون اتصال بالإنترنت

## 1. قاعدة البيانات المحلية المتكاملة على الجهاز (`web/public/app-db.js` — IndexedDB)
- بناء قاعدة بيانات علائقية مفهرسة كاملة داخل المتصفح وتطبيق Android (`AbuTamimOfflineDB_v1`) تضم **17 مخزناً (Object Stores)**:
  - جداول البيانات الـ 14: `branches`، `categories`، `products`، `branch_stock`، `imei_units`، `customers`، `suppliers`، `sales_invoices`، `held_carts`، `warranties`، `installment_plans`، `repair_tickets`، `expenses`، `debt_accounts`.
  - طابور الإرسال المتين (`outbox_queue`) بمفتاح منع التكرار `client_key` (Write-Ahead Log).
  - لقطات احتياطية مقيّدة بهوية الموظف (`api_snapshots`) وإعدادات المزامنة والعملة والجلسة (`meta`).
- **العمليات التي تعمل 100% دون إنترنت:**
  - تصفّح الأصناف وأرصدة الفروع وأجهزة `IMEI` والعملاء والمبيعات والصيانة والمصروفات والديون.
  - مسح الباركود والـ `IMEI` والتحقق من شهادات الضمان محلياً من IndexedDB.
  - تسجيل المبيعات (مع الخصم الفوري من الرصيد المحلي وتحديث حالة الـ `IMEI`)، وفتح تذاكر الصيانة، وتسجيل المصروفات، والديون، والعملاء، والسلات المعلّقة، والأصناف الجديدة — ثم مزامنتها تلقائياً عند عودة الاتصال دون أي ازدواجية.
  - استئناف جلسة الموظف تلقائياً عند فتح التطبيق بدون إنترنت (`Offline Boot`).

## 2. تخزين واجهة التطبيق للعمل بدون إنترنت (`web/public/sw.js` + `MainActivity.java`)
- إضافة **Service Worker (`/sw.js`)** يحفظ كامل هيكل التطبيق (`/erp`، `/store`، `/print`، `/quote`، وجميع ملفات `CSS` و`JS` والشعارات) مع سياسة **Network-First** للشيفرات و**Cache-First** للصور، وعدم تخزين ردود `/api/` في كاش مشترك حفاظاً على عزل الفروع.
- ترقية **`MainActivity.java`** (`versionCode = 21`) لاكتشاف حالة الاتصال تلقائياً (`ConnectivityManager`) والتبديل الفوري إلى `LOAD_CACHE_ELSE_NETWORK` عند انقطاع الإنترنت.

## 3. محرك المزامنة الثنائية الشامل (`server/modules/sync/sync.service.js`)
- ترقية `GET /api/v1/sync/pull` لسحب لقطة أو تغييرات تفاضلية لـ **15 جدولاً** (مع تطبيق حجب أسعار التكلفة `canViewCostPrice`).
- ترقية `POST /api/v1/sync/push` لدعم **10 عمليات أوفلاين متكررة الآمنة (`idempotent`)**: `create_sale`، `create_repair`، `create_debt`، `pay_debt`، `create_expense`، `create_customer`، `update_customer`، `create_customer_note`، `create_held_cart`، `create_product`.

## 4. لوحة إدارة قاعدة الأوفلاين + أداة SQLite المحلية للفروع
- إضافة تبويب **`💾 قاعدة الأوفلاين`** داخل `الإدارة والنظام` في `/erp` لعرض عدد السجلات بكل جدول، المساحة المستهلكة، طابور العمليات المعلّقة، سحب نسخة كاملة، المزامنة اليدوية، وتصدير/استيراد نسخة احتياطية JSON.
- إضافة أداة الخادم المحلي **`scripts/offline-db-tool.js`** (`npm run db:offline:init` / `verify` / `backup`) لتهيئة وفحص ونسخ قاعدة SQLite المحلية (`data/erp.db` بـ 63 جدولاً) على كمبيوتر الفرع بدون إنترنت.
