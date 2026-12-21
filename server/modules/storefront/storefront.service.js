'use strict';
const crypto = require('node:crypto');
const db = require('../../db/client');
const { PHONE_CONDITION_LABELS, STOREFRONT_ORDER_STATUSES, STOREFRONT_ORDER_LABELS } = require('../../config/constants');
const { uid, nowIso, adenDateStr } = require('../../shared/crypto');
const { getCurrencyConfig, normCurrency, convert, rateBetween } = require('../../shared/currency');
const { httpError } = require('../../shared/http');
const { normPhone, roundMoney } = require('../../shared/validators');
const { last9Phone, cleanMaintenancePrice } = require('../../shared/category-detect');
const { buildWhatsappUrl } = require('../repairs/quotes-abandoned.service');
const { enrichWarranty } = require('../warranties/warranties.routes');

function slugify(str, fallback) {
  const s = String(str || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
  return s || ('item-' + String(fallback || uid()).slice(0, 8));
}

async function getPublicBranches() {
  const rows = await db.all('SELECT id, code, name, city, address, phones, whatsapp, hours, supports_repair, supports_wholesale FROM branches WHERE active=1 ORDER BY code ASC');
  return rows.map((b) => ({
    ...b,
    supports_repair: Boolean(b.supports_repair),
    supports_wholesale: Boolean(b.supports_wholesale),
    whatsapp_url: b.whatsapp ? `https://wa.me/${b.whatsapp}` : '',
  }));
}

async function getPublicCatalog({ branchId = '', categoryId = '', q = '', featuredOnly = false, limit = 60 }) {
  const cfg = await getCurrencyConfig(db);
  const conds = ['sl.published=1', 'p.active=1'], params = [];
  if (categoryId) { conds.push('p.category_id=?'); params.push(String(categoryId).trim()); }
  if (featuredOnly) conds.push('sl.featured=1');
  if (q) {
    const like = '%' + String(q).trim() + '%';
    conds.push('(LOWER(sl.public_title) LIKE LOWER(?) OR LOWER(p.name) LIKE LOWER(?) OR LOWER(p.brand) LIKE LOWER(?) OR LOWER(p.model) LIKE LOWER(?))');
    params.push(like, like, like, like);
  }
  const lim = Math.max(1, Math.min(200, parseInt(limit, 10) || 60));
  const listings = await db.all(
    `SELECT sl.*, p.sku, p.name AS product_name, p.category_id, c.name AS category_name, p.product_type,
            p.brand, p.model, p.storage, p.ram, p.color, p.network_spec, p.default_condition,
            p.warranty_days, p.price_currency, p.retail_price
     FROM storefront_listings sl
     JOIN products p ON p.id=sl.product_id
     JOIN categories c ON c.id=p.category_id
     WHERE ${conds.join(' AND ')}
     ORDER BY sl.featured DESC, sl.sort_order ASC, sl.created_at DESC LIMIT ${lim}`,
    params
  );

  const stockRows = await db.all(
    `SELECT bs.product_id, bs.branch_id, b.name AS branch_name, bs.qty_on_hand
     FROM branch_stock bs JOIN branches b ON b.id=bs.branch_id
     WHERE b.active=1 AND bs.qty_on_hand > 0 ${branchId ? 'AND bs.branch_id=?' : ''}`,
    branchId ? [branchId] : []
  );
  const stockByProd = new Map();
  for (const s of stockRows) {
    if (!stockByProd.has(s.product_id)) stockByProd.set(s.product_id, []);
    stockByProd.get(s.product_id).push({ branch_id: s.branch_id, branch_name: s.branch_name, qty: Number(s.qty_on_hand) });
  }

  const items = [];
  for (const r of listings) {
    const branchesAvail = stockByProd.get(r.product_id) || [];
    if (branchId && !branchesAvail.length) continue;
    const priceAmt = Number(r.display_price_override) > 0 ? Number(r.display_price_override) : (Number(r.retail_price) || 0);
    const priceCur = r.price_currency || 'SAR';
    items.push({
      id: r.id,
      product_id: r.product_id,
      slug: r.slug,
      sku: r.sku,
      title: r.public_title || r.product_name,
      description: r.public_description,
      badge_text: r.badge_text,
      image_url: r.image_url,
      featured: Boolean(r.featured),
      category_id: r.category_id,
      category_name: r.category_name,
      product_type: r.product_type,
      brand: r.brand,
      model: r.model,
      storage: r.storage,
      ram: r.ram,
      color: r.color,
      network_spec: r.network_spec,
      condition: r.default_condition,
      condition_label: PHONE_CONDITION_LABELS[r.default_condition] || r.default_condition,
      warranty_days: Number(r.warranty_days) || 0,
      prices: {
        SAR: convert(priceAmt, priceCur, 'SAR', cfg.rates),
        YER: convert(priceAmt, priceCur, 'YER', cfg.rates),
        USD: convert(priceAmt, priceCur, 'USD', cfg.rates),
      },
      in_stock: branchesAvail.length > 0,
      available_branches: branchesAvail,
    });
  }

  return { base_currency: cfg.baseCurrency, rates: cfg.rates, count: items.length, items };
}

async function upsertListing({ body, actor }) {
  const b = body || {};
  const prod = await db.get('SELECT * FROM products WHERE id=? AND active=1', [String(b.product_id || '').trim()]);
  if (!prod) throw httpError(404, 'المنتج غير موجود في الكتالوج');

  const existing = await db.get('SELECT * FROM storefront_listings WHERE product_id=?', [prod.id]);
  const t = nowIso();
  const publicTitle = String(b.public_title || (existing && existing.public_title) || prod.name).trim().slice(0, 180);
  const publicDesc = String(b.public_description !== undefined ? b.public_description : (existing ? existing.public_description : '')).trim().slice(0, 600);
  const badge = String(b.badge_text !== undefined ? b.badge_text : (existing ? existing.badge_text : '')).trim().slice(0, 60);
  const imageUrl = String(b.image_url !== undefined ? b.image_url : (existing ? existing.image_url : '')).trim().slice(0, 400);
  const priceOverride = b.display_price_override !== undefined ? roundMoney(Math.max(0, Number(b.display_price_override) || 0)) : (existing ? Number(existing.display_price_override) : 0);
  const featured = b.featured !== undefined ? (b.featured ? 1 : 0) : (existing ? existing.featured : 0);
  const published = b.published !== undefined ? (b.published ? 1 : 0) : (existing ? existing.published : 1);
  const sortOrder = b.sort_order !== undefined ? Math.trunc(Number(b.sort_order) || 100) : (existing ? existing.sort_order : 100);

  if (existing) {
    await db.run(
      'UPDATE storefront_listings SET public_title=?, public_description=?, badge_text=?, image_url=?, display_price_override=?, featured=?, published=?, sort_order=?, updated_by=?, updated_at=? WHERE id=?',
      [publicTitle, publicDesc, badge, imageUrl, priceOverride, featured, published, sortOrder, actor.id, t, existing.id]
    );
    return db.get('SELECT * FROM storefront_listings WHERE id=?', [existing.id]);
  }

  const id = uid();
  let slug = slugify(b.slug || prod.sku || prod.name, id);
  if (await db.get('SELECT id FROM storefront_listings WHERE slug=?', [slug])) slug = slug + '-' + id.slice(0, 5);
  await db.run(
    'INSERT INTO storefront_listings (id,product_id,slug,public_title,public_description,badge_text,image_url,display_price_override,featured,published,sort_order,updated_by,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
    [id, prod.id, slug, publicTitle, publicDesc, badge, imageUrl, priceOverride, featured, published, sortOrder, actor.id, t, t]
  );
  return db.get('SELECT * FROM storefront_listings WHERE id=?', [id]);
}

async function createPublicOrder({ body }) {
  const b = body || {};
  const sourceRef = String(b.source_ref || '').trim();
  if (sourceRef) {
    const dup = await db.get('SELECT id, order_no FROM storefront_orders WHERE source_ref=?', [sourceRef]);
    if (dup) throw httpError(409, `تم استلام هذا الطلب مسبقاً (${dup.order_no})`);
  }

  const branchId = String(b.branch_id || 'abutamim').trim().toLowerCase();
  const branch = await db.get('SELECT * FROM branches WHERE id=? AND active=1', [branchId]);
  if (!branch) throw httpError(404, 'الفرع المختار غير موجود أو غير نشط');

  const customerName = String(b.customer_name || '').trim().slice(0, 120);
  const customerPhone = normPhone(b.customer_phone);
  if (!customerName || customerPhone.length < 7) throw httpError(400, 'أدخل اسم العميل ورقم هاتف صحيح للتواصل');

  const itemsIn = Array.isArray(b.items) ? b.items : [];
  if (!itemsIn.length) throw httpError(400, 'سلة الطلب فارغة — اختر منتجاً واحداً على الأقل');

  const cfg = await getCurrencyConfig(db);
  const currency = normCurrency(b.currency || cfg.baseCurrency, cfg.baseCurrency);
  const fxRate = rateBetween(currency, cfg.baseCurrency, cfg.rates);
  const deliveryType = b.delivery_type === 'delivery' ? 'delivery' : 'pickup';
  const deliveryAddress = String(b.delivery_address || '').trim().slice(0, 240);
  if (deliveryType === 'delivery' && !deliveryAddress) throw httpError(400, 'أدخل عنوان التوصيل داخل عدن');

  const prepared = [];
  let totalAmount = 0;

  for (const raw of itemsIn) {
    const row = await db.get(
      'SELECT sl.*, p.name AS product_name, p.price_currency, p.retail_price, p.active AS prod_active FROM storefront_listings sl JOIN products p ON p.id=sl.product_id WHERE sl.product_id=? AND sl.published=1 AND p.active=1',
      [String(raw.product_id || '').trim()]
    );
    if (!row) throw httpError(404, `المنتج غير متاح في المتجر العام (${raw.product_id})`);
    const qty = Math.trunc(Number(raw.qty) || 1);
    if (!Number.isFinite(qty) || qty <= 0 || qty > 20) throw httpError(400, 'الكمية غير صالحة (1–20)');

    const stock = await db.get('SELECT qty_on_hand FROM branch_stock WHERE branch_id=? AND product_id=?', [branch.id, row.product_id]);
    if (!stock || Number(stock.qty_on_hand) < qty) {
      throw httpError(400, `الكمية المطلوبة من (${row.public_title}) غير متوفرة حالياً في فرع ${branch.name}`);
    }

    const basePriceAmt = Number(row.display_price_override) > 0 ? Number(row.display_price_override) : (Number(row.retail_price) || 0);
    const unitPrice = convert(basePriceAmt, row.price_currency || 'SAR', currency, cfg.rates);
    const lineTotal = roundMoney(unitPrice * qty);
    const baseLineTotal = roundMoney(lineTotal * fxRate);
    totalAmount = roundMoney(totalAmount + lineTotal);
    prepared.push({ productId: row.product_id, productName: row.public_title || row.product_name, qty, unitPrice, lineTotal, baseLineTotal });
  }

  const baseTotalAmount = roundMoney(totalAmount * fxRate);
  // order_no is a human reference only (never a tracking credential); give it
  // 40 random bits to avoid collisions/guessing. tracking_token is the sole
  // public tracking credential: 256 random bits, shown once to the buyer.
  const orderId = uid();
  const orderNo = 'WEB-' + adenDateStr().replace(/-/g, '') + '-' + crypto.randomBytes(5).toString('hex').toUpperCase();
  const trackingToken = crypto.randomBytes(32).toString('hex'), t = nowIso();
  const linesTxt = prepared.map((it) => `• ${it.productName} × ${it.qty} (${it.lineTotal} ${currency})`).join('\n');
  const waMsg = [
    `طلب جديد من المتجر الإلكتروني — ${orderNo}`,
    `الفرع: ${branch.name}`,
    `العميل: ${customerName} (${customerPhone})`,
    `الاستلام: ${deliveryType === 'delivery' ? 'توصيل — ' + deliveryAddress : 'استلام من الفرع'}`,
    linesTxt,
    `الإجمالي: ${totalAmount} ${currency} (${baseTotalAmount} ${cfg.baseCurrency})`,
  ].join('\n');
  const waUrl = buildWhatsappUrl(branch.whatsapp, waMsg);

  await db.run(
    "INSERT INTO storefront_orders (id,order_no,tracking_token,branch_id,source_ref,customer_name,customer_phone,customer_whatsapp,delivery_type,delivery_address,currency,fx_rate_at_txn,base_currency,total_amount,base_total_amount,status,whatsapp_url,notes,handled_by,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'new',?,?,'',?,?)",
    [orderId, orderNo, trackingToken, branch.id, sourceRef, customerName, customerPhone, normPhone(b.customer_whatsapp || customerPhone), deliveryType, deliveryAddress, currency, fxRate, cfg.baseCurrency, totalAmount, baseTotalAmount, waUrl, String(b.notes || '').trim().slice(0, 300), t, t]
  );

  for (const it of prepared) {
    await db.run(
      'INSERT INTO storefront_order_items (id,order_id,product_id,product_name,qty,unit_price,line_total,base_line_total,created_at) VALUES (?,?,?,?,?,?,?,?,?)',
      [uid(), orderId, it.productId, it.productName, it.qty, it.unitPrice, it.lineTotal, it.baseLineTotal, t]
    );
  }

  return getPublicOrderTracking(trackingToken);
}

async function getPublicOrderTracking(token) {
  // Token only: order_no is sequential-ish/guessable and must never grant
  // access on its own. Legacy 24-hex tokens keep working; new ones are 64-hex.
  const clean = String(token || '').trim().toLowerCase();
  if (!/^[0-9a-f]{24,64}$/.test(clean)) return null;
  const order = await db.get(
    'SELECT o.*, b.name AS branch_name, b.address AS branch_address, b.phones AS branch_phones FROM storefront_orders o JOIN branches b ON b.id=o.branch_id WHERE o.tracking_token=?',
    [clean]
  );
  if (!order) return null;
  const items = await db.all('SELECT product_id, product_name, qty, unit_price, line_total FROM storefront_order_items WHERE order_id=?', [order.id]);
  return {
    order: {
      id: order.id, order_no: order.order_no, tracking_token: order.tracking_token,
      branch_id: order.branch_id, branch_name: order.branch_name, branch_address: order.branch_address, branch_phones: order.branch_phones,
      customer_name: order.customer_name, delivery_type: order.delivery_type,
      currency: order.currency, total_amount: Number(order.total_amount),
      base_currency: order.base_currency, base_total_amount: Number(order.base_total_amount),
      status: order.status, status_label: STOREFRONT_ORDER_LABELS[order.status] || order.status,
      whatsapp_url: order.whatsapp_url, created_at: order.created_at, updated_at: order.updated_at,
    },
    items,
  };
}

async function verifyPublicWarranty(code) {
  const raw = String(code || '').trim(), upper = raw.toUpperCase(), cleanDigits = raw.replace(/[\s-]+/g, '');
  const row = await db.get(
    'SELECT w.warranty_no, w.verification_code, w.imei1, w.warranty_days, w.start_date, w.end_date, w.status, p.name AS product_name, b.name AS branch_name FROM warranties w JOIN products p ON p.id=w.product_id JOIN branches b ON b.id=w.branch_id WHERE w.warranty_no=? OR w.verification_code=? OR w.imei1=? ORDER BY w.created_at DESC LIMIT 1',
    [upper, upper, cleanDigits]
  );
  if (!row) return null;
  const w = enrichWarranty(row);
  return {
    warranty_no: w.warranty_no, product_name: w.product_name, branch_name: w.branch_name,
    imei_masked: w.imei1 ? ('***' + w.imei1.slice(-6)) : '',
    start_date: w.start_date, end_date: w.end_date, warranty_days: w.warranty_days,
    status: w.effective_status, is_valid: w.is_valid,
  };
}

async function updateOrderStatus({ orderId, status, notes, actor }) {
  const cur = await db.get('SELECT * FROM storefront_orders WHERE id=?', [orderId]);
  if (!cur) throw httpError(404, 'الطلب غير موجود');
  const next = String(status || '').trim();
  if (!STOREFRONT_ORDER_STATUSES.includes(next)) throw httpError(400, 'حالة الطلب غير صالحة');
  await db.run(
    'UPDATE storefront_orders SET status=?, notes=?, handled_by=?, updated_at=? WHERE id=?',
    [next, notes !== undefined ? String(notes).trim().slice(0, 300) : cur.notes, actor.id, nowIso(), cur.id]
  );
  return getPublicOrderTracking(cur.tracking_token);
}


const DEFAULT_MAINTENANCE_PRICES = [
  { id: 'mp-screen-sam', service: 'تبديل شاشة سامسونج أصلية / OLED', price_sar: '80 - 450', category: 'هاردوير' },
  { id: 'mp-screen-iph', service: 'تبديل شاشة آيفون (أصلية / وكالة)', price_sar: '110 - 650', category: 'هاردوير' },
  { id: 'mp-battery', service: 'تبديل بطارية أصلية مع ضمان', price_sar: '35 - 120', category: 'هاردوير' },
  { id: 'mp-charge', service: 'إصلاح أو تبديل مدخل الشحن', price_sar: '25 - 75', category: 'هاردوير' },
  { id: 'mp-flash', service: 'تفليش وتحديث نظام رسمي (سوفتوير)', price_sar: '25 - 60', category: 'برمجة' },
  { id: 'mp-backup', service: 'نقل البيانات وعمل نسخة احتياطية كاملة', price_sar: '20 - 50', category: 'برمجة' },
];

async function lookupPublicRepairStatus({ branchId, code, phone }) {
  const cleanCode = String(code || '').trim().toUpperCase();
  const cleanPhone9 = last9Phone(phone);
  const cleanBr = String(branchId || '').trim().toLowerCase();
  if (!cleanCode || cleanPhone9.length < 7) return { found: false };
  const params = [cleanCode];
  let sql = 'SELECT rt.*, b.name AS branch_name FROM repair_tickets rt JOIN branches b ON b.id=rt.branch_id WHERE UPPER(rt.ticket_no)=?';
  if (cleanBr) { sql += ' AND rt.branch_id=?'; params.push(cleanBr); }
  const rows = await db.all(sql, params);
  const match = rows.find((r) => last9Phone(r.customer_phone) === cleanPhone9 || last9Phone(r.customer_whatsapp) === cleanPhone9);
  if (!match) return { found: false };
  const { REPAIR_STATUS_LABELS } = require('../../config/constants');
  return {
    found: true,
    ticket: {
      ticket_no: match.ticket_no, branch_id: match.branch_id, branch_name: match.branch_name,
      status: match.status, status_label: REPAIR_STATUS_LABELS[match.status] || match.status,
      device_model: [match.device_brand, match.device_model].filter(Boolean).join(' '),
      reported_issue: match.reported_issue, total_base: Number(match.total_base) || 0,
      due_base: Number(match.due_base) || 0, base_currency: match.base_currency || 'SAR',
      estimated_ready_at: match.estimated_ready_at || '', created_at: match.created_at,
    },
  };
}

async function getPublicMaintenancePrices() {
  const cfg = await getCurrencyConfig(db);
  return { base_currency: cfg.baseCurrency, rates: cfg.rates, items: DEFAULT_MAINTENANCE_PRICES.map((x) => ({ ...x, price_sar: cleanMaintenancePrice(x.price_sar) })) };
}

module.exports = {
  lookupPublicRepairStatus, getPublicMaintenancePrices, getPublicBranches, getPublicCatalog, upsertListing, createPublicOrder, getPublicOrderTracking, verifyPublicWarranty, updateOrderStatus };
