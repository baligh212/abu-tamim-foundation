# ملاحظات الإصدار `v6.1.2` — إصلاحات عاجلة + الموقع الإلكتروني وحزمة خادم الاستضافة

## 1. إصلاحات الخادم العاجلة
- **إصلاح عطل فحص الضمان العام (`HTTP 500`):** تصدير `enrichWarranty` من `server/modules/warranties/warranties.routes.js` وإضافة اختبار تكاملي يغطي `GET /api/v1/storefront/public/warranty/:code`.
- **دقة جرد صندوق الوردية (`shifts.service.js`):** إدراج مقبوضات الصيانة النقدية (`repair_payments` +)، والمصروفات النقدية المعتمدة (`expenses` -)، وتحصيلات/سدادات الديون النقدية (`debt_payments` +/-) ضمن حساب الصندوق المتوقع مع اختبار تحقق في `phase5-accounting-reports.test.js`.
- **توحيد الحزمة والرسائل:** مطابقة `package.json` و`package-lock.json` على `abu-tamim-foundation` v6.1.2، وتحديث سجل التشغيل في `server/index.js` وجدول `docs/roadmap-status.md`.

## 2. ترقية وتوحيد تطبيق Android (`net.abutamim.foundation` — `versionCode = 9`)
- الإبقاء على نفس المعرّف `net.abutamim.foundation` لتثبيت التحديث مباشرة فوق `v6.1.0`/`v6.1.1` وتوحيده في الخادم (`migrator.js` و`mobile.routes.js`).
- تحويل `MainActivity.java` إلى عميل `WebView` متصل فعلياً بالخادم مع صلاحيات `INTERNET` و`ACCESS_NETWORK_STATE` و`CAMERA` وإلزام `HTTPS` وزر لضبط رابط الخادم وزر للمتجر وفتح روابط `wa.me` و`tel:` مباشرة.

## 3. الموقع الإلكتروني العام RTL وحزمة خادم الاستضافة الإنتاجي
- بناء موقع متجر إلكتروني عربي RTL متكامل (`web/public/store.html`, `store.css`, `store.js`) بسلة مشتريات متعددة الأصناف وتصفية حسب الفروع والتصنيفات وتحويل فوري للعملات (`SAR`/`YER`/`USD`) وفحص الضمان وتتبع الطلبات وتأكيد واتساب.
- دعم متغير `LANDING_MODE=store` لفتح المتجر على الرابط الرئيسي `/` وبوابة الإدارة على `/erp`.
- إضافة منظومة الاستضافة الكاملة: `docker-compose.yml` (Node.js 22 + PostgreSQL 16 + Caddy Auto-HTTPS)، `deploy/Caddyfile`، `deploy/nginx.conf`، `deploy/setup-vps.sh`، `railway.json`، `render.yaml`، و`docs/HOSTING-GUIDE.md`.
