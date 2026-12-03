import { postgresRelation } from './postgres-auth';
import { postgresRepairCancellationOverrides } from './pg-repair-cancellation-guards';
import type { PostgresDatabase } from './postgres';

export function postgresQcOverrides(schema: string) {
  const q = (name:string) => postgresRelation(schema,name);
  const base = postgresRepairCancellationOverrides(schema);
  const commandWorker = 'NEW.actor_id IS DISTINCT FROM t.technician_id';
  const ticketWorker = 'c.actor_id IS DISTINCT FROM OLD.technician_id';
  function exemptQc(body:string, worker:string, kind:string, status:string) {
    if (body.split(worker).length!==2) throw Error('Managed quality-control source guard changed');
    return body.replace(worker,`NOT (${kind}='qc' AND m.stage='repair' AND EXISTS(
      SELECT 1 FROM ${q('repair_statuses')} WHERE id=${status} AND name='Quality Control'
    )) AND ${worker}`);
  }
  return {
    pg_repair_work_command_guard: exemptQc(base.pg_repair_work_command_guard,commandWorker,'NEW.kind','t.status_id'),
    pg_repair_work_ticket_router: exemptQc(base.pg_repair_work_ticket_router,ticketWorker,'c.kind',"(c.before_json->>'status_id')::bigint"),
  };
}

export async function postgresCurrentQcOverrides(db: PostgresDatabase, schema: string) {
  const {rowCount} = await db.query('SELECT 1 FROM '+postgresRelation(schema,'_repaid_migrations')+' WHERE version>=50');
  return rowCount ? postgresQcOverrides(schema) : {};
}
