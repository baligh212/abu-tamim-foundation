# منظومة أبوتميم للهواتف الذكية — `abu-tamim-foundation` (`v6.1.5`)

منظومة ERP موحّدة متعددة الفروع + **الموقع الإلكتروني العام RTL بالشعار الرسمي** + **قوالب الطباعة الحرارية 80mm وA4 مع QR أوفلاين** + **تطبيق Android المتصل مباشرة بنطاق Fly.io مع جسر الطباعة**.

## الروابط الإنتاجية المعتمدة (Fly.io)
- **المتجر العام للعملاء (RTL):** `https://abu-tamim-foundation.fly.dev/` (و`/store`)
- **بوابة الإدارة والموظفين (ERP):** `https://abu-tamim-foundation.fly.dev/erp`
- **قوالب الطباعة الرسمية (80mm / A4):** `https://abu-tamim-foundation.fly.dev/print?demo=1`
- **فحص صحة الخادم:** `https://abu-tamim-foundation.fly.dev/api/health`

## إعادة النشر السريع على Fly.io
```bash
fly deploy
```
ولإعداد الأسرار وقاعدة PostgreSQL الدائمة راجع [`docs/HOSTING-GUIDE.md`](docs/HOSTING-GUIDE.md).

## التشغيل المحلي السريع (Node.js 22+)
```bash
cp .env.example .env
npm ci
npm run check:syntax
npm test
npm start
```
