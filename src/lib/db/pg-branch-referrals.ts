import { branchReferralActions, branchReferralViews, type BranchReferral, type BranchReferralAction, type BranchReferralState, type BranchReferralView } from '../branch-referral';
import { toEnDigits } from '../format';
import { HttpError } from '../http-error';
import { BRANCH_REFERRAL_PERMISSION, hasPerm } from '../perms-shared';
import { pgId, pgRecord, pgText, postgresFinancialAudit } from './pg-customer-finance';
import { requirePostgresIdentity } from './pg-app-auth';
import { postgresRelation, type Scope } from './postgres-auth';
import { postgresDurableOperation } from './postgres-operations';
import { safePostgresInteger, type PostgresDatabase } from './postgres';

const pageSize = 15;
type Direction = 'inbound' | 'outbound' | 'all';
type ReferralResult = {id: number; version: number};

export class PostgresBranchReferrals {
  constructor(private db: PostgresDatabase, private schema: string) {}

  private q(name: string) { return postgresRelation(this.schema, name); }

  private async authority(token: string, branch: number | null) {
    const identity = await requirePostgresIdentity(this.db, this.schema, token, BRANCH_REFERRAL_PERMISSION, branch);
    if (!hasPerm(identity.permissions,'repairs.view')) throw new HttpError(403,'مجوز مشاهدهٔ پذیرش لازم است.');
    if (identity.session.user.role==='owner') return identity;
    const employment = identity.session.user.branch_id;
    if (employment==null || branch!=null&&branch!==employment) throw new HttpError(403,'ارجاع فقط در شعبهٔ محل اشتغال مجاز است.');
    if (identity.branchId===employment) return identity;
    return requirePostgresIdentity(this.db,this.schema,token,BRANCH_REFERRAL_PERMISSION,employment);
  }

