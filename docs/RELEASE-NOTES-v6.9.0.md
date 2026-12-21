# ملاحظات الإصدار `v6.9.0` (`versionCode = 24`) — اعتماد وتنفيذ جميع الاقتراحات الـ 13

*بُني هذا الإصدار نظيفاً فوق نسخة `v6.7.0` مع دمج جميع تحسينات وإصلاحات `v6.8.0` كاملةً وتنفيذ البنود الـ 13 المقترحة لـ `v6.9.0`.*

## ملخص التحسينات المدمجة (v6.8.0 + v6.9.0)
1. **قيد `UNIQUE(app_id, version_code)` لكل تطبيق Android:** ترقية `android_app_releases` في `migrator.js` (SQLite + PostgreSQL) و`mobile.routes.js` لبذر ونشر تطبيقي `net.abutamim.foundation` و`net.abutamim.foundation.customers` بنفس `versionCode = 24` دون تعارض.
2. **سلة POS متعددة الأصناف ودفع مقسّم:** تبويب **«🛒 سلة متعددة»** (`app-v69.js`) لبناء `items[]` مع IMEI والخصم ودفعات متعددة العملات `payments[]`.
3. **سند شراء هاتف مستعمل + قائمة فحص `Trade-In`:** جدول `used_phone_purchases` + مسار `/api/v1/used-purchases` (فحص الشاشة والبصمة والكاميرا والصوت وخلو iCloud/FRP، وهوية البائع) + قالب طباعة رسمي `/print?type=used_purchase`.
4. **كشوف الحساب وتقرير `Z-Report`:** خدمة `statements.service.js` ومسارات `/statements/customer/:id` و`/statements/supplier/:id` و`/z-report/:shiftId` وقوالب الطباعة مع رابط مشاركة واتساب.
5. **ملصقات باركود/IMEI وBluetooth ESC/POS:** قالب `/print?type=label` (SVG باركود + QR) وجسر `AndroidBluetoothPrint` (SPP UUID) في تطبيق Android ERP وزر **«📶 بلوتوث»**.
6. **مرفقات صور الأجهزة والكتالوج:** جدول `media_attachments` + `/api/v1/media` (ضغط تلقائي `<canvas>` ≤ 800px) + عرض تلقائي لصور المنتجات في `/store`.
7. **أتمتة إشعارات واتساب وFeed داخلي وWebhook:** جدول `in_app_notifications` + `in-app-notif.service.js` (إشعارات جاهزية الصيانة، إسناد الفني مع تصحيح قراءة `assigned_tech_id` في `PATCH /:id`، وفواتير البيع) + Webhook اختياري لردود الموافقة/الرفض عبر Meta Cloud API.
8. **نسخ احتياطي تلقائي مشفّر وخارج الخادم:** `backup_snapshots` + `server/modules/backup/` (تشفير اختياري **AES-256-GCM** بـ `BACKUP_ENC_KEY`، ورفع خارجي لـ Telegram/Webhook، وسقف `8MB` داخل القاعدة).
9. **توسيع المزامنة أوفلاين (`cursor` + 14 عملية):** ترقيم صفحات `cursor`/`has_more`/`next_cursor` و`has_changes`، مع دعم `update_repair_status` و`pay_installment` و`create_return` و`stocktake_scan`، ونافذة **🔍 مقارنة** بصرية لحل التعارضات.
10. **العمولات والسلف والحضور للرواتب:** جداول `staff_commissions` و`staff_advances` و`staff_attendance` + وحدة `/api/v1/hr` (`payroll-preview` و`payroll-generate`) وتبويب **«👥 العمولات والسلف»**.
11. **تشديد الأمان وفصل أدوار مركز الخدمة:** بصمة **`SHA-256`** داخل `schema_migrations.checksum`، وجلسات `HttpOnly; SameSite=Lax Cookie` (`at_erp_sid`) بجانب `Bearer`، وفصل أدوار `service_advisor` و`repair_technician` و`software_technician`، وحفظ `EXTRA_PERMS` (`hr:manage`, `inventory:cost_view`, `reports:profit_view`, `pos:discount_override`, `whatsapp:send`, `backup:manage`, `audit:export`) وحجب `cost_price` في جميع مسارات المنتجات.
12. **التحليلات المتقدمة وSEO المتجر العام:** `analytics.service.js` (الأكثر مبيعاً، المخزون الراكد، الربح حسب الماركة/التصنيف، ومتوسط زمن إنجاز الصيانة) + `JSON-LD` (`MobilePhoneStore`) للفروع الثلاثة وروابط Instagram (`abutamim.atm`) وTikTok (`@abutamim.atm`) في `/store`.
13. **تفكيك `repairs.service.js` وتحديث التوثيق وAndroid:** تقسيم `repairs.service.js` إلى `repairs.service.js` + `repairs-ops.service.js`؛ وترقية `android/` و`android-customers/` (`versionCode = 24`, `FileProvider`, OTA `SHA-256`, `RECEIVER_EXPORTED`, `requestPermissions`) و`build-apk.yml`.
*(مُدمج أيضاً: `app-db.js` v2 بمعاملة واحدة، `sw.js`، جرس `🔔` وتنبيهات المخزون والأقساط، تقارير الأرباح اليومية/الشهرية بمخطط `<progress>` متوافق مع `CSP` وتصدير CSV، ترقية الماسح بالفلاش/التبديل/الصوت/التقاط الصورة، وفلاتر CSV لسجل التدقيق، وتصحيح `reference_no` في استبدال `Trade-In`.)*

## ملاحظة تحقق
لم تتوفر أدوات `node` أو `gradle` في بيئة التغليف الحالية؛ لذا شُغّل فحص ثابت شامل + اختبار ترحيلات SQLite (001–008 مرتين، `72/72` جدولاً متطابقاً مع `RLS_TABLES`) في Python. يُرجى تشغيل `npm run check:syntax && npm test` أو الدفع إلى GitHub Actions للتحقق التنفيذي على Node 22 وPostgreSQL 16 وبناء وتوقيع ملفي APK.
