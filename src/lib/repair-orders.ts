import {orderDate} from './repair-orders-shared';
import type {DatabaseSync, SQLInputValue} from 'node:sqlite';
import type {Session} from './auth';
import {requirePerm} from './api';
import {activeBranch, branchWhere} from './branch';
import {repairReadAssignedOnly} from './repair-workflow';
import {resolvePaging} from './pagination';

export type OrderSearch = Record<string,string|undefined>;
export type RepairOrder = {
 id:number;number:string;customer_id:number;status_name:string;status_color:string;priority:string;
 first_name:string|null;last_name:string|null;salutation:string|null;mobile:string|null;
 brand:string|null;model:string|null;type:string;serial:string|null;imei:string|null;
 tech_name:string|null;avatar_color:string|null;branch_name:string;source:string|null;problem:string|null;
 created_at:string;estimated_completion:string|null;delivered_at:string|null;delivered_by_name:string|null;
 group_receipt_id:string|null;
};

/** Delivery evidence keeps historical deliveries out of the live intake even after a status correction. */
export const completedOrderSql = "(s.name='Delivered' OR t.delivered_at IS NOT NULL)";


export function listRepairOrders(db:DatabaseSync,session:Session,cookie:string|undefined,sp:OrderSearch,completed=false){
 requirePerm(session,'repairs.view');
 const scope=branchWhere(activeBranch(session,cookie),'t'),params:SQLInputValue[]=[...scope.params];
 let where=`${scope.sql} AND ${completed?'':'NOT '}${completedOrderSql}`;
 const mine=sp.mine==='1'||repairReadAssignedOnly(session);
 if(mine){where+=' AND (t.technician_id=? OR t.technician2_id=?)';params.push(session.user.id,session.user.id);}
 if(!completed&&sp.status){where+=' AND s.name=?';params.push(sp.status);}
 if(!completed&&sp.delayed==='1')where+=" AND t.estimated_completion < datetime('now') AND s.is_open=1";
 const q=(sp.q??'').trim().slice(0,200);
 if(q){where+=" AND (t.number LIKE ? OR trim(COALESCE(c.first_name,'')||' '||COALESCE(c.last_name,'')) LIKE ? OR trim(COALESCE(d.brand,'')||' '||COALESCE(d.model,'')) LIKE ? OR c.mobile LIKE ? OR d.serial LIKE ? OR d.imei LIKE ?)";params.push(...Array<SQLInputValue>(6).fill('%'+q+'%'));}
 const from=completed?orderDate(sp.from):null,to=completed?orderDate(sp.to):null;
 const invalidDates=completed&&!!(sp.from&&!from||sp.to&&!to||from&&to&&from>to);
 if(invalidDates)where+=' AND 0';
 if(from){where+=' AND date(t.delivered_at)>=date(?)';params.push(from);}
 if(to){where+=' AND date(t.delivered_at)<=date(?)';params.push(to);}
 const joins=`FROM repair_tickets t JOIN repair_statuses s ON s.id=t.status_id JOIN customers c ON c.id=t.customer_id JOIN devices d ON d.id=t.device_id LEFT JOIN users u ON u.id=t.technician_id LEFT JOIN users receiver ON receiver.id=t.delivered_by JOIN branches b ON b.id=t.branch_id`;
 const total=Number(db.prepare(`SELECT COUNT(*) n ${joins} WHERE ${where}`).get(...params)?.n??0);
 const paging=resolvePaging(sp,total);
 const tickets=db.prepare(`SELECT t.id,t.number,t.customer_id,t.priority,t.source,t.problem,t.created_at,t.estimated_completion,t.delivered_at,t.group_receipt_id,s.name status_name,s.color status_color,c.first_name,c.last_name,c.salutation,c.mobile,d.brand,d.model,d.type,d.serial,d.imei,u.name tech_name,u.avatar_color,receiver.name delivered_by_name,b.name branch_name ${joins} WHERE ${where} ORDER BY ${completed?'t.delivered_at DESC, ':''}t.created_at DESC,t.id DESC LIMIT ? OFFSET ?`).all(...params,paging.perPage,paging.offset) as RepairOrder[];
 const statuses=db.prepare("SELECT id,name,color FROM repair_statuses WHERE name!='Delivered' ORDER BY sort,id").all() as Array<{id:number;name:string;color:string}>;
 return {tickets,statuses,...paging,assignedOnly:mine,invalidDates};
}