  async list(token: string, branch: number | null, direction: Direction, page: number, focus: number | null,
    filters: {view?:BranchReferralView;search?:string} = {}) {
    const view = filters.view??'all', search = toEnDigits(filters.search??'').trim();
    if (!['inbound','outbound','all'].includes(direction) || !Number.isSafeInteger(page) || page<1 || page>10000 ||
        !Object.hasOwn(branchReferralViews,view) || search.length>100 || search.includes('\0')) {
      throw new HttpError(400, 'فیلتر یا شمارهٔ صفحه معتبر نیست.');
    }
    return this.db.transaction(async () => {
      const {branchId,session} = await this.authority(token, branch);
      const owner=session.user.role==='owner';
      const records = (await this.db.query(`
        SELECT r.*,ticket.number,status.name ticket_status,concat_ws(' ',device.brand,device.model) device,src.name source,dst.name destination,
          (SELECT jsonb_agg(jsonb_build_object('version',e.version,'state',e.state,'actor',e.actor_name,
            'note',e.note,'at',e.created_at,'status',e.ticket_status) ORDER BY e.version)
            FROM ${this.q('branch_repair_referral_events')} e WHERE e.referral_id=r.id) events,
          (SELECT COALESCE(jsonb_agg(work_record ORDER BY work_record.id DESC),'[]') FROM (
            SELECT w.id,w.actor_name actor,w.note,w.created_at at FROM ${this.q('branch_referral_work_notes')} w
            WHERE w.referral_id=r.id ORDER BY w.id DESC LIMIT 50
          ) work_record) work_notes
        FROM ${this.q('branch_repair_referrals')} r
        JOIN ${this.q('repair_tickets')} ticket ON ticket.id=r.ticket_id
        JOIN ${this.q('repair_statuses')} status ON status.id=ticket.status_id
        LEFT JOIN ${this.q('devices')} device ON device.id=ticket.device_id
        JOIN ${this.q('branches')} src ON src.id=r.source_branch_id
        JOIN ${this.q('branches')} dst ON dst.id=r.destination_branch_id
        WHERE ($1::bigint IS NULL OR (r.source_branch_id=$1 AND ($3::bigint IS NOT NULL OR $2<>'inbound'))
          OR (r.destination_branch_id=$1 AND ($3::bigint IS NOT NULL OR $2<>'outbound')))
          AND ($3::bigint IS NULL OR r.id=$3)
          AND ($3 IS NOT NULL OR (
            ($6='' OR strpos(lower(translate(concat_ws(' ',ticket.number,src.name,dst.name,device.brand,device.model),
              '۰۱۲۳۴۵۶۷۸۹٠١٢٣٤٥٦٧٨٩','01234567890123456789')),lower($6))>0)
            AND ($7='all'
              OR $7='active' AND r.state IN ('pending','accepted','returned')
              OR $7='archive' AND r.state IN ('closed','rejected','withdrawn')
              OR $7='action' AND (r.state IN ('pending','accepted') AND ($1 IS NULL OR r.destination_branch_id=$1)
                OR r.state='returned' AND ($1 IS NULL OR r.source_branch_id=$1)))
          ))
        ORDER BY r.updated_at DESC,r.id DESC LIMIT $4 OFFSET $5`, [branchId, direction, focus, pageSize+1, focus==null?(page-1)*pageSize:0, search, view])).rows;
      const referrals: BranchReferral[] = records.slice(0,pageSize).map(row => {
        const source = branchId==null || branchId===safePostgresInteger(row.source_branch_id);
        const destination = branchId==null || branchId===safePostgresInteger(row.destination_branch_id);
        const state = String(row.state) as BranchReferralState;
        const actions = (Object.keys(branchReferralActions) as BranchReferralAction[]).filter(key => {
          const action = branchReferralActions[key];
          return (owner||(action.side==='source' ? source : destination)) && action.from.some(previous => previous===state);
        });
        return {id:safePostgresInteger(row.id),version:Number(row.version),ticketId:source?safePostgresInteger(row.ticket_id):null,
          ticketNumber:String(row.number),ticketStatus:String(row.ticket_status),device:String(row.device).trim(),source:String(row.source),destination:String(row.destination),state,actions,events:row.events,
          canRecordWork:state==='accepted'&&(owner||destination),workNotes:row.work_notes};
      });
      const activeBranches = (await this.db.query(`SELECT id,name FROM ${this.q('branches')}
        WHERE is_active=1 ORDER BY name,id`)).rows
        .map(row => ({id:safePostgresInteger(row.id),name:String(row.name)}));
      const branches = activeBranches.filter(branch=>branch.id!==branchId);
      return {referrals,branches,branchId,sourceBranch:activeBranches.find(branch=>branch.id===branchId)??null,hasMore:records.length>pageSize};
    }, {isolation:'repeatable read'});
  }

  private async event(id: number, version: number, state: BranchReferralState, session: Scope['session'], note: string, recipient: number) {
    const actor = session.user;
    await this.db.query(`INSERT INTO ${this.q('branch_repair_referral_events')}(referral_id,version,state,actor_id,actor_name,note)
      VALUES($1,$2,$3,$4,$5,$6)`, [id,version,state,actor.id,actor.name,note]);
    await postgresFinancialAudit(this.db,this.schema,{session,branchId:recipient},state,'branch_referral',id,{version});
    return {id,version};
  }

