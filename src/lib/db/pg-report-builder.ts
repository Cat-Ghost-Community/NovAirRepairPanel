import {HttpError} from '../http-error';
import {REPORT_SOURCES,type ReportSourceDefinition} from '../report-source-definitions';
import {REPORT_SOURCE_PERMISSIONS} from '../report-access';
import {hasPerm} from '../perms-shared';
import {requirePostgresIdentity} from './pg-app-auth';
import {postgresRepairReadAccess} from './pg-repair-read';
import {pgDay,pgId,pgRecord} from './pg-customer-finance';
import {postgresRelation} from './postgres-auth';
import {postgresDurableOperation} from './postgres-operations';
import {safePostgresInteger,type PostgresDatabase} from './postgres';

export function reportBuilderInput(payload:unknown){
 const b=pgRecord(payload),source=REPORT_SOURCES.find(row=>row.key===b.source);if(!source)throw new HttpError(400,'منبع گزارش معتبر نیست.');
 const from=pgDay(b.from??'2020-01-01'),to=pgDay(b.to??'2099-12-31');if(from>to)throw new HttpError(400,'بازهٔ گزارش معتبر نیست.');
 const filters=b.filters==null?{}:pgRecord(b.filters);if(Object.keys(filters).some(key=>!source.filters.some(filter=>filter.key===key))||Object.values(filters).some(value=>typeof value!=='string'||value.length>200||value.includes('\0')))throw new HttpError(400,'فیلتر گزارش معتبر نیست.');
 if(b.cols!=null&&(!Array.isArray(b.cols)||b.cols.length>source.cols.length||b.cols.some(key=>typeof key!=='string'||!source.cols.some(col=>col.key===key))||new Set(b.cols).size!==b.cols.length))throw new HttpError(400,'ستون گزارش معتبر نیست.');
 if(b.sort!=null&&(typeof b.sort!=='string'||!source.cols.some(col=>col.key===b.sort))||b.desc!=null&&typeof b.desc!=='boolean')throw new HttpError(400,'مرتب‌سازی گزارش معتبر نیست.');
 return {source,config:{from,to,filters:filters as Record<string,string>,cols:Array.isArray(b.cols)&&b.cols.length?b.cols as string[]:source.cols.map(col=>col.key),sort:typeof b.sort==='string'?b.sort:source.defaultSort,desc:b.desc===true}};
}
type NativeReportSource={expressions:string[];from:string;where:string;filters:Record<string,string>;tie:string};
export class PostgresReportBuilder{
 constructor(private db:PostgresDatabase,private schema:string){}
 private q=(name:string)=>postgresRelation(this.schema,name);
 private async read<T>(work:()=>Promise<T>){return this.db.isTransaction()?work():this.db.transaction(work,{isolation:'repeatable read',readOnly:true});}
 private async visibleColumns(source:ReportSourceDefinition){
  const rows=(await this.db.query(`SELECT key,value FROM ${this.q('settings')} WHERE key IN ('flag:hide.prices','flag:hide.costs')`)).rows,hidePrices=rows.some(row=>row.key==='flag:hide.prices'&&row.value==='1'),hideCosts=hidePrices||rows.some(row=>row.key==='flag:hide.costs'&&row.value==='1');
  return source.cols.filter(col=>!hidePrices||col.type!=='money').filter(col=>!(source.key==='parts'&&hideCosts&&col.key===source.cols[3].key));
 }
 async catalog(token:string|undefined,branch:number|null){return this.read(async()=>{
  const actor=await requirePostgresIdentity(this.db,this.schema,token,'reports.view',branch),sources=[];for(const source of REPORT_SOURCES)if(hasPerm(actor.permissions,REPORT_SOURCE_PERMISSIONS[source.key]))sources.push({key:source.key,label:source.label,cols:(await this.visibleColumns(source)).map(col=>({...col,label:col.label??col.key})),filters:source.filters.map(({key,label,type})=>({key,label,type}))});
  const saved=(await this.db.query(`SELECT id,name,source,config,user_id,branch_id FROM ${this.q('saved_reports')} WHERE ($1::bigint IS NULL OR branch_id=$1) ORDER BY id DESC LIMIT 50`,[actor.branchId])).rows.filter(row=>REPORT_SOURCE_PERMISSIONS[String(row.source)]&&hasPerm(actor.permissions,REPORT_SOURCE_PERMISSIONS[String(row.source)])).map(row=>({id:pgId(row.id),name:String(row.name),source:String(row.source),config:String(row.config),user_id:row.user_id==null?null:pgId(row.user_id),branch_id:row.branch_id==null?null:pgId(row.branch_id)}));return {sources,saved};
 });}
 async run(token:string|undefined,branch:number|null,payload:unknown){const {source,config}=reportBuilderInput(payload);return this.read(async()=>{
  const actor=await requirePostgresIdentity(this.db,this.schema,token,'reports.view',branch);await requirePostgresIdentity(this.db,this.schema,token,REPORT_SOURCE_PERMISSIONS[source.key],actor.branchId);
  const q=this.q,branchPredicate=(alias:string)=>`($1::bigint IS NULL OR ${alias}.branch_id=$1)`,name="concat_ws(' ',c.first_name,c.last_name)",args:unknown[]=source.key==='parts'?[]:[actor.branchId],values=(...inputs:unknown[])=>inputs.map(input=>{args.push(input);return '$'+args.length;}),[from,to]=['repairs','invoices','sales','payments'].includes(source.key)?values(config.from,config.to):[],date=(column:string)=>`left(${column},10) BETWEEN ${from} AND ${to}`,native:NativeReportSource=(():NativeReportSource=>{
   switch(source.key){
    case 'repairs':return {expressions:['t.number',name,"concat_ws(' ',d.brand,d.model)",'s.name','u.name','t.problem','t.created_at','t.estimated_completion','b.name'],from:`${q('repair_tickets')} t JOIN ${q('customers')} c ON c.id=t.customer_id JOIN ${q('devices')} d ON d.id=t.device_id JOIN ${q('repair_statuses')} s ON s.id=t.status_id LEFT JOIN ${q('users')} u ON u.id=t.technician_id LEFT JOIN ${q('branches')} b ON b.id=t.branch_id`,where:branchPredicate('t')+' AND '+date('t.created_at'),filters:{customer:name,status:'s.name',device:"concat_ws(' ',d.brand,d.model)"},tie:'t.id'};
    case 'invoices':return {expressions:['i.number',name,'i.status','i.total','i.paid','(i.total-i.paid)','i.date','i.due_date'],from:`${q('effective_invoices')} i JOIN ${q('customers')} c ON c.id=i.customer_id`,where:branchPredicate('i')+' AND '+date('i.date'),filters:{customer:name,status:'i.status'},tie:'i.id'};
    case 'sales':return {expressions:['sa.number',name,'sa.total','sa.status','left(sa.created_at,10)','u.name'],from:`${q('sales')} sa LEFT JOIN ${q('customers')} c ON c.id=sa.customer_id LEFT JOIN ${q('users')} u ON u.id=sa.user_id`,where:branchPredicate('sa')+' AND '+date('sa.created_at'),filters:{customer:name},tie:'sa.id'};
    case 'payments':return {expressions:['p.number',name,'p.amount','p.method','p.direction','p.created_at','u.name'],from:`${q('payments')} p LEFT JOIN ${q('customers')} c ON c.id=p.customer_id LEFT JOIN ${q('users')} u ON u.id=p.user_id`,where:branchPredicate('p')+' AND '+date('p.created_at'),filters:{person:name},tie:'p.id'};
    case 'parts':return {expressions:['p.name','p.category','p.price','p.purchase_price','p.reorder_point','p.barcode'],from:q('parts')+' p',where:'p.is_active=1',filters:{name:'p.name'},tie:'p.id'};
    case 'customers':return {expressions:[name,'c.mobile','c.city',`(SELECT count(*) FROM ${q('repair_tickets')} t WHERE t.customer_id=c.id AND ${branchPredicate('t')})`,`(SELECT COALESCE(sum(e.amount),0) FROM ${q('party_balance_events')} e WHERE e.kind='customer' AND e.party_id=c.id AND ${branchPredicate('e')})`,'c.created_at'],from:q('customers')+' c',where:`c.is_archived=0 AND ($1::bigint IS NULL OR EXISTS(SELECT 1 FROM ${q('customer_branch_access')} a WHERE a.customer_id=c.id AND a.branch_id=$1))`,filters:{name,city:'c.city'},tie:'c.id'};
    default:throw Error('Unmapped maintained report source');
   }
  })();
  if(source.key==='repairs'){const access=await postgresRepairReadAccess(this.db,this.schema,token,actor.branchId);if(access.assigned){const [user]=values(actor.session.user.id);native.where+=` AND (t.technician_id=${user} OR t.technician2_id=${user})`;}}
  for(const [key,value]of Object.entries(config.filters))if(value.trim()){const [parameter]=values('%'+value.trim()+'%');native.where+=` AND ${native.filters[key]} ILIKE ${parameter}`;}
  const visible=await this.visibleColumns(source),cols=visible.filter(col=>config.cols.includes(col.key)).map(col=>({...col,label:col.label??col.key}));if(!cols.length)throw new HttpError(403,'ستون قابل نمایش در محدودهٔ دسترسی انتخاب نشده است.');
  const quote=(key:string)=>'"'+key.replaceAll('"','""')+'"',sort=visible.find(col=>col.key===config.sort)?.key??cols[0].key,selected=cols.map(col=>({col,expression:native.expressions[source.cols.findIndex(item=>item.key===col.key)]}));if(selected.some(item=>!item.expression))throw Error('Maintained native report projection mismatch');
  // Sort expressions come from the same closed catalogue, including a permitted
  // column not currently selected. User strings never become SQL identifiers.
  const sortExpression=native.expressions[source.cols.findIndex(col=>col.key===sort)],rows=(await this.db.query(`SELECT ${selected.map(({col,expression})=>expression+' AS '+quote(col.key)).join(',')} FROM ${native.from} WHERE ${native.where} ORDER BY ${sortExpression} ${config.desc?'DESC':'ASC'},${native.tie} LIMIT 1001`,args)).rows;
  const limited=rows.slice(0,1000).map(row=>Object.fromEntries(cols.map(col=>{const value=row[col.key];return [col.key,value==null?null:col.type==='money'?String(value):col.type==='num'?safePostgresInteger(value as string):value];})));return {cols,rows:limited,total:limited.length,truncated:rows.length>1000};
 });}
 async save(token:string|undefined,branch:number|null,payload:unknown,key:string|null){
  const b=pgRecord(payload),{source,config}=reportBuilderInput(b);if(typeof b.name!=='string'||!b.name.trim()||b.name.length>160||b.name.includes('\0'))throw new HttpError(400,'نام گزارش معتبر لازم است.');const name=b.name.trim(),initial=await requirePostgresIdentity(this.db,this.schema,token,'reports.view',branch),attribution=initial.branchId??initial.session.user.branch_id??pgId((await this.db.query(`SELECT id FROM ${this.q('branches')} WHERE is_active=1 ORDER BY id LIMIT 1`)).rows[0]?.id);
  return postgresDurableOperation(this.db,this.schema,token??'',{permission:'reports.view',branchId:attribution,scope:'business',operation:'report.save',key,payload:{...b,branch_id:initial.branchId},authorizeReplay:async()=>{await requirePostgresIdentity(this.db,this.schema,token,REPORT_SOURCE_PERMISSIONS[source.key],initial.branchId);}},async scope=>{
   await requirePostgresIdentity(this.db,this.schema,token,REPORT_SOURCE_PERMISSIONS[source.key],initial.branchId);await this.db.query(`SELECT set_config('repaid.report_actor',$1,true)`,[String(scope.session.user.id)]);const row=(await this.db.query(`INSERT INTO ${this.q('saved_reports')}(name,source,config,user_id,branch_id) VALUES($1,$2,$3,$4,$5) RETURNING id`,[name,source.key,JSON.stringify(config),scope.session.user.id,initial.branchId])).rows[0];return {id:pgId(row.id)};
  });
 }
 async remove(token:string|undefined,branch:number|null,id:number,key:string|null){
  pgId(id);const actor=await requirePostgresIdentity(this.db,this.schema,token,'reports.view',branch),attribution=actor.branchId??actor.session.user.branch_id??pgId((await this.db.query(`SELECT id FROM ${this.q('branches')} WHERE is_active=1 ORDER BY id LIMIT 1`)).rows[0]?.id);
  return postgresDurableOperation(this.db,this.schema,token??'',{permission:'reports.view',branchId:attribution,scope:'business',operation:'report.delete',key,payload:{id,branch_id:actor.branchId}},async scope=>{
   const current=await requirePostgresIdentity(this.db,this.schema,token,'reports.view',branch),row=(await this.db.query(`SELECT user_id,branch_id FROM ${this.q('saved_reports')} WHERE id=$1 AND ($2::bigint IS NULL OR branch_id=$2) FOR UPDATE`,[id,current.branchId])).rows[0];if(!row||!['owner','admin'].includes(current.session.user.role)&&String(row.user_id)!==String(current.session.user.id))throw new HttpError(404,'Saved report not found in the authorized scope');
   await this.db.query(`SELECT set_config('repaid.report_actor',$1,true)`,[String(scope.session.user.id)]);await this.db.query(`DELETE FROM ${this.q('saved_reports')} WHERE id=$1`,[id]);return {done:true};
  });
 }
}
