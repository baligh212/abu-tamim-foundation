# ملاحظات الإصدار `v6.1.5` — التهيئة الرسمية لـ Fly.io وتحديث رابط تطبيق Android

## الجديد في `v6.1.5`
1. **توحيد رابط الإنتاج الرسمي على Fly.io (`https://abu-tamim-foundation.fly.dev`):**
   - تحديث `ERP_BASE_URL` في `android/app/build.gradle` (`versionCode = 12` · `versionName = "6.1.5"`) وتلميح نافذة الخادم في `MainActivity.java` ليفتح التطبيق خادم Fly.io الحي تلقائياً.
   - تحديث سجل الإصدار المدمج في `server/db/migrator.js` (`net.abutamim.foundation`, `version_code = 12`, `6.1.5`)، ورابط QR الافتراضي في `web/public/qr-svg.js`، وملفات التوثيق `.env.example` و`README.md` و`docs/HOSTING-GUIDE.md`.
2. **إضافة `fly.toml` وسكربت `deploy/fly-setup.sh` للنشر الدائم على Fly.io:**
   - ربط الاستماع صراحةً على `0.0.0.0:3000` داخل `server/index.js` لضمان استقرار التوجيه داخل حاويات Fly.io.
   - إعداد `fly.toml` مع `force_https = true`، وفحص صحة دوري على `/api/health`، وتفعيل `LANDING_MODE = "store"` و`CORS_ORIGIN = "https://abu-tamim-foundation.fly.dev"`، وخيار القرص الدائم `[[mounts]]` (جاهز للتفعيل عند استخدام SQLite أو الاستغناء عنه عند ربط `DATABASE_URL` بـ PostgreSQL).
3. **الحفاظ الكامل على جميع ميزات `v6.1.4`:**
   - الشعار الرسمي الدائري واللون الملكي `#154498` في الويب وPWA وAndroid، قوالب الطباعة الحرارية `80mm` و`A4` مع مولّد QR المحلي أوفلاين وجسر `AndroidPrint`، إصلاح فحص الضمان العام، وحساب صندوق الوردية الشامل.
