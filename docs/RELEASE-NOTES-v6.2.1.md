# ملاحظات الإصدار `v6.2.1` — تحسين أداء الشعار المضمّن + أتمتة بناء Android APK

## التحسينات المطبّقة فوق `v6.2.0`
1. **تخزين أصول الشعار في الذاكرة مرة واحدة عند التشغيل (`server/app.js`):**
   - فك ترميز صور الشعار الست المضمّنة داخل `server/logo-assets.js` إلى `Buffer` مرة واحدة عند إقلاع الخادم بدلاً من إعادة فك Base64 مع كل طلب زائر، مع إرسال `Content-Length` و`Cache-Control: public, max-age=86400`.
2. **إضافة سير عمل بناء وتوقيع Android APK الآلي (`.github/workflows/build-apk.yml`):**
   - بناء `Debug` و`Release` تلقائياً عبر Gradle 8.7 وJDK 17 عند تعديل مجلد `android/` أو التشغيل اليدوي (`workflow_dispatch`)، مع دعم التوقيع الآلي عبر `zipalign` و`apksigner` عند ضبط أسرار Keystore في GitHub.
   - تحديث إصدار التطبيق إلى **`v6.2.1` (`versionCode = 14`)** متطابقاً بين Android والخادم (`migrator.js` و`constants.js`).
3. **تنظيف التوثيق:**
   - إزالة تقرير التأسيس القديم `docs/FOUNDATION-REPORT-2026-12-20.md` للإبقاء على وثائق الإصدارات المعتمدة فقط.