  async create(token: string, branch: number | null, input: unknown, key: unknown): Promise<ReferralResult> {
    const body = pgRecord(input), number = pgText(body.ticket_number,100), destination = pgId(body.destination_branch_id);
    const note = pgText(body.note,4000,true), requestedSource = body.source_branch_id==null?null:pgId(body.source_branch_id);
    if (!number || !note) throw new HttpError(400, 'شمارهٔ پذیرش و دلیل ارجاع (حداقل پنج نویسه) را وارد کنید.');
    if (branch!=null && requestedSource!=null && branch!==requestedSource) throw new HttpError(403,'شعبهٔ مبدأ با شعبهٔ فعال شما یکسان نیست.');
    const {branchId} = await this.authority(token,requestedSource??branch);
    const ticket = (await this.db.query(`SELECT id,branch_id FROM ${this.q('repair_tickets')}
      WHERE number IN ($1,$3) AND ($2::bigint IS NULL OR branch_id=$2) LIMIT 2`, [number,branchId,toEnDigits(number)])).rows;
    if (!ticket.length) throw new HttpError(404,'پذیرش در شعبهٔ مبدأ یافت نشد.');
    if (ticket.length>1) throw new HttpError(409,'شعبهٔ مبدأ این پذیرش را انتخاب کنید.');
    const ticketId = safePostgresInteger(ticket[0].id), source = safePostgresInteger(ticket[0].branch_id);
    if (source===destination) throw new HttpError(400,'مبدأ و مقصد باید متفاوت باشند.');
    return postgresDurableOperation(this.db,this.schema,token,{
      permission:BRANCH_REFERRAL_PERMISSION,branchId:source,operation:'branch_referral.create',key,
      payload:{ticketId,destination,note},authorizeReplay:async()=>{await this.authority(token,source);},
    },async ({session})=>{
      await this.authority(token,source);
      const open = await this.db.query(`SELECT 1 FROM ${this.q('repair_tickets')} t JOIN ${this.q('repair_statuses')} s ON s.id=t.status_id
        WHERE t.id=$1 AND t.branch_id=$2 AND t.delivered_at IS NULL AND s.category<>'closed'
          AND s.name NOT IN ('Delivered','Cancelled') FOR UPDATE OF t`, [ticketId,source]);
      if (!open.rowCount) throw new HttpError(409,'ارجاع پذیرش بسته مجاز نیست.');
      if (!(await this.db.query(`SELECT 1 FROM ${this.q('branches')} WHERE id=$1 AND is_active=1 FOR SHARE`, [destination])).rowCount) {
        throw new HttpError(409,'شعبهٔ مقصد فعال نیست.');
      }
      const inserted = (await this.db.query(`INSERT INTO ${this.q('branch_repair_referrals')}
        (ticket_id,source_branch_id,destination_branch_id,state,version) VALUES($1,$2,$3,'pending',1)
        ON CONFLICT(ticket_id) WHERE state IN ('pending','accepted','returned') DO NOTHING RETURNING id`, [ticketId,source,destination])).rows[0];
      if (!inserted) throw new HttpError(409,'این پذیرش یک ارجاع باز بین شعب دارد.');
      return this.event(safePostgresInteger(inserted.id),1,'pending',session,note,destination);
    });
  }

