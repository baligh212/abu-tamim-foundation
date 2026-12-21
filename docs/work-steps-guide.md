# دليل خطوات العمل والتشغيل والتحديث — `abu-tamim-foundation` (`v6.9.0`)

## أولاً: الإعداد والتشغيل والتحقق المحلي
1. فك ضغط الحزمة والدخول للمجلد:
   ```bash
   unzip abu-tamim-foundation-v6.9.0.zip
   cd abu-tamim-foundation
   ```
2. التأكد من **Node.js 22+** وتثبيت الاعتماديات:
   ```bash
   node -v
   npm ci
   ```
3. التحقق من صياغة الشيفرة وتشغيل كامل مجموعات الاختبار:
   ```bash
   npm run check:syntax && npm test
   ```
4. إعداد متغيرات البيئة الاختيارية في `.env` أو `fly secrets set`:
   - **قاعدة الإنتاج والسر الأساسي:** `DATABASE_URL`، `JWT_SECRET` (32+ حرفاً).
   - **تشفير النسخ الاحتياطي ورفعه خارج الخادم (اختياري):** `BACKUP_ENC_KEY`، `BACKUP_TELEGRAM_BOT_TOKEN`، `BACKUP_TELEGRAM_CHAT_ID`، `BACKUP_WEBHOOK_URL`.
   - **WhatsApp Cloud API وWebhook الموافقة التلقائية (اختياري):** `WHATSAPP_TOKEN`، `WHATSAPP_PHONE_ID`، `WHATSAPP_VERIFY_TOKEN`.
5. النشر على Fly.io:
   ```bash
   fly deploy
   ```

## ثانياً: بناء وتوقيع تطبيقي Android (`v6.9.0`, `versionCode = 24`)
- ادفع الملفات إلى GitHub واضبط الأسرار الأربعة (`ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASS`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASS`).
- شغّل سير العمل **Build Signed Android APKs (v6.9.0)** من تبويب **Actions** لتحميل:
  - `abu-tamim-erp-v6.9.0-signed.apk` (`net.abutamim.foundation`)
  - `abu-tamim-customers-v6.9.0-signed.apk` (`net.abutamim.foundation.customers`)
- بفضل قيد `UNIQUE(app_id, version_code)` الجديد، يمكنك نشر إصدارات التطبيقين معاً بنفس رقم `version_code = 24` من لوحة `/erp` ← **الإدارة والنظام** ← **Android والتدقيق**.

## ثالثاً: أهم التدفقات التشغيلية الجديدة في `v6.9.0`
- **سلة POS متعددة الأصناف ودفع مقسّم:** `/erp` ← **نقطة البيع** ← **🛒 سلة متعددة**.
- **سند شراء هاتف مستعمل وقائمة الفحص:** `/erp` ← **نقطة البيع** ← **📝 شراء مستعمل** ثم طباعة السند A4/80mm مع إقرار البائع وفحص خلو iCloud/FRP.
- **ملصقات الباركود/IMEI وكشوف الحساب وZ-Report:** أزرار مباشرة في بطاقات المنتجات والماسح والعملاء والموردين والورديات، مع زر **📶 بلوتوث** داخل تطبيق Android ERP.
- **العمولات والسلف والحضور:** `/erp` ← **الإدارة والنظام** ← **👥 العمولات والسلف** لتغذية مسير الرواتب عبر `/api/v1/hr/payroll-preview` و`/payroll-generate`.
- **النسخ الاحتياطي المشفّر والسحابي:** `/erp` ← **الإدارة والنظام** ← **🗄️ النسخ الاحتياطي**.
- **المزامنة أوفلاين (14 عملية + ترقيم cursor):** تُحدَّث تلقائياً كل 60 ثانية وعند عودة التبويب مع نافذة **🔍 مقارنة** لحل التعارضات بصرياً.
