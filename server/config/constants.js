'use strict';

const APP_VERSION = '4.1.0-phase4';

const DEFAULT_BRANCHES = [
  {
    id: 'abutamim',
    code: 'BR-01',
    name: 'أبوتميم للهواتف الذكية — المنصورة',
    city: 'عدن',
    address: 'المنصورة، جولة العمري، شارع السجن، مقابل مستوصف السلام',
    phones: '777057748 / 770937093',
    whatsapp: '967770937093',
    hours: '',
    supports_repair: 1,
    supports_wholesale: 0,
    active: 1,
  },
  {
    id: 'galaxy',
    code: 'BR-02',
    name: 'جلاكسي فون للهواتف الذكية — البساتين',
    city: 'عدن',
    address: 'البساتين، السوق',
    phones: '777060766 / 770937093',
    whatsapp: '967777060766',
    hours: '',
    supports_repair: 1,
    supports_wholesale: 0,
    active: 1,
  },
  {
    id: 'trading',
    code: 'BR-03',
    name: 'أبوتميم للتجارة — دار سعد',
    city: 'عدن',
    address: 'دار سعد، البساتين، السوق',
    phones: '771497714 / 770937093',
    whatsapp: '967771497714',
    hours: '',
    supports_repair: 0,
    supports_wholesale: 1,
    active: 1,
  },
];

const DEFAULT_CATEGORIES = [
  { id: 'phones', code: 'CAT-PHN', name: 'هواتف ذكية', product_type: 'phone', sort_order: 1 },
  { id: 'accessories', code: 'CAT-ACC', name: 'إكسسوارات وحماية', product_type: 'accessory', sort_order: 2 },
  { id: 'chargers', code: 'CAT-CHG', name: 'شواحن وكيابل وبطاريات', product_type: 'accessory', sort_order: 3 },
  { id: 'spare_parts', code: 'CAT-SPR', name: 'شاشات وقطع غيار', product_type: 'spare_part', sort_order: 4 },
  { id: 'wearables', code: 'CAT-WRB', name: 'ساعات وسماعات ذكية', product_type: 'accessory', sort_order: 5 },
];

const CURRENCY_LABELS = {
  SAR: 'ريال سعودي',
  YER: 'ريال يمني',
  USD: 'دولار أمريكي',
};

const PRODUCT_TYPES = ['phone', 'accessory', 'spare_part', 'service_item'];

const PHONE_CONDITIONS = [
  'new_sealed',
  'new_open_box',
  'used_excellent',
  'used_good',
  'refurbished',
];

const PHONE_CONDITION_LABELS = {
  new_sealed: 'جديد مختوم (بكرتونه)',
  new_open_box: 'جديد مفتوح كرتون',
  used_excellent: 'مستعمل ممتاز',
  used_good: 'مستعمل جيد',
  refurbished: 'مجدّد (Refurbished)',
};

const IMEI_STATUSES = [
  'in_stock', 'in_transit', 'reserved', 'sold',
  'in_repair', 'returned', 'missing', 'damaged', 'written_off',
];

const IMEI_STATUS_LABELS = {
  in_stock: 'متاح في المخزن',
  in_transit: 'قيد التحويل بين فرعين',
  reserved: 'محجوز',
  sold: 'مُباع',
  in_repair: 'في الصيانة',
  returned: 'مرتجع',
  missing: 'مفقود (عجز جرد)',
  damaged: 'تالف',
  written_off: 'مشطوب',
};

const PAYMENT_METHODS = ['cash', 'kuraimi', 'bank_transfer', 'card', 'wallet', 'credit_note'];
const PAYMENT_METHOD_LABELS = {cash:'نقدي',kuraimi:'الكريمي (تحويل/حساب)',bank_transfer:'تحويل بنكي',card:'بطاقة دفع',wallet:'محفظة إلكترونية',credit_note:'رصيد مرتجع'};
const SALE_TYPES = ['cash', 'credit', 'installment', 'exchange'];
const WARRANTY_STATUSES = ['active', 'expired', 'voided', 'claimed', 'replaced'];

