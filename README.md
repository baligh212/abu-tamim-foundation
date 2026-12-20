# منظومة محلات أبوتميم — `abu-tamim-foundation` (`v6.1.2`)

منظومة ERP موحّدة متعددة الفروع + **موقع إلكتروني عام RTL** + **حزمة خادم استضافة سحابية جاهزة** لمحلات أبوتميم في عدن (اليمن)، مبنية وفق معمارية **Modular Monolith** (24 وحدة مجال مستقلة، `63` جدولاً محمياً بـ RLS على PostgreSQL/Supabase، والريال السعودي `SAR` كعملة أساس افتراضية قابلة للتهيئة `SAR`/`YER`/`USD`).

## روابط النظام بعد التشغيل
- **بوابة الإدارة والموظفين (ERP):** `http://localhost:3000` (أو `/erp` عند تفعيل `LANDING_MODE=store`)
- **الموقع الإلكتروني العام للمتجر (RTL):** `http://localhost:3000/store` (أو `/` عند تفعيل `LANDING_MODE=store`)
- **فحص صحة الخادم:** `http://localhost:3000/api/health`

## التشغيل المحلي السريع (Node.js 22+)
```bash
cp .env.example .env
npm ci
npm run check:syntax
npm test
npm start
```

## الاستضافة السحابية والإطلاق الإنتاجي
راجع الدليل التفصيلي في [`docs/HOSTING-GUIDE.md`](docs/HOSTING-GUIDE.md) للنشر الفوري على **Railway** (`railway.json`) أو **Render** (`render.yaml`) أو خادم **Ubuntu VPS** بـ Docker وPostgreSQL 16 وشهادة SSL تلقائية (`sudo bash deploy/setup-vps.sh your-domain.com`).
