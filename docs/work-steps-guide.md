# دليل خطوات العمل والتشغيل والتطوير — `abu-tamim-erp`

## أولاً: خطوات الإعداد والتشغيل المحلي (5 دقائق)
1. **فك ضغط الحزمة والدخول للمجلد:**
   ```bash
   unzip abu-tamim-erp-phase2-inventory.zip
   cd abu-tamim-erp
   ```
2. **التأكد من إصدار Node.js (الإصدار 22 أو أحدث):**
   ```bash
   node -v
   ```
3. **إنشاء ملف البيئة وتثبيت الاعتماديات:**
   ```bash
   cp .env.example .env
   npm install
   ```
   - في البيئة المحلية الافتراضية يعمل النظام مباشرة على **SQLite** داخل المجلد `data/erp.db`.
   - للربط مع **Supabase / PostgreSQL** أضف `DATABASE_URL` و`JWT_SECRET` (لا يقل عن 32 حرفاً) داخل `.env`.
4. **التحقق من سلامة الشيفرة وتشغيل جميع اختبارات المرحلتين 1 و2:**
   ```bash
   npm run check:syntax
   npm test
   ```
5. **تشغيل الخادم والتهيئة الأولى:**
   ```bash
   npm start
   ```
   افتح `http://localhost:3000` وأنشئ حساب المدير العام (Super Admin) لمرة واحدة، ثم أضف موظفي الفروع الثلاثة (`abutamim`، `galaxy`، `trading`).

---

## ثانياً: خطوات التشغيل العملي لوحدات المرحلة 2 (API / الواجهة)

### 1. تأسيس الكتالوج (الهواتف والإكسسوارات)
- `GET /api/v1/inventory/categories` لاستعراض التصنيفات الـ 5 الجاهزة.
- `POST /api/v1/inventory/products` لإضافة هاتف (`is_serialized: true`) مع اختيار حالته من الحالات الـ 5 (`new_sealed`, `new_open_box`, `used_excellent`, `used_good`, `refurbished`)، أو إضافة إكسسوار (`is_serialized: false`) بالباركود.

### 2. إضافة مورد وتسجيل فاتورة مشتريات متعددة العملات
- `POST /api/v1/purchases/suppliers` لتسجيل المورد وعملته الافتراضية وشروط السداد.
- `POST /api/v1/purchases/invoices` لإدخال الفاتورة (مثلاً بعملة `USD` أو `SAR` أو `YER`) مع مصفوفة `imeis` للهواتف و`source_ref` لمنع التكرار.
- `POST /api/v1/purchases/invoices/:id/post` (أو `auto_post: true` لمن يملك `purchases:approve`) لترحيل الفاتورة ذرياً:
  - يُثبّت سعر الصرف التاريخي `fx_rate_at_txn` بعملة الأساس `SAR`.
  - تُسجّل وحدات `IMEI` تلقائياً بحالة `in_stock` مع أول نقطة في `imei_timeline`.
  - تُحدّث أرصدة الفرع والمتوسط المرجّح للتكلفة ورصيد المورد.

### 3. الاستعلام الفوري عن جهاز IMEI وخطه الزمني
- `GET /api/v1/imei/lookup/:code` — يقبل `IMEI1` أو `IMEI2` أو `Serial No` ويعرض بطاقة الجهاز والخط الزمني الكامل (مقيد بفرع الموظف).
- `PATCH /api/v1/imei/:id` — لتحديث حالة الهاتف أو نسبة البطارية أو الملاحظات الشكلية مع توثيق التغيير في `imei_timeline`.

### 4. تنفيذ تحويل بين فرعين بتأكيد المسح
1. **في الفرع المرسل (مثلاً المنصورة `abutamim`):**
   `POST /api/v1/transfers` بتحديد `to_branch_id: "galaxy"` والأصناف وأرقام الـ `IMEI`.
2. **في الفرع المستلم (البساتين `galaxy` فقط):**
   `POST /api/v1/transfers/:id/scan` لمسح كل جهاز بـ `IMEI` وكل إكسسوار بالباركود.
3. **تأكيد الاستلام النهائي:**
   `POST /api/v1/transfers/:id/receive` — تنتقل ملكية وحدات الـ `IMEI` والأرصدة إلى فرع البساتين ويُسجّل الحدث في `imei_timeline`.
   *(في حال وجود عجز فعلي، يلزم تمرير `allow_discrepancy: true` مع صلاحية `inventory:approve`).*

### 5. تنفيذ الجرد الفعلي بالباركود وIMEI
1. **فتح جلسة جرد للفرع:** `POST /api/v1/stocktakes` (`scope: "full"` أو `"category"`).
2. **مسح المخزون الفعلي:** `POST /api/v1/stocktakes/:id/scan` (إلزام مسح كل `IMEI` للهواتف والباركود للإكسسوارات).
3. **مراجعة تقرير الفروقات:** `GET /api/v1/stocktakes/:id/variance` لعرض العجز والفائض وأرقام الـ `IMEI` المفقودة (`missing_imeis`).
4. **اعتماد الجرد وتسوية الأرصدة:** `POST /api/v1/stocktakes/:id/approve` (بصلاحية `inventory:approve`).

---

## ثالثاً: خطوات التحقق قبل الانتقال للمرحلة 3 (POS)
1. رفع الشيفرة إلى GitHub والتأكد من خضراء خط العمل `.github/workflows/ci.yml` على كلٍ من **SQLite** و**PostgreSQL 16**.
2. التحقق من نقطة الفحص `GET /api/health` والتأكد من إرجاع `"phase": 2` و`"base_currency": "SAR"`.
3. مراجعة سجل التدقيق `GET /api/v1/audit` للتأكد من تسجيل جميع العمليات الحساسة ومحاولات الاختراق بين الفروع.
4. عند البدء بالمرحلة 3 (`003_pos_sales.sql`)، يتم الربط مباشرة مع `branch_stock` و`imei_units` و`recordStockMovement` و`appendImeiTimeline` الموجودة جاهزة في المرحلة 2 دون إعادة بناء.
