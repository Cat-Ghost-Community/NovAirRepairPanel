import { branchReferralActions, type BranchReferral, type BranchReferralAction, type BranchReferralState } from '../branch-referral';
import { HttpError } from '../http-error';
import { pgId, pgRecord, pgText, postgresFinancialAudit } from './pg-customer-finance';
import { requirePostgresIdentity } from './pg-app-auth';
import { postgresAssignmentAuthority } from './pg-repair-workflow';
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
    const identity = await requirePostgresIdentity(this.db, this.schema, token, 'repairs.assign', branch);
    await requirePostgresIdentity(this.db, this.schema, token, 'repairs.view', identity.branchId);
    if (identity.branchId != null) await postgresAssignmentAuthority(this.db, this.schema, identity, identity.branchId);
    return identity;
  }

  async list(token: string, branch: number | null, direction: Direction, page: number, focus: number | null) {
    if (!['inbound','outbound','all'].includes(direction) || !Number.isSafeInteger(page) || page<1 || page>10000) {
      throw new HttpError(400, 'فیلتر یا شمارهٔ صفحه معتبر نیست.');
    }
    return this.db.transaction(async () => {
      const {branchId} = await this.authority(token, branch);
      const records = (await this.db.query(`
        SELECT r.*,ticket.number,concat_ws(' ',device.brand,device.model) device,src.name source,dst.name destination,
          (SELECT jsonb_agg(jsonb_build_object('version',e.version,'state',e.state,'actor',e.actor_name,
            'note',e.note,'at',e.created_at) ORDER BY e.version)
            FROM ${this.q('branch_repair_referral_events')} e WHERE e.referral_id=r.id) events
        FROM ${this.q('branch_repair_referrals')} r
        JOIN ${this.q('repair_tickets')} ticket ON ticket.id=r.ticket_id
        LEFT JOIN ${this.q('devices')} device ON device.id=ticket.device_id
        JOIN ${this.q('branches')} src ON src.id=r.source_branch_id
        JOIN ${this.q('branches')} dst ON dst.id=r.destination_branch_id
        WHERE ($1::bigint IS NULL OR ($2<>'inbound' AND r.source_branch_id=$1) OR ($2<>'outbound' AND r.destination_branch_id=$1))
          AND ($3::bigint IS NULL OR r.id=$3)
        ORDER BY r.updated_at DESC,r.id DESC LIMIT $4 OFFSET $5`, [branchId, direction, focus, pageSize+1, (page-1)*pageSize])).rows;
      const referrals: BranchReferral[] = records.slice(0,pageSize).map(row => {
        const source = branchId==null || branchId===safePostgresInteger(row.source_branch_id);
        const destination = branchId==null || branchId===safePostgresInteger(row.destination_branch_id);
        const state = String(row.state) as BranchReferralState;
        const actions = (Object.keys(branchReferralActions) as BranchReferralAction[]).filter(key => {
          const action = branchReferralActions[key];
          return (action.side==='source' ? source : destination) && action.from.some(previous => previous===state);
        });
        return {id:safePostgresInteger(row.id),version:Number(row.version),ticketId:source?safePostgresInteger(row.ticket_id):null,
          ticketNumber:String(row.number),device:String(row.device).trim(),source:String(row.source),destination:String(row.destination),state,actions,events:row.events};
      });
      const branches = (await this.db.query(`SELECT id,name FROM ${this.q('branches')}
        WHERE is_active=1 AND id IS DISTINCT FROM $1::bigint ORDER BY name,id`, [branchId])).rows
        .map(row => ({id:safePostgresInteger(row.id),name:String(row.name)}));
      return {referrals,branches,branchId,hasMore:records.length>pageSize};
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
    const note = pgText(body.note,4000,true);
    if (!number || !note) throw new HttpError(400, 'شمارهٔ پذیرش و دلیل ارجاع را وارد کنید.');
    const {branchId} = await this.authority(token,branch);
    const ticket = (await this.db.query(`SELECT id,branch_id FROM ${this.q('repair_tickets')}
      WHERE number=$1 AND ($2::bigint IS NULL OR branch_id=$2) LIMIT 2`, [number,branchId])).rows;
    if (!ticket.length) throw new HttpError(404,'پذیرش در شعبهٔ مبدأ یافت نشد.');
    if (ticket.length>1) throw new HttpError(409,'شعبهٔ مبدأ این پذیرش را انتخاب کنید.');
    const ticketId = safePostgresInteger(ticket[0].id), source = safePostgresInteger(ticket[0].branch_id);
    if (source===destination) throw new HttpError(400,'مبدأ و مقصد باید متفاوت باشند.');
    return postgresDurableOperation(this.db,this.schema,token,{
      permission:'repairs.assign',branchId:source,operation:'branch_referral.create',key,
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
    if (!note || typeof body.action!=='string' || !Object.hasOwn(branchReferralActions,body.action)) throw new HttpError(400,'اقدام ارجاع معتبر نیست.');
    const action = branchReferralActions[body.action as BranchReferralAction];
    const {branchId} = await this.authority(token,branch);
    const allowed = async (lock: boolean) => {
      const row = (await this.db.query(`SELECT * FROM ${this.q('branch_repair_referrals')}
        WHERE id=$1 AND ($2::bigint IS NULL OR $2 IN (source_branch_id,destination_branch_id))${lock?' FOR UPDATE':''}`, [id,branchId])).rows[0];
      if (!row) throw new HttpError(404,'ارجاع یافت نشد.');
      const source = safePostgresInteger(row.source_branch_id), destination = safePostgresInteger(row.destination_branch_id);
      const actingBranch = action.side==='source'?source:destination;
      if (branchId!=null && branchId!==actingBranch) throw new HttpError(403,'این اقدام به شعبهٔ دیگر تعلق دارد.');
      await this.authority(token,actingBranch);
      return {row,actingBranch,recipient:actingBranch===source?destination:source};
    };
    const {actingBranch} = await allowed(false);
    return postgresDurableOperation(this.db,this.schema,token,{
      permission:'repairs.assign',branchId:actingBranch,operation:'branch_referral.decide',key,
      payload:{id,version,action:body.action,note},authorizeReplay:async()=>{await allowed(false);},
    },async ({session})=>{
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
      await this.db.query(`UPDATE ${this.q('branch_repair_referrals')}
        SET state=$2,version=version+1,updated_at=CURRENT_TIMESTAMP WHERE id=$1`, [id,action.to]);
      return this.event(id,version+1,action.to,session,note,recipient);
    });
  }
}
