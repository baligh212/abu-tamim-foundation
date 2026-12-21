'use strict';
const { askAssistant, generateInsights } = require('./ai.service');
const { httpError } = require('../../shared/http');

async function callExternalLlmIfConfigured(prompt, erpAnswer) {
  const gemKey = String(process.env.GEMINI_API_KEY || '').trim();
  const openAiKey = String(process.env.OPENAI_API_KEY || '').trim();
  const sysPrompt = 'أنت مساعد ذكي رسمي لمنظومة محلات أبوتميم للهواتف الذكية (عدن). أجب باختصار ودقة بالعربية اعتماداً على بيانات النظام الحية التالية فقط:\n' + erpAnswer;

  if (gemKey) {
    try {
      const model = process.env.GEMINI_MODEL || 'gemini-2.5-flash';
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 9000);
      const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(gemKey)}`, {
        method: 'POST', signal: ctrl.signal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: sysPrompt + '\n\nسؤال المستخدم: ' + prompt }] }] }),
      });
      clearTimeout(t);
      if (r.ok) {
        const d = await r.json();
        const txt = d && d.candidates && d.candidates[0] && d.candidates[0].content && d.candidates[0].content.parts && d.candidates[0].content.parts[0] && d.candidates[0].content.parts[0].text;
        if (txt) return { answer: txt.trim(), provider: 'gemini:' + model };
      }
    } catch (e) {}
  }

  if (openAiKey) {
    try {
      const base = (process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1').replace(/\/$/, '');
      const model = process.env.OPENAI_MODEL || 'gpt-4o-mini';
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 9000);
      const r = await fetch(`${base}/chat/completions`, {
        method: 'POST', signal: ctrl.signal,
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + openAiKey },
        body: JSON.stringify({ model, messages: [{ role: 'system', content: sysPrompt }, { role: 'user', content: prompt }] }),
      });
      clearTimeout(t);
      if (r.ok) {
        const d = await r.json();
        const txt = d && d.choices && d.choices[0] && d.choices[0].message && d.choices[0].message.content;
        if (txt) return { answer: txt.trim(), provider: 'openai:' + model };
      }
    } catch (e) {}
  }
  return { answer: erpAnswer, provider: 'local_erp_engine' };
}

async function handleUniversalAgent({ body, branchId, actor }) {
  const b = body || {};
  // MCP JSON-RPC 2.0 compatibility (tools/list & tools/call)
  if (b.jsonrpc === '2.0' && b.method) {
    if (b.method === 'tools/list') {
      return {
        jsonrpc: '2.0', id: b.id ?? null,
        result: {
          tools: [
            { name: 'erp_ask', description: 'استعلام حي عن مبيعات ومخزون وديون وصيانة محلات أبوتميم (SAR)', inputSchema: { type: 'object', properties: { prompt: { type: 'string' }, branch_id: { type: 'string' } }, required: ['prompt'] } },
            { name: 'erp_insights', description: 'التوصيات والتنبيهات الذكية للمنظومة', inputSchema: { type: 'object', properties: { branch_id: { type: 'string' } } } },
          ],
        },
      };
    }
    if (b.method === 'tools/call') {
      const toolName = b.params && b.params.name;
      const args = (b.params && b.params.arguments) || {};
      const targetBr = branchId || args.branch_id || null;
      if (toolName === 'erp_insights') {
        const ins = await generateInsights({ branchId: targetBr });
        return { jsonrpc: '2.0', id: b.id ?? null, result: { content: [{ type: 'text', text: JSON.stringify(ins) }] } };
      }
      const res = await askAssistant({ branchId: targetBr, prompt: args.prompt || 'ملخص اليوم', actor });
      return { jsonrpc: '2.0', id: b.id ?? null, result: { content: [{ type: 'text', text: res.answer }] } };
    }
    throw httpError(400, `Unsupported MCP method: ${b.method}`);
  }

  // Telegram Bot update or generic omnichannel message (ChatGPT/Dify/Copilot/WhatsApp)
  const prompt = String(
    (b.message && b.message.text) || b.prompt || b.question || b.query || b.text || b.input || ''
  ).trim();
  if (!prompt) throw httpError(400, 'أدخل نص الاستعلام (prompt / message / query)');
  const channel = String(b.channel || (b.message && b.message.chat ? 'telegram' : 'rest')).trim();
  const baseRes = await askAssistant({ branchId, prompt, actor });
  const enhanced = await callExternalLlmIfConfigured(prompt, baseRes.answer);
  return {
    ok: true,
    channel,
    provider: enhanced.provider,
    intent: baseRes.intent,
    scope_branch_id: baseRes.scope_branch_id,
    answer: enhanced.answer,
    context: baseRes.context,
    created_at: baseRes.created_at,
  };
}

module.exports = { handleUniversalAgent };
