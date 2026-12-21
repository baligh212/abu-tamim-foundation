# دليل الاستضافة والنشر الإنتاجي — منظومة أبوتميم (`v6.1.5`)

## الخادم الإنتاجي المعتمد حالياً (Fly.io)
- **المتجر الإلكتروني العام (RTL):** `https://abu-tamim-foundation.fly.dev/` (و`/store`)
- **بوابة الإدارة والموظفين (ERP):** `https://abu-tamim-foundation.fly.dev/erp`
- **قوالب الطباعة الحرارية 80mm وA4:** `https://abu-tamim-foundation.fly.dev/print?demo=1`
- **فحص صحة الخادم:** `https://abu-tamim-foundation.fly.dev/api/health`

---

## إعادة النشر وتأمين البيانات على Fly.io (`fly.toml`)
1. **تأمين الأسرار وقاعدة البيانات الدائمة (موصى به — PostgreSQL عبر Supabase/Neon/Fly Postgres):**
   ```bash
   fly secrets set \
     JWT_SECRET="$(openssl rand -hex 32)" \
     DATABASE_URL="postgres://USER:PASS@HOST:5432/DBNAME"
   fly deploy
   ```
2. **أو استخدام قرص دائم (Fly Volume) لقاعدة SQLite:**
   ```bash
   fly volumes create abutamim_data --app abu-tamim-foundation --region fra --size 1
   ```
   ثم أزل علامة التعليق `#` عن سطري `[[mounts]]` داخل `fly.toml` ونفّذ `fly deploy`.
3. **أو عبر السكربت الجاهز:**
   ```bash
   DATABASE_URL="postgres://..." bash deploy/fly-setup.sh
   ```

---

## بدائل الاستضافة المضمّنة أيضاً
- **Railway (`railway.json` + `Dockerfile`)**
- **Render Blueprint (`render.yaml`)**
- **خادم Ubuntu VPS خاص (`docker-compose.yml` + `deploy/setup-vps.sh`)**
