import {createHash,randomBytes} from 'node:crypto';
import {HttpError} from '../http-error';
import {postgresRelation} from './postgres-auth';
import {postgresDurableOperation} from './postgres-operations';
import {requirePostgresIdentity} from './pg-app-auth';
import {postgresRepairAccess} from './pg-repair-workflow';
import {PostgresDevicesRepository} from './pg-operational-profiles';
import {createPostgresRepairIntake,postgresRepairCredential} from './pg-repair-intake';
import {createPostgresReceiptInTransaction,lockPostgresCustomerFunds,pgId,pgMoney,pgRecord,pgText,postgresFinancialAudit,scopeFor} from './pg-customer-finance';
import type {PostgresDatabase} from './postgres';

type RepairGroupResult={group_id:string;tickets:Array<{id:number;number:string}>;receipt?:{id:number;number:string;event_id:number;amount:number;accounting_state:'posted'|'pending_review'}};
const deviceFields=['brand','model','model_number','sku','serial','imei','imei2','mac','asset_tag','color','ram','storage','cpu','gpu','os','os_version','carrier','condition','notes','purchase_date','warranty_until','battery_health','specs','custom_fields'];
const intakeFields=['repair_type','priority','source','problem','condition_notes','accessories','security_type','security_value','security_hint','estimated_completion','diagnostic_fee','tags','inspection','checklist','custom_answers'];
export async function createPostgresRepairGroup(db:PostgresDatabase,schema:string,token:string|undefined,branch:number|null,payload:unknown,key:string|null){
 const b=pgRecord(payload),customer=pgId(b.customer_id),target=await scopeFor(db,schema,token,'repairs.create',branch),q=(name:string)=>postgresRelation(schema,name);
 if(Object.keys(b).some(field=>!['customer_id','branch_id','devices','deposit','cash_receipt','technician_id','priority'].includes(field)))throw new HttpError(400,'فیلد درخواست گروهی معتبر نیست.');
 if(b.branch_id!=null&&pgId(b.branch_id)!==target)throw new HttpError(403,'شعبهٔ پذیرش با شعبهٔ فعال یکسان نیست.');
 if(pgMoney(b.deposit??0)>0)throw new HttpError(409,'دریافت گروه باید یک رسید نقدی مستند داشته باشد.');
 if(!Array.isArray(b.devices)||!b.devices.length||b.devices.length>100)throw new HttpError(400,'از یک تا صد دستگاه لازم است.');
 const devices=b.devices.map(pgRecord),seen=new Set<number>();
 for(const row of devices){if(Object.keys(row).some(field=>![...deviceFields,...intakeFields,'device_id','technician_id','deposit','type'].includes(field)))throw new HttpError(400,'فیلد دستگاه یا پذیرش معتبر نیست.');if(row.device_id!=null){const id=pgId(row.device_id);if(seen.has(id))throw new HttpError(400,'یک دستگاه را دوبار به یک گروه اضافه نکنید.');seen.add(id);}if(pgMoney(row.deposit??0)>0)throw new HttpError(409,'وجه گروه را با یک رسید مستقل ثبت کنید.');}
 const cash=b.cash_receipt==null?null:pgRecord(b.cash_receipt),amount=cash?pgMoney(cash.amount):0,reference=cash?pgText(cash.reference,500):null;
 if(cash&&Object.keys(cash).some(field=>!['amount','method','confirmed','reference'].includes(field)))throw new HttpError(400,'اطلاعات دریافت نقدی معتبر نیست.');
 if(cash&&(amount<=0||cash.method!=='cash'||cash.confirmed!==true||!reference||reference.length<5))throw new HttpError(400,'دریافت نقدی واقعی به مبلغ مثبت، تأیید صریح و مرجع مستند نیاز دارد.');
 if(cash)await requirePostgresIdentity(db,schema,token,'payments.create',target);
 // Device PINs are represented only by keyed identities in durable receipts.
 const identity={...b,devices:devices.map(row=>({...row,security_value:postgresRepairCredential(row.security_value).identity}))};
 return postgresDurableOperation<RepairGroupResult>(db,schema,token??'',{permission:'repairs.create',branchId:target,operation:'repair_group_create',scope:'business',key,payload:identity,authorizeReplay:async(_scope,result)=>{for(const ticket of result.tickets)await postgresRepairAccess(db,schema,token,target,ticket.id);if(result.receipt)await requirePostgresIdentity(db,schema,token,'payments.create',target);}},async scope=>{
  if(cash){await requirePostgresIdentity(db,schema,token,'payments.create',target);await db.query('SELECT pg_advisory_xact_lock(hashtext($1),hashtext($2))',[schema,'group-cash:'+target+':'+reference]);if((await db.query(`SELECT 1 FROM ${q('repair_group_receipts')} WHERE branch_id=$1 AND evidence_reference=$2`,[target,reference])).rowCount)throw new HttpError(409,'این مرجع دریافت قبلاً ثبت شده است؛ رسید موجود را بررسی کنید.');}
  await lockPostgresCustomerFunds(db,schema,customer);
  const group='G-'+randomBytes(16).toString('hex').toUpperCase();if((await db.query(`SELECT 1 FROM ${q('repair_tickets')} WHERE group_receipt_id=$1`,[group])).rowCount)throw new HttpError(409,'شناسهٔ گروه تکراری است.');
  await db.query(`SELECT set_config('repaid.intake_group',$1,true),set_config('repaid.intake_group_actor',$2,true),set_config('repaid.intake_group_transaction',pg_current_xact_id()::text,true)`,[group,String(scope.session.user.id)]);
  const tickets:Array<{id:number;number:string}>=[];
  for(const [index,row]of devices.entries()){
   const child=(kind:string)=>'group_'+kind+'_'+createHash('sha256').update(String(key)+':'+index).digest('hex').slice(0,48);
   let device=row.device_id==null?null:pgId(row.device_id);
   if(device==null){const fields={...Object.fromEntries(deviceFields.filter(field=>row[field]!==undefined).map(field=>[field,row[field]])),customer_id:customer,type:row.type==='phone'?'mobile':row.type??'other',force:false};device=(await new PostgresDevicesRepository(db,schema).create(token,target,fields,child('device'))).id;}
   const intake={...Object.fromEntries(intakeFields.filter(field=>row[field]!==undefined).map(field=>[field,row[field]])),customer_id:customer,device_id:device,priority:row.priority??b.priority??'normal',technician_id:row.technician_id??b.technician_id??null,group_receipt_id:group,deposit:0};
   tickets.push(await createPostgresRepairIntake(db,schema,token,target,intake,child('intake'),{groupId:group}));
  }
  const receipt=cash?await createPostgresReceiptInTransaction(db,schema,scope,{customer_id:customer,amount,method:'cash',reference,notes:'پیش‌دریافت تخصیص‌نیافتهٔ قبض گروهی '+group}):null;
  if(receipt){await db.query(`INSERT INTO ${q('repair_group_receipts')}(group_id,payment_id,customer_id,branch_id,confirmed_by,confirmed_at,evidence_reference,member_ids,native_transaction_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8,pg_current_xact_id())`,[group,receipt.id,customer,target,scope.session.user.id,new Date().toISOString(),reference,JSON.stringify(tickets.map(ticket=>ticket.id).sort((a,b)=>a-b))]);await postgresFinancialAudit(db,schema,scope,'confirm_cash','repair_group_receipt',receipt.id,{group_id:group,amount,branch_id:target,member_ids:tickets.map(ticket=>ticket.id)});}
  await postgresFinancialAudit(db,schema,scope,'create','repair_group',customer,{group_id:group,count:tickets.length,payment_id:receipt?.id??null});
  const recognized=receipt&&(await db.query(`SELECT 1 FROM ${q('accounting_events')} e JOIN ${q('accounting_event_reviews')} r ON r.event_id=e.id JOIN ${q('accounting_journals')} j ON j.id=r.journal_id AND j.state='posted' WHERE e.source_type='payment' AND e.source_id=$1 AND e.event_type='receipt'`,[String(receipt.id)])).rowCount;
  return {group_id:group,tickets,...(receipt?{receipt:{id:receipt.id,number:receipt.number,event_id:receipt.event_id,amount,accounting_state:recognized?'posted':'pending_review'}}:{})};
 });
}
