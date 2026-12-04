import {HttpError} from '../http-error';
import {hasPerm} from '../perms-shared';
import {canCancelRepair} from '../auth-roles';
import {postgresRelation,postgresEffectivePermissions,type Scope} from './postgres-auth';
import {pgRecord,pgText} from './pg-customer-finance';
import {safePostgresInteger,type PostgresDatabase} from './postgres';
import {capturePostgresFinancialDocument} from './postgres-financial-events';

export async function postgresCancellationPosition(db:PostgresDatabase,schema:string,ticket:number){
 const row=(await db.query(`SELECT ${postgresRelation(schema,'pg_repair_cancellation_position')}($1) position`,[ticket])).rows[0],data=pgRecord(row.position);
 if(!Array.isArray(data.flags)||data.flags.some(flag=>typeof flag!=='string')||typeof data.requiresReview!=='boolean'||typeof data.open_timers!=='boolean'||typeof data.parts_cost!=='string'||typeof data.wip_amount!=='string')throw new HttpError(409,'مدارک لغو پذیرش نیازمند بررسی است.');
 return {...data,flags:data.flags as string[],requiresReview:data.requiresReview,open_timers:data.open_timers,parts_cost:data.parts_cost,wip_amount:data.wip_amount};
}
export async function preparePostgresCancellation(db:PostgresDatabase,schema:string,scope:Scope,ticket:number,command:number,note:unknown,ordinaryTransition:boolean){
 if(!db.isTransaction())throw Error('Cancellation requires its admitted writer transaction');
 if(!canCancelRepair(scope.session.user))throw new HttpError(403,'لغو پذیرش فقط برای مدیر تعمیرات یا مقام بالاتر مجاز است.');
 const reason=pgText(note,1000,true)!,position=await postgresCancellationPosition(db,schema,ticket),q=(name:string)=>postgresRelation(schema,name);
 if(position.open_timers)throw new HttpError(409,'ابتدا زمان‌سنج‌های باز را پایان دهید تا سابقهٔ کار حفظ شود.');
 if(position.flags.includes('large_history_review'))throw new HttpError(409,'سوابق بزرگ پذیرش به بررسی دسته‌ای کامل پیش از لغو نیاز دارد.');
 let wip:number,cost:number;try{wip=safePostgresInteger(position.wip_amount);cost=safePostgresInteger(position.parts_cost);}catch{throw new HttpError(409,'بهای قطعات و WIP خارج از محدودهٔ دقیق است و به بررسی مستقل نیاز دارد.');}if(wip<0||cost<0)throw new HttpError(409,'بهای قطعات و WIP نیازمند تطبیق مستقل است.');
 if((position.requiresReview||!ordinaryTransition)&&!hasPerm(await postgresEffectivePermissions(db,schema,scope.session.user.id,scope.session.user.role),'finance.manage'))throw new HttpError(403,'لغو پذیرش دارای سابقهٔ مالی یا کار، به مجوز مدیریت مالی نیاز دارد.');
 await db.query(`INSERT INTO ${q('pg_repair_cancellations')}(work_id,ticket_id,branch_id,actor_id,reason,evidence_json,evidence_hash) VALUES($1,$2,$3,$4,$5,$6::jsonb,encode(sha256(convert_to($6::jsonb::text,'UTF8')),'hex'))`,[command,ticket,scope.branchId,scope.session.user.id,reason,JSON.stringify(position)]);
 return {reason,position,wip};
}
export async function finishPostgresCancellation(db:PostgresDatabase,schema:string,scope:Scope,ticket:number,command:number,evidence:Awaited<ReturnType<typeof preparePostgresCancellation>>){
 if(!db.isTransaction())throw Error('Cancellation completion requires its writer transaction');
 const q=(name:string)=>postgresRelation(schema,name),event=await capturePostgresFinancialDocument(db,schema,'repair',ticket,'cancellation',scope.session.user.id,scope.branchId!,evidence.wip);
 await db.query(`UPDATE ${q('pg_repair_cancellations')} SET financial_event_id=$1 WHERE work_id=$2`,[event,command]);
 await db.query(`INSERT INTO ${q('audit_logs')}(user_id,action,entity,entity_id,branch_id,"after") VALUES($1,'cancel_review','repair_cancellation',$2,$3,$4)`,[scope.session.user.id,ticket,scope.branchId,JSON.stringify({reason:evidence.reason,work_id:command,financial_event_id:event,source:evidence.position})]);
}
