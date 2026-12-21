# ملاحظات الإصدار `v6.8.0` (`versionCode = 23`) — الفحص الشامل وتفعيل التحديثات الثمانية

## أولاً: الإصلاحات الناتجة عن الفحص الشامل لـ `v6.7.0`
1. **حماية أسعار التكلفة في API المنتجات:** تمرير `canViewCostPrice(req.user)` داخل `GET /api/v1/inventory/products/:id` و`POST` و`PATCH` لمنع تسرّب `cost_price` لغير المخوّلين.
2. **حفظ الصلاحيات الإضافية الدقيقة (`EXTRA_PERMS`):** تحديث `resolveUserPermissions` في `server/middleware/rbac.js` للاحتفاظ بالصلاحيات المخصّصة (`inventory:cost_view`, `reports:profit_view`, `pos:discount_override`, `whatsapp:send`, `backup:manage`, `audit:export`).
3. **مرجع الاستبدال في نقطة البيع (`Trade-In`):** تصحيح اسم الحقل في `web/public/app-ext.js` من `reference` إلى `reference_no` ليُحفظ مرجع `TRADE-IN:<imei>` داخل `sales_payments`.
4. **بناء Android الموثوق (`android/` و`android-customers/`):**
   - جعل `signingConfig signingConfigs.fixed` مشروطاً بوجود `keystore.properties` لمنع تعثّر Gradle على GitHub Actions.
   - توحيد `versionCode = 23` و`versionName = "6.8.0"` في التطبيقين والخادم (`migrator.js`, `constants.js`, `package.json`, `fly.toml`).
   - إصلاح `build-apk.yml` لاستخدام متغير `env` بدلاً من `secrets.*` في شرط `if:`، وبناء وتوقيع تطبيقي الإدارة والعملاء معاً.
   - إضافة دعم وضع عدم الاتصال (`ConnectivityManager` + `LOAD_CACHE_ELSE_NETWORK`) وزر **«الخادم»** داخل `android-customers/`.
   - إضافة طلب صلاحيات الكاميرا والمايكروفون وقت التشغيل (`requestPermissions`) لضمان عمل المسح والصوت على أجهزة Android الحديثة.
5. **مرونة العمل أوفلاين وامتثال `CSP`:** اعتبار أخطاء البوابة المؤقتة (`502/503/504`) قابلة للرجوع إلى `IndexedDB` في `app.js`، واستبدال شريط `style="width:..."` بعنصر `<progress>` أصلي متوافق تماماً مع سياسة `CSP` (`style-src 'self'`).

## ثانياً: التحديثات الثمانية المضافة في `v6.8.0`
1. **النسخ الاحتياطي التلقائي والاستعادة (`server/modules/backup/` + `backup_snapshots`):** جدولة تلقائية (كل 24 ساعة افتراضياً) مع الاحتفاظ بآخر 14 نسخة، ضغط `gzip` وبصمة `SHA-256`، تنزيل `JSON`/`GZ`، فحص `dry_run` واستعادة آمنة مع نسخة أمان `pre_restore`، وتبويب **«🗄️ النسخ الاحتياطي»** في `/erp`.
2. **تنبيهات المخزون والأقساط المتأخرة (`server/modules/alerts/` + `app_alert_rules`):** جرس تنبيهات **`🔔`** في الشريط العلوي مع مركز تنبيهات لنفاد/انخفاض المخزون والأقساط المتأخرة والقادمة (مع روابط واتساب جاهزة) والمصروفات والتسعيرات والتحويلات المعلّقة.
3. **تقارير الأرباح اليومية والشهرية (`server/modules/reports/profit-reports.service.js`):** مسارا `/api/v1/reports/profits` و`/profits/export` (CSV بترميز UTF-8 BOM محمي بـ `reports:profit_view`) وتبويب **«📈 الأرباح»** بمخطط `<progress>` متوافق مع `CSP` ودعم حساب أوفلاين من `IndexedDB`.
4. **ترقية ماسح الباركود وIMEI بالكاميرا (`web/public/app-scan-voice.js`):** زر تبديل الكاميرا، زر الفلاش (عند الدعم)، تنبيه صوتي واهتزاز عند القراءة، بديل التقاط صورة للمتصفحات القديمة، وأزرار فورية للبيع في POS أو تسجيل IMEI/صنف جديد.
5. **التحديث من داخل التطبيق (Web/PWA + Android OTA):** شريط تحديث PWA (`#update-banner`) مع `SKIP_WAITING` وزر **«🔄 فحص التحديثات الآن»**، وجسر `AndroidUpdate` + `DownloadManager` + `FileProvider` + `REQUEST_INSTALL_PACKAGES` + تحقق `SHA-256` في التطبيقين، مع مسار `GET /api/v1/mobile/releases`.
6. **إشعارات واتساب للعملاء (`server/modules/notifications/` + `whatsapp_notifications`):** توحيد أرقام اليمن (`967...`)، 6 قوالب عربية جاهزة، روابط `wa.me` مجانية + دعم اختياري لـ Meta Cloud API (`WHATSAPP_TOKEN`, `WHATSAPP_PHONE_ID`)، وتبويب **«💬 إشعارات واتساب»** في `CRM`.
7. **صلاحيات أدق وسجل تدقيق متقدم (`EXTRA_PERMS` + `audit.routes.js`):** نافذة **«🔐 الصلاحيات»** لكل موظف (مصفوفة الوحدات × الإجراءات + الصلاحيات الحساسة الست)، وتصفية متقدمة لسجل التدقيق (`q`, `action`, `actor`, `from`, `to`) مع تصدير CSV.
8. **مزامنة أسرع دون إنترنت (`app-db.js` v2 + `sync.service.js`):** دمج كتابة جميع الجداول في معاملة `IndexedDB` واحدة (`readwrite`)، وإضافة `has_changes` لاختصار الردود الفارغة، ومزامنة خلفية كل 60 ثانية وعند عودة تبويب التطبيق للواجهة مع عرض زمن المزامنة بـ `ms`.

## ثالثاً: التحقق والاختبار
- ترحيلات قاعدة البيانات `001`–`007`: **`66 / 66`** جدولاً متطابقاً مع `RLS_TABLES` و`0` أخطاء مفاتيح أجنبية.
- *ملاحظة بيئية:* لم تتوفر أداة `node` أو `gradle` في بيئة التغليف؛ يرجى تشغيل `npm run check:syntax && npm test` أو الدفع إلى GitHub Actions لتشغيل اختبارات SQLite وPostgreSQL 16 وبناء وتوقيع ملفي APK.
