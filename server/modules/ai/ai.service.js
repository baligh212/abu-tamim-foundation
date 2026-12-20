'use strict';
const db = require('../../db/client');
const { uid, nowIso } = require('../../shared/crypto');
const { getCurrencyConfig, convert } = require('../../shared/currency');
const { httpError } = require('../../shared/http');
const { roundMoney } = require('../../shared/validators');
const { getSmartDashboard } = require('../reports/reports.service');

function detectIntent(prompt) {
  const p = String(prompt || '').toLowerCase();
  if (/مخزون|نقص|إعادة طلب|شراء|stock|reorder|low/.test(p)) return 'low_stock_reorder';
  if (/صيانة|برمجة|مهجور|تسعير|repair|quote|abandon/.test(p)) return 'repairs_followup';
  if (/دين|ديون|قسط|أقساط|آجل|تحصيل|debt|installment|overdue/.test(p)) return 'debts_collection';
  if (/سعر|تسعيرة|هامش|ربح الصنف|price|margin/.test(p)) return 'price_quote_advisor';
  if (/ربح|مبيعات|إيراد|مصروف|صافي|profit|sales|revenue|pnl/.test(p)) return 'sales_summary';
  return 'general';
}

async function generateInsights({ branchId = null }) {
  const dash = await getSmartDashboard({ branchId, days: 30 });
  const p = dash.period;
  const recommendations = [];

  if (dash.low_stock.length) {
    recommendations.push({
      priority: 'high', area: 'inventory',
      title: `إعادة تموين عاجلة لـ ${dash.low_stock.length} صنف`,
      detail: `أبرز الأصناف المنخفضة: ${dash.low_stock.slice(0, 3).map((x) => `${x.product_name} (متاح ${x.qty_on_hand})`).join('، ')}.`,
    });
  }
  if (dash.overdue_installments.length || p.receivables_base > 0) {
    recommendations.push({
      priority: dash.overdue_installments.length ? 'high' : 'medium', area: 'collections',
      title: `متابعة التحصيل والذمم (${p.receivables_base} ${p.base_currency})`,
      detail: `يوجد ${dash.overdue_installments.length} قسط متأخر. يُنصح بإرسال تذكير واتساب وتحصيل الدفعات خلال الأسبوع.`,
    });
  }
  if (dash.pending_quotes.length || dash.abandoned_candidates_count > 0) {
    recommendations.push({
      priority: 'medium', area: 'repairs',
      title: 'تنشيط تذاكر الصيانة المعلّقة',
      detail: `${dash.pending_quotes.length} تسعيرة بانتظار رد واتساب، و${dash.abandoned_candidates_count} جهاز متأخر عن الاستلام.`,
    });
  }
  if (p.total_revenue_base > 0 && p.gross_margin_pct < 12) {
    recommendations.push({
      priority: 'medium', area: 'pricing',
      title: `هامش مجمل الربح منخفض نسبياً (${p.gross_margin_pct}%)`,
      detail: 'راجع سقف الخصم الممنوح وتكلفة الشراء التاريخية مقارنة بأسعار البيع الحالية.',
    });
  }
  if (!recommendations.length) {
    recommendations.push({
      priority: 'low', area: 'operations',
      title: 'مؤشرات الفرع مستقرة',
      detail: `إجمالي الإيرادات آخر 30 يوماً: ${p.total_revenue_base} ${p.base_currency} بصافي ربح ${p.net_profit_base} ${p.base_currency}.`,
    });
  }

  return { scope_branch_id: dash.scope_branch_id, base_currency: p.base_currency, generated_at: nowIso(), recommendations, metrics: p };
}