  async decide(token: string, branch: number | null, input: unknown, key: unknown): Promise<ReferralResult> {
    const body = pgRecord(input), id = pgId(body.id), version = pgId(body.version);
    const note = pgText(body.note,4000,true);
    if (!note || typeof body.action!=='string' || !Object.hasOwn(branchReferralActions,body.action)) throw new HttpError(400,'اقدام معتبر و توضیح حداقل پنج نویسه‌ای لازم است.');
    const action = branchReferralActions[body.action as BranchReferralAction];
    const {branchId,session} = await this.authority(token,branch);
    const owner=session.user.role==='owner';
    const allowed = async (lock: boolean) => {
      const row = (await this.db.query(`SELECT * FROM ${this.q('branch_repair_referrals')}
        WHERE id=$1 AND ($2::bigint IS NULL OR $2 IN (source_branch_id,destination_branch_id))${lock?' FOR UPDATE':''}`, [id,branchId])).rows[0];
      if (!row) throw new HttpError(404,'ارجاع یافت نشد.');
      const source = safePostgresInteger(row.source_branch_id), destination = safePostgresInteger(row.destination_branch_id);
      const actingBranch = action.side==='source'?source:destination;
      if (!owner && branchId!=null && branchId!==actingBranch) throw new HttpError(403,'این اقدام به شعبهٔ دیگر تعلق دارد.');
      await this.authority(token,actingBranch);
      return {row,actingBranch,recipient:actingBranch===source?destination:source};
    };
    const {actingBranch,row:initial} = await allowed(false);
    return postgresDurableOperation(this.db,this.schema,token,{
      permission:BRANCH_REFERRAL_PERMISSION,branchId:actingBranch,operation:'branch_referral.decide',key,
      payload:{id,version,action:body.action,note},authorizeReplay:async()=>{await allowed(false);},
    },async ({session})=>{
      if(action.to==='accepted')await this.db.query(`SELECT id FROM ${this.q('repair_tickets')} WHERE id=$1 FOR UPDATE`,[initial.ticket_id]);
      const {row,recipient} = await allowed(true);
      if (Number(row.version)!==version || !action.from.some(previous=>previous===row.state)) {
        throw new HttpError(409,'ارجاع تغییر کرده است. وضعیت تازه را بررسی کنید.');
      }
      if (action.to==='accepted' && !(await this.db.query(`SELECT 1 FROM ${this.q('repair_tickets')} t
        JOIN ${this.q('repair_statuses')} s ON s.id=t.status_id JOIN ${this.q('branches')} b ON b.id=t.branch_id
        WHERE t.id=$1 AND b.is_active=1 AND t.delivered_at IS NULL AND s.category<>'closed'
          AND s.name NOT IN ('Delivered','Cancelled') FOR SHARE OF t,b`, [row.ticket_id])).rowCount) {
        throw new HttpError(409,'شعبهٔ مبدأ یا پذیرش دیگر فعال نیست.');
      }
      if(action.to==='accepted'&&(await this.db.query(`SELECT 1 FROM ${this.q('time_entries')} WHERE ticket_id=$1 AND ended_at IS NULL LIMIT 1`,[row.ticket_id])).rowCount)
        throw new HttpError(409,'شعبهٔ مبدأ باید قبل از تحویل، زمان‌سنج‌های باز را پایان دهد.');
      await this.db.query(`UPDATE ${this.q('branch_repair_referrals')}
        SET state=$2,version=version+1,updated_at=CURRENT_TIMESTAMP WHERE id=$1`, [id,action.to]);
      return this.event(id,version+1,action.to,session,note,recipient);
    });
  }

  async recordWork(token:string,branch:number|null,input:unknown,key:unknown) {
    const body=pgRecord(input),id=pgId(body.id),version=pgId(body.version),note=pgText(body.note,4000,true)!;
    const {branchId,session}=await this.authority(token,branch),owner=session.user.role==='owner';
    const authorize=async(lock:boolean)=>{
      const row=(await this.db.query(`SELECT * FROM ${this.q('branch_repair_referrals')} WHERE id=$1
        AND ($2::bigint IS NULL OR $2 IN (source_branch_id,destination_branch_id))${lock?' FOR UPDATE':''}`,[id,branchId])).rows[0];
      if(!row)throw new HttpError(404,'ارجاع یافت نشد.');
      const destination=pgId(row.destination_branch_id);
      if(!owner&&branchId!==destination)throw new HttpError(403,'ثبت گزارش کار فقط در شعبهٔ مقصد مجاز است.');
      await this.authority(token,destination);
      return row;
    };
    const initial=await authorize(false);
    return postgresDurableOperation(this.db,this.schema,token,{permission:BRANCH_REFERRAL_PERMISSION,
      branchId:pgId(initial.destination_branch_id),operation:'branch_referral.work',key,payload:{id,version,note},
      authorizeReplay:async()=>{await authorize(false);}},async ({session:actor})=>{
      const row=await authorize(true);
      if(row.state!=='accepted'||Number(row.version)!==version)throw new HttpError(409,'گزارش فقط تا پیش از بازگرداندن دستگاه قابل ثبت است.');
      const result=(await this.db.query(`INSERT INTO ${this.q('branch_referral_work_notes')}(referral_id,actor_id,actor_name,note)
        VALUES($1,$2,$3,$4) RETURNING id`,[id,actor.user.id,actor.user.name,note])).rows[0];
      await postgresFinancialAudit(this.db,this.schema,{session:actor,branchId:pgId(row.source_branch_id)},'record_work','branch_referral',id,{version,work_note_id:result.id});
      return {id,version,work_note_id:pgId(result.id)};
    });
  }
}
