# دليل استضافة الموقع الإلكتروني وخادم منظومة أبوتميم (`v6.1.2`)

تحتوي هذه الحزمة على **الموقع الإلكتروني الكامل للمتجر (RTL)** + **خادم ERP (Node.js 22)** + **ملفات الاستضافة السحابية الجاهزة** لتشغيل المشروع بثلاثة خيارات رسمية:

---

## الخيار 1: الاستضافة السحابية الأسرع (Railway + Supabase) — 5 دقائق
1. أنشئ مشروعاً في **Supabase** وانسخ رابط `DATABASE_URL` (PostgreSQL 16).
2. ارفع المشروع إلى مستودع GitHub خاص، ثم افتح **Railway → New Project → Deploy from GitHub Repo** (سيتعرّف تلقائياً على `railway.json` و`Dockerfile`).
3. أضف متغيرات البيئة في Railway:
   - `NODE_ENV=production`
   - `JWT_SECRET` (سلسلة عشوائية 32+ حرفاً)
   - `DATABASE_URL` (رابط Supabase)
   - `DEFAULT_BASE_CURRENCY=SAR`
   - `LANDING_MODE=store` *(لجعل الرابط الرئيسي `/` يفتح الموقع الإلكتروني للعملاء، والرابط `/erp` يفتح لوحة الإدارة والموظفين)*
   - `CORS_ORIGIN=https://your-domain.com`
4. فعّل **Generate Domain** أو اربط نطاقك الخاص (HTTPS تلقائي).

---

## الخيار 2: استضافة مُدارة بضغطة زر (Render Blueprint)
1. ارفع المشروع إلى GitHub.
2. في **Render.com** اختر **New → Blueprint** وحدد المستودع.
3. سيقرأ Render ملف `render.yaml` وينشئ تلقائياً:
   - قاعدة بيانات **PostgreSQL** مُدارة.
   - خادم **Node.js Docker** مع `JWT_SECRET` مولّد تلقائياً وفحص صحة `/api/health`.

---

## الخيار 3: خادمك الخاص الكامل (Ubuntu VPS + Docker + شهادة SSL تلقائية)
إذا استأجرت خادماً خاصاً (VPS مثل Hetzner أو DigitalOcean أو Contabo بتكلفة ~5$ شهرياً) وربطت نطاقك (سجل `A` نحو IP الخادم):
```bash
git clone <your-private-repo-url> abu-tamim-foundation
cd abu-tamim-foundation
sudo bash deploy/setup-vps.sh erp.your-domain.com
```
يقوم السكربت `deploy/setup-vps.sh` تلقائياً بما يلي:
1. تثبيت Docker وDocker Compose وضبط جدار الحماية UFW (المنافذ 22 و80 و443 فقط).
2. توليد كلمات مرور عشوائية قوية لـ `JWT_SECRET` و`POSTGRES_PASSWORD`.
3. تشغيل 3 حاويات متكاملة عبر `docker-compose.yml`:
   - **PostgreSQL 16** بقرص دائم (`pg_data`).
   - **خادم أبوتميم ERP + الموقع العام** (`app`).
   - **Caddy 2 Reverse Proxy** لإصدار وتجديد شهادة **HTTPS (Let's Encrypt)** تلقائياً بدون أي إعداد يدوي.
4. جدولة **نسخ احتياطي يومي تلقائي** لقاعدة البيانات الساعة 3:00 فجراً داخل `/var/backups/abutamim-erp/`.

---

## ربط تطبيق Android (`net.abutamim.foundation` v6.1.2)
- بعد تشغيل الخادم على نطاقك (`https://your-domain.com`)، افتح التطبيق واضغط زر **«الخادم»** في الشريط العلوي وأدخل رابط `https://your-domain.com`، أو ثبّت الرابط مسبقاً في `android/app/build.gradle` (`ERP_BASE_URL`) قبل بناء نسخة `release`.
