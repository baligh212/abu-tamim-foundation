# دليل الاستضافة والإطلاق التشغيلي — منظومة أبوتميم (`v6.9.1`)

## الاستضافة الأساسية المعتمدة: Fly.io + Neon PostgreSQL

الاستضافة الإنتاجية الوحيدة المعتمدة هي **Fly.io** (تطبيق `abu-tamim-foundation`،
`fly.toml` + `Dockerfile`) مع قاعدة **Neon PostgreSQL** خارجية عبر `DATABASE_URL`.
كل ملفات الاستضافة الأخرى في المشروع (`vercel.json`/`api/`، `railway.json`،
`render.yaml`، `docker-compose.yml`) بدائل/تجارب سابقة، وليست إنتاجاً موازياً —
انظر «تعارض serverless» أسفل.

- **المتجر الإلكتروني العام (RTL):** `https://abu-tamim-foundation.fly.dev/`
- **بوابة الإدارة التشغيلية الكاملة (`/erp`):** `https://abu-tamim-foundation.fly.dev/erp`
- **قوالب الطباعة الحرارية 80mm وA4:** `https://abu-tamim-foundation.fly.dev/print?demo=1`
- **فحص صحة الخادم:** `https://abu-tamim-foundation.fly.dev/api/health`

### كيف تعمل على Fly
- الصورة تُبنى من `Dockerfile` (Node 22) وتنسخ `server/` و`web/` و`scripts/`؛
  لذلك ملفات الشعار في `web/public/` موجودة داخل الصورة وتُقرأ من القرص
  (الحمولات المضمّنة في `server/logo-payloads.js` بديل احتياطي فقط).
- العملية دائمة (`node server/index.js`): الترحيلات تعمل عند الإقلاع قبل
  الاستماع، وجدولة النسخ الاحتياطي التلقائي (`setInterval`) تعمل داخل العملية.
- `fly.toml`: منطقة `sjc`، ذاكرة `256mb`، `auto_stop_machines = "stop"` مع
  `min_machines_running = 0` — الجهاز ينام عند غياب الحركة ويستيقظ عند أول طلب،
  وفحص الصحة على `/api/health` كل 30 ثانية أثناء اليقظة.
  **تنبيه:** أثناء النوم لا تعمل جدولة النسخ الاحتياطي؛ تُنفَّذ عند الاستيقاظ
  التالي، فلا تعتمد عليها كموعد دقيق.
- لا يوجد Volume مُركَّب: `DATA_DIR=/app/data` مؤقت ويضيع عند إعادة النشر/التشغيل.
  البيانات الإنتاجية في Neon فقط، وملفات النسخ الاحتياطي المحلية مؤقتة —
  فعّل الإرسال الخارجي (Telegram/Webhook) أو نزّل النسخة فور إنشائها.
- الإعدادات غير السرية في `fly.toml` (`LANDING_MODE=store`، العملة SAR،
  `CORS_ORIGIN`، حدود الجلسة/القفل). الأسرار تُضبط بـ `fly secrets set` فقط
  ولا تُكتب في المستودع: `DATABASE_URL` و`JWT_SECRET` إلزاميان، والاختيارية
  عند تفعيل ميزاتها: `BACKUP_ENC_KEY`، `BACKUP_TELEGRAM_BOT_TOKEN`،
  `BACKUP_TELEGRAM_CHAT_ID`، `BACKUP_WEBHOOK_URL`، `WHATSAPP_TOKEN`،
  `WHATSAPP_PHONE_ID`، `WHATSAPP_VERIFY_TOKEN`، `WHATSAPP_APP_SECRET`،
  `GEMINI_API_KEY`، `OPENAI_API_KEY` (التفاصيل في `.env.example`).

### النشر والتحقق والتراجع
```bash
fly deploy
curl https://abu-tamim-foundation.fly.dev/api/health
```
تبقى قاعدة Neon والأسرار كما هي دون فقدان بيانات؛ الترحيلات إضافية وتعمل
عند إقلاع النسخة الجديدة. للتراجع: `fly releases` ثم إعادة نشر صورة إصدار
سابق (`fly deploy --image <image>` من قائمة الإصدارات) — مع الانتباه أن
ترحيلات قاعدة البيانات لا تتراجع تلقائياً.

## تعارض serverless (Vercel) — لماذا لا يُنشر عليها إنتاجياً

يبقى `api/index.js` + `vercel.json` في المشروع كمسار تجريبي، لكنه يتعارض
مع تصميم النظام الحالي:

1. **لا عملية دائمة:** جدولة النسخ الاحتياطي التلقائي (`setInterval` في
   `server/index.js`) لا تعمل في دوال serverless؛ وكل استدعاء بارد يعيد
   تهيئة الاتصال وتشغيل الترحيلات (`api/index.js`) قبل أول طلب.
2. **نظام ملفات مؤقت/للقراءة فقط:** بديل SQLite المحلي (`DATA_DIR`) وملفات
   النسخ الاحتياطي في `DATA_DIR/backups` لا تصمد؛ serverless يفرض
   `DATABASE_URL` PostgreSQL دائماً ولا يحتفظ بأي ملف.
3. **حد زمني للطلب:** `maxDuration = 30` ثانية في `vercel.json` يقطع العمليات
   الطويلة (نسخ احتياطي كبير، استعادة، مزامنة دفعات كبيرة).
4. **إعادة كتابة شاملة:** كل المسارات تُحوَّل إلى `api/index`، فتُقدَّم الملفات
   الثابتة والشعار عبر Express داخل الدالة بدل CDN، وتتكرر ترويسات الأمان
   بين `vercel.json` و`server/middleware/security.js` (مصدرا حقيقة لـ CSP).
5. **لا تشغيل مزدوج:** نشر Fly وVercel معاً على قاعدة Neon نفسها يعني
   ترحيلات متزامنة من نسختين، وWebhook واتساب يشير لعنوان واحد فقط،
   وجدولة نسخ مكررة. اختر Fly وحدها؛ حذف ملفات Vercel قرار منفصل بموافقة.

البدائل الحاوية (`railway.json`، `render.yaml`، `docker-compose.yml` مع
Caddy/Postgres) متوافقة مع التصميم لأنها تشغّل العملية الدائمة نفسها، لكنها
ليست مفعّلة إنتاجياً حالياً ولا تُستخدم بالتوازي مع Fly على القاعدة نفسها.

## بناء ملف APK الموقّع آلياً عبر GitHub Actions
يحتوي المشروع على `.github/workflows/build-apk.yml`. أضف الأسرار الأربعة (`ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASS`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASS`) في إعدادات مستودع GitHub وشغّل سير العمل من تبويب **Actions** لتحميل ملفي APK الإدارة والعملاء جاهزين للتثبيت.
