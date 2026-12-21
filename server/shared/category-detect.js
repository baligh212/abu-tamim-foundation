'use strict';

const SPARE_RE = /شاش[ةه]|بطاري[ةه]|فلات[ةه]|كونكتر|مدخل شحن|بورد|مايك|سماعة داخل|كاميرا خلف|كاميرا امام|ظهر خلفي|ايسي|آيسي|ic\b|lcd|oled|flex|charging port/i;
const CHARGER_RE = /شاحن|كيبل|كابل|سلك|باور\s*بانك|بنك طاق|محول|ادابتر|أدابتر|توصيل[ةه]|adapter|cable|charger|power\s*bank|anker|pd\s*\d+w|gan/i;
const WEAR_RE = /ساع[ةه]|سماع[ةه]|ايربودز|آيربودز|بودز|باند|watch|airpods|buds|earbuds|headset|band/i;
const ACC_RE = /كفر|جراب|حافظ[ةه]|لصق[ةه]|استيكر|حماي[ةه]|زجاج|ستاند|حامل|ميموري|فلاش|ذاكر[ةه]|case|cover|glass|protector|holder|sd\s*card/i;
const PHONE_RE = /iphone|ايفون|آيفون|samsung|سامسونج|galaxy|جلاكسي|xiaomi|شاومي|redmi|ريدمي|poco|بوكو|oppo|اوبو|vivo|فيفو|realme|ريلمي|tecno|تكنو|infinix|انفنكس|huawei|هواوي|honor|هونر|nokia|نوكيا|pixel|بكسل|ipad|تاب|tablet|هاتف|جوال/i;

function detectCategoryFromName(name) {
  const s = String(name || '').trim();
  if (!s) return { category_id: 'phones', product_type: 'phone', is_serialized: true };
  if (SPARE_RE.test(s)) return { category_id: 'spare_parts', product_type: 'spare_part', is_serialized: false };
  if (CHARGER_RE.test(s)) return { category_id: 'chargers', product_type: 'accessory', is_serialized: false };
  if (WEAR_RE.test(s)) return { category_id: 'wearables', product_type: 'accessory', is_serialized: false };
  if (ACC_RE.test(s)) return { category_id: 'accessories', product_type: 'accessory', is_serialized: false };
  if (PHONE_RE.test(s)) return { category_id: 'phones', product_type: 'phone', is_serialized: true };
  return { category_id: 'accessories', product_type: 'accessory', is_serialized: false };
}

function cleanMaintenancePrice(val) {
  return String(val == null ? '' : val).replace(/ريال(?:\s*(?:سعودي|يمني))?/gi, '').replace(/\s+/g, ' ').trim();
}

function last9Phone(v) {
  const digits = String(v || '').replace(/\D/g, '');
  return digits.length >= 9 ? digits.slice(-9) : digits;
}

module.exports = { detectCategoryFromName, cleanMaintenancePrice, last9Phone };
