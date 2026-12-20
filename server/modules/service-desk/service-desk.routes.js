'use strict';
const express = require('express');
const db = require('../../db/client');
const { uid, nowIso } = require('../../shared/crypto');
const { ah, txh } = require('../../shared/http');
const { requireAuth } = require('../../middleware/auth');
const { enforceBranchScope, assertRecordBranch } = require('../../middleware/branch-scope');
const { requirePerm } = require('../../middleware/rbac');
const { writeAudit } = require('../../middleware/audit');

const TRANSITIONS = {
  received: ['diagnosing','cancelled'],
  diagnosing: ['awaiting_approval','in_progress','cancelled'],
  awaiting_approval: ['in_progress','cancelled'],
  in_progress: ['quality_check','awaiting_approval'],
  quality_check: ['ready','in_progress'],
  ready: ['delivered'],
  delivered: [], cancelled: [],
};

function createServiceDeskRouter() {
  const r = express.Router();
  r.get('/', requireAuth, enforceBranchScope, requirePerm('service_desk','read'), ah(async (req,res)=>{
    const rows = req.user.is_super_admin && !req.branchScope
      ? await db.all('SELECT * FROM service_jobs ORDER BY created_at DESC LIMIT 200')
      : await db.all('SELECT * FROM service_jobs WHERE branch_id=? ORDER BY created_at DESC LIMIT 200',[req.branchScope||req.user.branch_id]);
    res.json({ok:true,jobs:rows});
  }));
  r.post('/', requireAuth, enforceBranchScope, requirePerm('service_desk','create'), txh(async (req,res)=>{
    const b=req.body||{};
    const branch_id = req.user.is_super_admin ? String(b.branch_id||'').trim() : req.user.branch_id;
    const kind=String(b.kind||'').trim(), customer_name=String(b.customer_name||'').trim(), issue=String(b.issue||'').trim();
    if(!branch_id||!['hardware','software'].includes(kind)||!customer_name||!issue) return res.status(400).json({error:'الفرع والنوع واسم العميل ووصف العطل مطلوبة'});
    if(!(await db.get('SELECT id FROM branches WHERE id=?',[branch_id]))) return res.status(400).json({error:'الفرع غير موجود'});
    if(kind==='software' && !(b.ownership_proof && b.customer_consent && ['backup','no_backup'].includes(b.backup_choice) && b.data_loss_ack))
      return res.status(400).json({error:'البرمجة تتطلب إثبات ملكية وموافقة عميل وخيار نسخ احتياطي وإقرار مخاطر فقد البيانات'});
    const cur=String(b.estimate_currency||'').trim().toUpperCase();
    if(cur && !['YER','SAR','USD'].includes(cur)) return res.status(400).json({error:'عملة التقدير غير مدعومة'});
    const id=uid(), t=nowIso(), job_no='SRV-'+Date.now().toString(36).toUpperCase()+'-'+id.slice(0,4).toUpperCase();
    const customer_id=String(b.customer_id||'').trim(); if(customer_id){const cu=await db.get('SELECT id,branch_id FROM customers WHERE id=?',[customer_id]); if(!cu||cu.branch_id!==branch_id) return res.status(400).json({error:'العميل غير موجود في هذا الفرع'});}
    await db.run(`INSERT INTO service_jobs (id,branch_id,job_no,kind,status,customer_id,customer_name,customer_phone,device_brand,device_model,imei,issue,accessories,ownership_proof,customer_consent,backup_choice,data_loss_ack,estimated_amount,estimate_currency,received_by,assigned_to,created_at,updated_at)
      VALUES (?,?,?,?,'received',?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [id,branch_id,job_no,kind,customer_id,customer_name,String(b.customer_phone||''),String(b.device_brand||''),String(b.device_model||''),String(b.imei||''),issue,String(b.accessories||''),b.ownership_proof?1:0,b.customer_consent?1:0,String(b.backup_choice||''),b.data_loss_ack?1:0,b.estimated_amount==null?null:Number(b.estimated_amount),cur,req.user.username,String(b.assigned_to||''),t,t]);
    await db.run('INSERT INTO service_job_events (id,job_id,branch_id,from_status,to_status,note,actor,created_at) VALUES (?,?,?,\'\',\'received\',?,?,?)',[uid(),id,branch_id,'استلام',req.user.username,t]);
    const job=await db.get('SELECT * FROM service_jobs WHERE id=?',[id]);
    await writeAudit(req,{action:'create',entityType:'service_job',entityId:id,branchId:branch_id,summary:'استلام خدمة '+job_no,after:job});
    res.status(201).json({ok:true,job});
  }));
  r.patch('/:id/status', requireAuth, enforceBranchScope, requirePerm('service_desk','update'), txh(async (req,res)=>{
    const job=await db.get('SELECT * FROM service_jobs WHERE id=?',[req.params.id]);
    if(!job) return res.status(404).json({error:'أمر الخدمة غير موجود'});
    if(!assertRecordBranch(req,job.branch_id)) return res.status(403).json({error:'خارج نطاق فرعك'});
    const to=String((req.body||{}).status||'').trim();
    if(!(TRANSITIONS[job.status]||[]).includes(to)) return res.status(409).json({error:`انتقال غير مسموح: ${job.status} ← ${to}`});
    const t=nowIso();
    await db.run('UPDATE service_jobs SET status=?,assigned_to=?,updated_at=? WHERE id=?',[to,String((req.body||{}).assigned_to||job.assigned_to||''),t,job.id]);
    await db.run('INSERT INTO service_job_events (id,job_id,branch_id,from_status,to_status,note,actor,created_at) VALUES (?,?,?,?,?,?,?,?)',[uid(),job.id,job.branch_id,job.status,to,String((req.body||{}).note||''),req.user.username,t]);
    res.json({ok:true,job:await db.get('SELECT * FROM service_jobs WHERE id=?',[job.id])});
  }));
  r.get('/:id', requireAuth, enforceBranchScope, requirePerm('service_desk','read'), ah(async (req,res)=>{
    const job=await db.get('SELECT * FROM service_jobs WHERE id=?',[req.params.id]);
    if(!job) return res.status(404).json({error:'أمر الخدمة غير موجود'});
    if(!assertRecordBranch(req,job.branch_id)) return res.status(403).json({error:'خارج نطاق فرعك'});
    res.json({ok:true,job,events:await db.all('SELECT * FROM service_job_events WHERE job_id=? ORDER BY created_at ASC',[job.id])});
  }));
  return r;
}
module.exports={createServiceDeskRouter,TRANSITIONS};
