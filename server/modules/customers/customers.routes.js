'use strict';
const express = require('express');
const db = require('../../db/client');
const { uid, nowIso } = require('../../shared/crypto');
const { ah, txh, httpError } = require('../../shared/http');
const { requireAuth } = require('../../middleware/auth');
const { enforceBranchScope, assertRecordBranch } = require('../../middleware/branch-scope');
const { requirePerm } = require('../../middleware/rbac');
const { writeAudit } = require('../../middleware/audit');

function createCustomersRouter() {
  const r = express.Router();
  r.get('/', requireAuth, enforceBranchScope, requirePerm('crm','read'), ah(async (req,res)=>{
    const conds=['active=1'], params=[];
    if (req.branchScope) { conds.push('branch_id=?'); params.push(req.branchScope); }
    if (req.query.q) { const q='%'+String(req.query.q).trim()+'%'; conds.push('(name LIKE ? OR phone LIKE ? OR whatsapp LIKE ? OR code LIKE ?)'); params.push(q,q,q,q); }
    const rows = await db.all(`SELECT * FROM customers WHERE ${conds.join(' AND ')} ORDER BY created_at DESC LIMIT 200`, params);
    res.json({ok:true,count:rows.length,customers:rows});
  }));
  r.post('/', requireAuth, enforceBranchScope, requirePerm('crm','create'), txh(async (req,res)=>{
    const b=req.body||{};
    const branch_id = req.user.is_super_admin ? String(b.branch_id||'').trim() : req.user.branch_id;
    const name=String(b.name||'').trim();
    if(!branch_id||!name) throw httpError(400,'الفرع واسم العميل مطلوبان');
    if(!(await db.get('SELECT id FROM branches WHERE id=?',[branch_id]))) throw httpError(400,'الفرع غير موجود');
    const id=uid(), t=nowIso(), code='CUS-'+Date.now().toString(36).toUpperCase()+'-'+id.slice(0,4).toUpperCase();
    await db.run(`INSERT INTO customers (id,branch_id,code,name,phone,whatsapp,national_id,address,credit_limit_base,balance_base,notes,active,created_by,created_at,updated_at)
      VALUES (?,?,?,?,?,?,?,?,?,0,?,1,?,?,?)`,
      [id,branch_id,code,name,String(b.phone||''),String(b.whatsapp||b.phone||''),String(b.national_id||''),String(b.address||''),Math.max(0,Number(b.credit_limit_base||0)),String(b.notes||''),req.user.username,t,t]);
    const customer=await db.get('SELECT * FROM customers WHERE id=?',[id]);
    await writeAudit(req,{action:'create',entityType:'customer',entityId:id,branchId:branch_id,summary:'إنشاء عميل '+code,after:customer});
    res.status(201).json({ok:true,customer});
  }));
  r.get('/:id', requireAuth, enforceBranchScope, requirePerm('crm','read'), ah(async (req,res)=>{
    const customer=await db.get('SELECT * FROM customers WHERE id=?',[req.params.id]);
    if(!customer) throw httpError(404,'العميل غير موجود');
    if(!assertRecordBranch(req,customer.branch_id)) throw httpError(403,'خارج نطاق فرعك');
    const [sales,installments,service_jobs,warranties] = await Promise.all([
      db.all('SELECT * FROM sales_invoices WHERE customer_id=? ORDER BY created_at DESC LIMIT 100',[customer.id]),
      db.all('SELECT * FROM installment_plans WHERE customer_id=? ORDER BY created_at DESC LIMIT 100',[customer.id]),
      db.all('SELECT * FROM service_jobs WHERE customer_id=? OR (customer_id=\'\' AND branch_id=? AND customer_phone<>\'\' AND customer_phone=?) ORDER BY created_at DESC LIMIT 100',[customer.id,customer.branch_id,customer.phone]),
      db.all('SELECT * FROM warranties WHERE customer_id=? ORDER BY created_at DESC LIMIT 100',[customer.id]).catch(()=>[]),
    ]);
    // Totals kept per currency, never merged across currencies
    const totals_by_currency={};
    for(const s of sales){ const c=s.currency||s.sale_currency||''; if(c) totals_by_currency[c]=(totals_by_currency[c]||0)+Number(s.total||s.total_amount||0); }
    res.json({ok:true,customer,sales,installments,service_jobs,warranties,totals_by_currency});
  }));
  r.patch('/:id', requireAuth, enforceBranchScope, requirePerm('crm','update'), txh(async (req,res)=>{
    const cur=await db.get('SELECT * FROM customers WHERE id=?',[req.params.id]);
    if(!cur) throw httpError(404,'العميل غير موجود');
    if(!assertRecordBranch(req,cur.branch_id)) throw httpError(403,'خارج نطاق فرعك');
    const b=req.body||{};
    const next={name:b.name!==undefined?String(b.name).trim():cur.name,phone:b.phone!==undefined?String(b.phone):cur.phone,
      whatsapp:b.whatsapp!==undefined?String(b.whatsapp):cur.whatsapp,address:b.address!==undefined?String(b.address):cur.address,
      notes:b.notes!==undefined?String(b.notes):cur.notes,active:b.active!==undefined?(b.active?1:0):cur.active};
    if(!next.name) throw httpError(400,'اسم العميل مطلوب');
    await db.run('UPDATE customers SET name=?,phone=?,whatsapp=?,address=?,notes=?,active=?,updated_at=? WHERE id=?',
      [next.name,next.phone,next.whatsapp,next.address,next.notes,next.active,nowIso(),cur.id]);
    const customer=await db.get('SELECT * FROM customers WHERE id=?',[cur.id]);
    await writeAudit(req,{action:'update',entityType:'customer',entityId:cur.id,branchId:cur.branch_id,summary:'تحديث عميل '+cur.code,before:cur,after:customer});
    res.json({ok:true,customer});
  }));
  return r;
}
module.exports={createCustomersRouter};
