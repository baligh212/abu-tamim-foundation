# دليل الاستضافة والإطلاق التشغيلي — منظومة أبوتميم (`v6.3.0`)

## الروابط الإنتاجية المعتمدة (Fly.io + Neon PostgreSQL)
- **المتجر الإلكتروني العام (RTL):** `https://abu-tamim-foundation.fly.dev/`
- **بوابة الإدارة التشغيلية الكاملة (`/erp`):** `https://abu-tamim-foundation.fly.dev/erp`
- **قوالب الطباعة الحرارية 80mm وA4:** `https://abu-tamim-foundation.fly.dev/print?demo=1`
- **فحص صحة الخادم:** `https://abu-tamim-foundation.fly.dev/api/health`

## الترقية السريعة إلى `v6.3.0`
```bash
fly deploy
```
*(تبقى قاعدة بيانات Neon والأسرار `DATABASE_URL` و`JWT_SECRET` كما هي دون أي فقدان بيانات.)*

## بناء ملف APK الموقّع آلياً عبر GitHub Actions
يحتوي المشروع على `.github/workflows/build-apk.yml`. أضف الأسرار الأربعة (`ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASS`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASS`) في إعدادات مستودع GitHub وشغّل سير العمل من تبويب **Actions** لتحميل ملف `abu-tamim-v6.3.0-signed.apk` جاهزاً للتثبيت.