// Phase 4 — Repairs, Programming, Custody & Abandonment Constants
const REPAIR_SERVICE_TYPES = ['hardware', 'software', 'both'];
const REPAIR_SERVICE_LABELS = { hardware: 'صيانة هاردوير', software: 'برمجة وسوفتوير', both: 'صيانة وبرمجة شاملة' };
const REPAIR_STATUSES = ['received','diagnosing','awaiting_quote_approval','approved','in_progress','waiting_parts','ready','delivered','rejected','unrepairable','abandoned','cancelled'];
const REPAIR_STATUS_LABELS = { received:'تم الاستلام', diagnosing:'قيد الفحص والتشخيص', awaiting_quote_approval:'بانتظار موافقة العميل على التسعيرة', approved:'تمت الموافقة على التسعيرة', in_progress:'قيد الإصلاح / البرمجة', waiting_parts:'بانتظار قطع غيار', ready:'جاهز للتسليم', delivered:'تم التسليم للعميل', rejected:'مرفوض من العميل', unrepairable:'غير قابل للإصلاح', abandoned:'جهاز مهجور', cancelled:'ملغى' };
const CUSTODY_ITEM_TYPES = ['sim_card','sd_card','case_cover','charger','box','battery','other'];
const CUSTODY_ITEM_LABELS = { sim_card:'شريحة اتصال (SIM)', sd_card:'بطاقة ذاكرة (SD)', case_cover:'كفر / حافظة', charger:'شاحن / كيبل', box:'كرتون الجهاز', battery:'بطارية', other:'ملحق / أمانة أخرى' };
const ABANDONMENT_DISPOSITIONS = ['stored_archive','salvaged_parts','disposed','auctioned'];

const MODULES = [
  'branches', 'staff', 'inventory', 'imei', 'purchases',
  'pos', 'repairs', 'service_desk', 'accounting', 'crm', 'reports',
  'settings', 'audit', 'sync', 'ai',
];
const ACTIONS = ['read', 'create', 'update', 'delete', 'approve'];

function buildPermMap(spec) {
  const out = {};
  for (const m of MODULES) {
    for (const a of ACTIONS) {
      const k = `${m}:${a}`;
      out[k] = Boolean(spec === '*' || (spec[m] && (spec[m] === '*' || spec[m].includes(a))));
    }
  }
  return out;
}

const ROLE_PRESETS = {
  super_admin: { label: 'المدير العام (كل الفروع)', all_branches: true, perms: buildPermMap('*') },
  branch_manager: {
    label: 'مشرف فرع',
    all_branches: false,
    perms: buildPermMap({
      branches: ['read'], staff: ['read', 'update'], inventory: ['read', 'create', 'update', 'approve'],
      imei: ['read', 'create', 'update'], purchases: ['read', 'create', 'update', 'approve'],
      pos: ['read', 'create', 'update', 'approve'], repairs: ['read', 'create', 'update', 'approve'], service_desk: ['read', 'create', 'update', 'approve'],
      accounting: ['read', 'create', 'approve'], crm: ['read', 'create', 'update'],
      reports: ['read'], audit: ['read'], sync: ['read', 'create'], ai: ['read', 'create'],
    }),
  },
  sales: {
    label: 'بائع / مبيعات',
    all_branches: false,
    perms: buildPermMap({ branches: ['read'], inventory: ['read'], imei: ['read'], pos: ['read', 'create'], crm: ['read', 'create', 'update'], sync: ['read', 'create'], ai: ['read', 'create'] }),
  },
  cashier: {
    label: 'كاشير',
    all_branches: false,
    perms: buildPermMap({ branches: ['read'], inventory: ['read'], imei: ['read'], pos: ['read', 'create', 'update'], accounting: ['read', 'create'], crm: ['read', 'create'], sync: ['read', 'create'] }),
  },
  technician: {
    label: 'فني صيانة وبرمجة',
    all_branches: false,
    perms: buildPermMap({ branches: ['read'], inventory: ['read'], imei: ['read', 'update'], repairs: ['read', 'create', 'update'], service_desk: ['read', 'create', 'update'], crm: ['read'], sync: ['read', 'create'], ai: ['read', 'create'] }),
  },
  warehouse: {
    label: 'أمين مخزن',
    all_branches: false,
    perms: buildPermMap({ branches: ['read'], inventory: ['read', 'create', 'update'], imei: ['read', 'create', 'update'], purchases: ['read', 'create', 'update'], sync: ['read', 'create'] }),
  },
};

module.exports = {
  APP_VERSION, DEFAULT_BRANCHES, DEFAULT_CATEGORIES, CURRENCY_LABELS,
  PRODUCT_TYPES, PHONE_CONDITIONS, PHONE_CONDITION_LABELS,
  IMEI_STATUSES, IMEI_STATUS_LABELS,
  PAYMENT_METHODS, PAYMENT_METHOD_LABELS, SALE_TYPES, WARRANTY_STATUSES,
  REPAIR_SERVICE_TYPES, REPAIR_SERVICE_LABELS, REPAIR_STATUSES, REPAIR_STATUS_LABELS,
  CUSTODY_ITEM_TYPES, CUSTODY_ITEM_LABELS, ABANDONMENT_DISPOSITIONS,
  MODULES, ACTIONS, ROLE_PRESETS, buildPermMap,
};
