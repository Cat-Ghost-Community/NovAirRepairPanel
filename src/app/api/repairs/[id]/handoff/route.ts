import type {NextRequest} from 'next/server';
import {requireSession,requirePerm,readJson,ok,fail,validate} from '@/lib/api';
import {getDb} from '@/lib/db/schema';
import {requireRepairAccess} from '@/lib/repair-access';
import {managedCase,managedAction,managedController} from '@/lib/managed-repair';
import {canForUser,canUser} from '@/lib/auth';
import {repairWorkflow} from '@/lib/repair-workflow';
import {getSetting} from '@/lib/repair';

export async function GET(req:NextRequest,{params}:{params:Promise<{id:string}>}){
 try{
  const session=requireSession(req);requirePerm(session,'repairs.view');const id=validate.id((await params).id),db=getDb(),ticket=requireRepairAccess(session,id,req.cookies.get('repaid_branch')?.value),state=managedCase(db,id);
  const controller=managedController(db,session,Number(ticket.branch_id));
  const technicians=controller?db.prepare("SELECT id,name FROM users WHERE branch_id=? AND is_active=1 AND role IN ('technician','repair_manager') ORDER BY name LIMIT 500").all(Number(ticket.branch_id)):[];
  const approvers=controller?db.prepare("SELECT id,name,role FROM users WHERE is_active=1 AND (branch_id=? OR role IN ('owner','admin')) ORDER BY name LIMIT 500").all(Number(ticket.branch_id)).filter(user=>canForUser(String(user.role),'approvals.repair_estimate',Number(user.id))&&canForUser(String(user.role),'repairs.view',Number(user.id))&&user.id!==ticket.technician_id&&user.id!==ticket.technician2_id):[];
  const estimate=state?.estimate_id?db.prepare('SELECT id,number,status,total FROM estimates WHERE id=?').get(Number(state.estimate_id)):null;
  const token=state?.stage==='customer_approval'&&(controller||state.approver_id===session.user.id)?db.prepare('SELECT public_token FROM estimates WHERE id=?').get(Number(state.estimate_id))?.public_token:null;
  const origin=new URL(req.nextUrl.origin),host=req.headers.get('host');if(host)origin.host=host;
  const approval_url=token?new URL('/track/estimate/'+String(token),getSetting('public_base_url')||process.env.APP_ORIGIN||origin.origin).toString():null;
  const history=db.prepare('SELECT e.*,COALESCE(e.actor_name,u.name) actor_name FROM managed_repair_events e LEFT JOIN users u ON u.id=e.actor_id WHERE ticket_id=? ORDER BY e.id DESC LIMIT 50').all(id);
  const closed=db.prepare('SELECT s.category FROM repair_tickets t JOIN repair_statuses s ON s.id=t.status_id WHERE t.id=?').get(id)?.category==='closed';
  return ok({closed,state,mode:repairWorkflow(db,Number(ticket.branch_id)).mode,controller,technician:ticket.technician_id===session.user.id||ticket.technician2_id===session.user.id,approver:state?.approver_id===session.user.id&&canUser(session,'approvals.repair_estimate'),technicians,approvers,estimate,approval_url,history,open_timers:Number(db.prepare('SELECT COUNT(*) n FROM time_entries WHERE ticket_id=? AND ended_at IS NULL').get(id)?.n??0)});
 }catch(error){return fail(error);}
}
export async function POST(req:NextRequest,{params}:{params:Promise<{id:string}>}){
 try{const session=requireSession(req),id=validate.id((await params).id),body=await readJson(req);return ok(managedAction(getDb(),session,id,body,req.headers.get('idempotency-key'),req.cookies.get('repaid_branch')?.value));}catch(error){return fail(error);}
}
