-- Migration 010: v6.10.0 staff branch tools — repair service templates
CREATE TABLE IF NOT EXISTS repair_service_templates (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  service_type TEXT NOT NULL DEFAULT 'hardware' CHECK (service_type IN ('hardware','software','both')),
  reported_issue TEXT NOT NULL DEFAULT '',
  diagnosis_notes TEXT NOT NULL DEFAULT '',
  default_price NUMERIC NOT NULL DEFAULT 0 CHECK (default_price >= 0),
  currency TEXT NOT NULL DEFAULT 'SAR' CHECK (currency IN ('SAR','YER','USD')),
  estimated_hours NUMERIC NOT NULL DEFAULT 0 CHECK (estimated_hours >= 0),
  sort_order INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)),
  created_by TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_repair_templates_active ON repair_service_templates(active, sort_order);
-- Starter templates carry no prices: the branch sets its own price/duration.
INSERT INTO repair_service_templates (id,name,service_type,reported_issue,diagnosis_notes,default_price,currency,estimated_hours,sort_order,active,created_by,created_at,updated_at) VALUES
('tpl-screen','استبدال شاشة','hardware','الشاشة مكسورة / لا تعرض','فحص اللمس والعرض قبل وبعد التركيب',0,'SAR',0,10,1,'system','2026-12-23T00:00:00.000Z','2026-12-23T00:00:00.000Z'),
('tpl-battery','استبدال بطارية','hardware','البطارية تنفد بسرعة / منتفخة','فحص صحة البطارية والشحن',0,'SAR',0,20,1,'system','2026-12-23T00:00:00.000Z','2026-12-23T00:00:00.000Z'),
('tpl-charging','منفذ شحن','hardware','لا يشحن / شحن متقطع','فحص المنفذ والكيبل ودائرة الشحن',0,'SAR',0,30,1,'system','2026-12-23T00:00:00.000Z','2026-12-23T00:00:00.000Z'),
('tpl-software','تحديث / إعادة ضبط برمجيات','software','بطء / أخطاء نظام','نسخة احتياطية قبل أي إجراء',0,'SAR',0,40,1,'system','2026-12-23T00:00:00.000Z','2026-12-23T00:00:00.000Z'),
('tpl-transfer','نقل بيانات','software','نقل البيانات لجهاز جديد','التحقق من اكتمال النقل مع العميل',0,'SAR',0,50,1,'system','2026-12-23T00:00:00.000Z','2026-12-23T00:00:00.000Z'),
('tpl-diagnosis','فحص وتشخيص عام','both','فحص شامل وتحديد العطل','تقرير فحص قبل التسعيرة',0,'SAR',0,60,1,'system','2026-12-23T00:00:00.000Z','2026-12-23T00:00:00.000Z')
ON CONFLICT (id) DO NOTHING;