async function askAssistant({ branchId = null, prompt, actor }) {
  const cleanPrompt = String(prompt || '').trim().slice(0, 1000);
  if (!cleanPrompt) throw httpError(400, 'اكتب سؤالك للمساعد الذكي');

  const intent = detectIntent(cleanPrompt);
  const [dash, cfg] = await Promise.all([getSmartDashboard({ branchId, days: 30 }), getCurrencyConfig(db)]);
  const p = dash.period;
  let answer = '';
  let contextData = { intent, scope_branch_id: dash.scope_branch_id, base_currency: p.base_currency };

  if (intent === 'low_stock_reorder') {
    const list = dash.low_stock.slice(0, 5);
    contextData.low_stock = list;
    answer = list.length
      ? `لديك ${dash.low_stock.length} صنف يحتاج إعادة تموين في النطاق (${dash.scope_branch_id}):\n` +
        list.map((x, i) => `${i + 1}. ${x.product_name} (${x.sku}) — المتاح: ${x.qty_on_hand} / الحد الأدنى: ${x.reorder_level} — الكمية المقترحة للطلب: ${Math.max(5, (x.reorder_level * 2) - x.qty_on_hand)}`).join('\n')
      : `ممتاز! لا توجد أصناف تحت حد إعادة الطلب حالياً في النطاق (${dash.scope_branch_id}).`;
  } else if (intent === 'repairs_followup') {
    contextData.pending_quotes = dash.pending_quotes.length;
    contextData.abandoned_candidates = dash.abandoned_candidates_count;
    answer = `ملخص الصيانة والبرمجة (${dash.scope_branch_id}):\n• عدد التذاكر المنجزة/الجاهزة (30 يوماً): ${p.repairs_count} بإيراد ${p.repairs_revenue_base} ${p.base_currency}.\n• تسعيرات بانتظار موافقة واتساب: ${dash.pending_quotes.length}.\n• أجهزة جاهزة تجاوزت مهلة الحفظ: ${dash.abandoned_candidates_count}.`;
  } else if (intent === 'debts_collection') {
    contextData.receivables_base = p.receivables_base;
    contextData.payables_base = p.payables_base;
    contextData.overdue_installments = dash.overdue_installments.length;
    answer = `ملخص الديون والتحصيل (${dash.scope_branch_id}):\n• إجمالي الديون لنا (العملاء + الذمم): ${p.receivables_base} ${p.base_currency}.\n• إجمالي الديون علينا (الموردون + الالتزامات): ${p.payables_base} ${p.base_currency}.\n• أقساط متأخرة حالياً: ${dash.overdue_installments.length}.`;
  } else if (intent === 'price_quote_advisor') {
    const prods = await db.all('SELECT name, sku, cost_price, retail_price, price_currency FROM products WHERE active=1 ORDER BY created_at DESC LIMIT 5');
    contextData.sample_products = prods;
    answer = `أسعار الصرف المعتمدة حالياً: 1 USD = ${cfg.rates.usdToSar} SAR | 1 SAR = ${cfg.rates.sarToYer} YER.\n` +
      (prods.length
        ? 'تحليل هامش أحدث الأصناف:\n' + prods.map((pr) => {
          const costSar = convert(pr.cost_price, pr.price_currency, 'SAR', cfg.rates);
          const retSar = convert(pr.retail_price, pr.price_currency, 'SAR', cfg.rates);
          const margin = retSar > 0 ? roundMoney(((retSar - costSar) / retSar) * 100) : 0;
          return `• ${pr.name}: التكلفة ${costSar} SAR | البيع ${retSar} SAR (${convert(retSar, 'SAR', 'YER', cfg.rates)} YER) | الهامش ${margin}%`;
        }).join('\n')
        : 'أضف أصنافاً في الكتالوج لتحليل الهوامش.');
  } else {
    contextData.metrics = { revenue: p.total_revenue_base, gross_profit: p.gross_profit_base, expenses: p.expenses_base, payroll: p.payroll_base, net_profit: p.net_profit_base };
    answer = `الملخص التنفيذي للنطاق (${dash.scope_branch_id}) خلال آخر 30 يوماً بعملة الأساس (${p.base_currency}):\n• إجمالي الإيرادات (مبيعات + صيانة): ${p.total_revenue_base} ${p.base_currency}\n• تكلفة البضاعة والقطع (COGS): ${p.cogs_base} ${p.base_currency} | مجمل الربح: ${p.gross_profit_base} (${p.gross_margin_pct}%)\n• المصروفات: ${p.expenses_base} | الرواتب: ${p.payroll_base}\n• صافي الربح: ${p.net_profit_base} ${p.base_currency}\n• قيمة المخزون الحالي: ${p.inventory_value_base} ${p.base_currency} | التنبيهات النشطة: ${dash.alerts.length}`;
  }

  const id = uid(), t = nowIso();
  await db.run(
    "INSERT INTO ai_conversations (id,branch_id,user_id,intent,prompt_text,response_text,context_json,model_mode,created_at) VALUES (?,?,?,?,?,?,?,'local_erp_engine',?)",
    [id, branchId || 'ALL', actor.id, intent, cleanPrompt, answer, JSON.stringify(contextData).slice(0, 4000), t]
  );

  return {
    id, intent, model_mode: 'local_erp_engine',
    scope_branch_id: dash.scope_branch_id,
    answer, context: contextData, created_at: t,
  };
}

module.exports = { generateInsights, askAssistant };
