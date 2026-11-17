import {createRepairTicket} from '@/lib/repair-intake';
import {durableOperation} from '@/lib/idempotency';
import {repairReadAssignedOnly} from '@/lib/repair-workflow';
import {postgresIntegration} from '@/lib/db/pg-integration-config';
import {postgresRepairsHttp} from '@/lib/db/pg-repair-http';
import { NextRequest } from "next/server";
import { getDb } from "@/lib/db/schema";
import { requireSession, requirePerm, fail, ok, readJson } from "@/lib/api";
import { BRANCH_COOKIE, recordBranchId, activeBranch, branchWhere } from "@/lib/branch";

export async function GET(req: NextRequest) {
  if(postgresIntegration())return postgresRepairsHttp(req);
  try {
    const session = requireSession(req);
    requirePerm(session, "repairs.view");
    const db = getDb();
    const sp = req.nextUrl.searchParams;
    const mine = sp.get("mine");
    const status = sp.get("status");
    const q = sp.get("q");
    const limit = Math.min(500, Math.max(1, Math.floor(Number(sp.get("limit")) || 100)));

    let sql = `SELECT t.id,t.number,t.customer_id,t.device_id,t.branch_id,t.technician_id,t.status_id,t.priority,t.created_at,t.problem, s.name status_name, s.color status_color, c.first_name, c.last_name, c.mobile,
      d.brand, d.model, d.type, u.name tech_name, u.avatar_color
      FROM repair_tickets t
      JOIN repair_statuses s ON s.id = t.status_id
      JOIN customers c ON c.id = t.customer_id
      JOIN devices d ON d.id = t.device_id
      LEFT JOIN users u ON u.id = t.technician_id WHERE 1=1`;
    const params: any[] = [];
    const scope = branchWhere(activeBranch(session, req.cookies.get(BRANCH_COOKIE)?.value), "t");
    sql += ` AND ${scope.sql}`;
    params.push(...scope.params);
    if (mine === "1" || (repairReadAssignedOnly(session))) {
      sql += " AND (t.technician_id = ? OR t.technician2_id = ?)"; params.push(session.user.id, session.user.id);
    }
    if (status) { sql += " AND s.name = ?"; params.push(status); }
    if (q) {
      sql += " AND (t.number LIKE ? OR COALESCE(c.first_name,'') || ' ' || COALESCE(c.last_name,'') LIKE ? OR d.brand || ' ' || d.model LIKE ? OR d.imei LIKE ? OR d.serial LIKE ?)";
      const like = `%${q}%`;
      params.push(like, like, like, like, like);
    }
    sql += " ORDER BY t.created_at DESC,t.id DESC LIMIT ?";
    params.push(limit);
    return ok({ tickets: db.prepare(sql).all(...params) as any[] });
  } catch (e) {
    return fail(e);
  }
}

export async function POST(req:NextRequest){
 if(postgresIntegration())return postgresRepairsHttp(req);
 try{const session=requireSession(req);requirePerm(session,'repairs.create');const body=await readJson<Record<string,unknown>>(req),db=getDb(),cookie=req.cookies.get(BRANCH_COOKIE)?.value;
  const create=()=>createRepairTicket(db,session,body,cookie),key=req.headers.get('idempotency-key');
  return ok(key?durableOperation(db,{actorId:session.user.id,branchId:recordBranchId(session,cookie),operation:'repair.create',key,payload:body},create):create());
 }catch(error){return fail(error);}
}
