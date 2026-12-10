import {postgresCancellationPosition} from '@/lib/db/pg-repair-cancellation';
import {currentDeviceCatalog} from '@/lib/current-device-catalog';
import {RepairAssignmentAcceptance} from '@/components/repair-assignment-acceptance';
import {canCancelRepair} from '@/lib/auth-roles';

import {deviceTypeLabel} from '@/lib/device-catalog';
import {RepairStatusTransitions} from './status-transitions';

import {postgresShellState} from '@/lib/db/pg-shell';
import {readyApplicationPostgres} from '@/lib/db/pg-application';
import {readPostgresRepair} from '@/lib/db/pg-repair-read';
import {PostgresRepairNotes} from '@/lib/db/pg-repair-notes';
import {requirePostgresIdentity} from '@/lib/db/pg-app-auth';
import {postgresRepairAccess,postgresAssignmentAuthority} from '@/lib/db/pg-repair-workflow';
import {hasPerm} from '@/lib/perms-shared';
import {HttpError} from '@/lib/http-error';
import {Pagination} from '@/components/pagination';

import { requirePageAccess } from "@/lib/page-access";

import {hasPageAccess} from '@/lib/page-permissions';
import {repairStatusOptions} from '@/lib/repair-transition-policy';
import Link from "next/link";
import { cookies } from "next/headers";
import { notFound } from "next/navigation";

import { RepairCancellation } from '@/components/repair-cancellation';

import { Breadcrumb } from "@/components/breadcrumb";

import { fmtDate, fmtDateTime, plain } from "@/lib/format";
import { StatusBadge, PriorityBadge, Avatar } from "@/components/ui";
import { Icon } from "@/components/icon";
import { RepairWorkspaceClient } from "./workspace-client";
import {DeviceEditor} from '@/components/device-editor';
import {customerDisplayName} from '@/lib/customer-identity';
import {CodePreview} from '@/components/code-preview';
import { DeliverSignatureButton } from "./deliver-signature";
import { AssignButton } from "./assign-button";
import { JourneyButton } from "@/components/journey-drawer";
import { PHASE_META, repairPhase } from "@/lib/assign-shared";

export const dynamic = "force-dynamic";

export default async function RepairDetailPage({ params,searchParams }: { params: Promise<{ id: string }>;searchParams:Promise<Record<string,string|undefined>> }) {
  const session=await requirePageAccess("/repairs/[id]");
  const deviceCatalog=await currentDeviceCatalog();
  const cookieStore = await cookies();
  const { id } = await params;
  const ticketId=Number(id),sp=await searchParams;if(!Number.isSafeInteger(ticketId)||ticketId<=0)notFound();
  const data=await(async()=>{
   {
    const token=cookieStore.get('repaid_session')?.value,state=await postgresShellState(token,cookieStore.get('repaid_branch')?.value),{database,schema}=await readyApplicationPostgres();
    try{
     const bundle=await readPostgresRepair(database,schema,token,state.scope?.branchId??null,ticketId,{page:Number(sp.page??1),perPage:Number(sp.perPage??100)});
     let canAssign=false;
     if(hasPerm(state.permissions,'repairs.assign')&&bundle.t.status_category!=='closed'&&!['Delivered','Cancelled'].includes(String(bundle.t.status_name))&&bundle.t.delivered_at==null){
      try{const actor=await requirePostgresIdentity(database,schema,token,'repairs.assign',Number(bundle.t.branch_id));await postgresAssignmentAuthority(database,schema,actor,Number(bundle.t.branch_id));canAssign=true;}catch(error){if(!(error instanceof HttpError&&[403,404].includes(error.status)))throw error;}
     }
     const access=await postgresRepairAccess(database,schema,token,state.scope?.branchId??null,ticketId),assigned=[access.ticket.technician_id,access.ticket.technician2_id].includes(String(access.scope.session.user.id)),open=!['Cancelled','Delivered'].includes(String(bundle.t.status_name))&&bundle.t.delivered_at==null;
     const inOtherBranch=(await database.query(`SELECT 1 FROM "${schema}".branch_repair_referrals WHERE ticket_id=$1 AND state IN ('accepted','returned')`,[ticketId])).rowCount===1;
     const canWork=async(permission:string)=>{if(inOtherBranch||!hasPerm(state.permissions,permission))return false;try{await database.transaction(()=>postgresRepairAccess(database,schema,token,state.scope?.branchId??null,ticketId,{mutation:true,permission}));return true;}catch(error){if(error instanceof HttpError&&[403,404,409].includes(error.status))return false;throw error;}};
     if(inOtherBranch)canAssign=false;
     const managed=(await database.query(`SELECT stage FROM "${schema}".managed_repair_cases WHERE ticket_id=$1`,[ticketId])).rows[0],managedStage=managed?String(managed.stage):null,technicalPhase=managedStage==null||['diagnosis','repair'].includes(managedStage),assignedActor=managedStage==null||state.session?.user.role==='owner'||assigned;
     if(managedStage!=null&&!['general','diagnosis','approved_queue','repair'].includes(managedStage))canAssign=false;
     const canTechnical=open&&technicalPhase&&assignedActor&&await canWork('repairs.edit'),canStatus=open&&technicalPhase&&assignedActor&&await canWork('repairs.status'),canTrack=technicalPhase&&(access.policy.mode==='legacy'||assigned)&&await canWork('repairs.notes');
     const canItems=open&&(managedStage==null||managedStage==='diagnosis')&&assignedActor&&await canWork('repairs.parts.add'),canEstimate=open&&(managedStage==null||managedStage==='diagnosis')&&assignedActor&&await canWork('estimates.create'),canDeliver=!bundle.t.delivery_signature&&['Ready for Pickup','Delivered'].includes(String(bundle.t.status_name))&&(managedStage==null||managedStage==='reception')&&hasPerm(state.permissions,'repairs.deliver')&&hasPerm(state.permissions,'repairs.status');
     const next=repairStatusOptions(String(bundle.t.status_name),JSON.parse(String(bundle.t.allowed_next??'[]')),managedStage,access.policy.mode==='legacy'||assigned||bundle.t.technician_id!=null||bundle.t.technician2_id!=null);
     return {...bundle,inOtherBranch,acceptance:open&&technicalPhase&&!inOtherBranch&&access.pendingAcceptance&&hasPerm(state.permissions,'repairs.notes')&&hasPerm(state.permissions,'repairs.status')?{assignmentVersion:Number(access.ticket.assignment_version),workVersion:Number(access.ticket.work_version),workflowRevision:access.policy.revision}:null,
      canRefer:open&&bundle.t.status_category!=='closed'&&hasPageAccess(state.permissions,'/repairs/branch-referrals'),canCancel:open&&!inOtherBranch&&canCancelRepair(access.scope.session.user)&&hasPerm(state.permissions,'repairs.status'),cancellationReview:bundle.t.status_name==='Cancelled'?(await postgresCancellationPosition(database,schema,ticketId)).requiresReview:false,canFinancial:!inOtherBranch&&!bundle.hidePrices&&(managedStage==null||managedStage==='reception')&&hasPerm(state.permissions,'invoices.create'),canAssign,canItems,canEstimate,canDeliver:canDeliver&&!inOtherBranch,managedStage,showManaged:!inOtherBranch&&(managedStage!=null||access.policy.mode==='managed'),canTechnical,canReveal:canTechnical,canStatus,canQc:open&&bundle.t.status_name==='Quality Control'&&(managedStage==null||managedStage==='repair')&&await canWork('repairs.status'),canTrack,allowedNext:canStatus?bundle.statuses.filter(s=>next.includes(s.name)):[],canNotes:!inOtherBranch&&await new PostgresRepairNotes(database,schema).canWrite(token,state.scope?.branchId??null,ticketId)};
    }catch(error){if(error instanceof HttpError&&[403,404].includes(error.status))notFound();throw error;}
   }

// ستون id از d.* روی t.id می‌افتد — id واقعی پذیرش را دوباره می‌گذاریم

// شرح کارها: خصوصی فقط برای نویسنده، داخلی/عمومی برای پرسنل

// گزارش کار تعمیرکار روی همین دستگاه: زمان‌سنج + تغییر وضعیت + شرح کار، با ساعت و روز

// financials from items

// تعرفهٔ فعال تعمیرات — برای انتخاب سریع اجرت در تب «قطعات و اجرت»

// technicians see hint; value reveal is audited + permitted

})();
  const {t,statuses,allowedNext,history,notes,ticketItems,estimate,invoice,attachments,timeEntries,workLog,warranty,messages,inspection,checklist,activeTimer,subtotal,cost,paid,users,parts,services,tariffs,canEdit,canStatus,canFinancial,hidePrices,canReveal,canAssign,canTrack,workflowRevision,nativeReadOnly,availableAdvance,pendingAdvance,financialNotes,costBasis,timeSnapshot,pagination}=data;
  const editState=(await postgresShellState(cookieStore.get('repaid_session')?.value,cookieStore.get('repaid_branch')?.value));
  const canEditDevice=hasPerm(editState.permissions,'devices.edit');
  const canEditCustomer=hasPerm(editState.permissions,'customers.edit');
  const phase = repairPhase({ status_name: t.status_name, status_category: t.status_category, technician_id: t.technician_id });
  const phaseMeta = PHASE_META[phase];

  return (
    <div className="mx-auto max-w-6xl p-4 sm:p-6">
      <Breadcrumb items={[{ label: "پذیرش‌ها", href: "/repairs" }, { label: t.number }]} />
      {/* Header */}
      <div className={`card card-pad ${phaseMeta.border}`}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h1 className="font-mono text-lg font-bold">{t.number}</h1>
              <StatusBadge name={t.status_name} color={t.status_color??undefined} />
              <span className={`${phaseMeta.badge} inline-flex items-center gap-1`}>
                <Icon name={phaseMeta.icon} size={10} />
                {phaseMeta.short}
              </span>
              <PriorityBadge p={t.priority??''} />
              {t.is_warranty ? <span className="badge-purple">گارانتی</span> : null}
              <CodePreview text={`/repairs/${t.id}`} label={t.number} />
            </div>
            <div className="mt-1 text-sm text-zinc-600 dark:text-zinc-300">
              <Link href={`/customers/${t.customer_id}`} className="font-medium hover:underline">{customerDisplayName(t)}</Link>
              {t.is_vip ? <span className="badge-amber ml-1.5">VIP</span> : null}
              {t.is_blacklisted ? <span className="badge-red ml-1.5">لیست سیاه{t.blacklist_reason ? `: ${t.blacklist_reason}` : ""}</span> : null}
              <span className="text-zinc-400"> · {t.mobile}</span>
            </div>
            <div className="text-sm text-zinc-500">
              <Link href={`/devices/${t.dev_id}`} className="hover:underline">{t.brand} {t.model}</Link>
              <span className="text-zinc-400"> · {deviceTypeLabel(deviceCatalog,t.type)}</span>
              {t.imei && <span className="text-zinc-400"> · IMEI {t.imei}</span>}
            </div>
          </div>
          <div className="text-left text-xs text-zinc-500 space-y-0.5">
            <div>ثبت: {fmtDateTime(t.created_at)}</div>
            {t.estimated_completion && <div>موعد: {fmtDate(t.estimated_completion)}</div>}
            {t.delivered_at && <div className="text-emerald-600">تحویل: {fmtDate(t.delivered_at)}</div>}
            <div className="pt-1 flex gap-1.5 flex-wrap justify-end"><DeviceEditor deviceId={Number(t.dev_id??t.device_id)} canEdit={canEditDevice}/>{canEditCustomer&&<Link className="btn-secondary btn-sm" href={`/customers/${t.customer_id}`}>ویرایش اطلاعات مشتری</Link>}
              <a href={`/repairs/${t.id}/receipt`} target="_blank" className="btn-secondary btn-sm no-underline">قبض پذیرش</a>
              {<JourneyButton ticketId={t.id} ticketNumber={t.number} compact />}
              {canAssign && (
                <AssignButton
                  item={{
                    id: t.id,
                    number: t.number,
                    customer_name: `${t.first_name} ${t.last_name ?? ""}`.trim(),
                    device_label: `${t.brand ?? ""} ${t.model ?? ""}`.trim() || "دستگاه",
                    expect: t.technician_id == null ? null : Number(t.technician_id),
                    branch_id:Number(t.branch_id),version:Number(t.assignment_version),workflow_revision:workflowRevision,
                    technician_name: t.tech_name ?? null,
                    phase,
                  }}
                />
              )}
            </div>
            <div className="pt-1">
              <span className="text-zinc-400">تعمیرکار: </span>
              {t.tech_name ? (
                <span className="inline-flex items-center gap-1 align-middle"><Avatar name={t.tech_name} color={t.tech_color} size={20} /> {t.tech_name}</span>
              ) : <span className="text-amber-600">ارجاع‌نشده</span>}
            </div>
          </div>
        </div>

        {/* Status transition bar */}
        {data.canRefer && <Link href={`/repairs/branch-referrals?${new URLSearchParams({ticket:String(t.number),...(t.branch_id==null?{}:{source:String(t.branch_id)})})}`} className="btn-secondary btn-sm">ارجاع بین شعب</Link>}
        {canStatus && allowedNext.length > 0 && (
          <RepairStatusTransitions ticketId={Number(t.id)} version={(Number(t.work_version))} statuses={allowedNext.filter(s=>s.name!=="Delivered").map(s=>({id:Number(s.id),name:String(s.name),color:String(s.color??'')}))}>
            {allowedNext.filter(s=>s.name==="Delivered").map(s=><DeliverSignatureButton key={s.id} ticketId={t.id} statusName={s.name} customerName={`${t.first_name} ${t.last_name ?? ""}`.trim()} color={s.color}/>)}
          </RepairStatusTransitions>
        )}
      </div>

      {nativeReadOnly&&'canDeliver' in data&&data.canDeliver&&<div className="mb-4"><DeliverSignatureButton ticketId={t.id} statusName={String(t.status_name)} customerName={customerDisplayName(t)}/></div>}
      {data.acceptance&&<RepairAssignmentAcceptance ticketId={ticketId} {...data.acceptance}/>}
      {data.inOtherBranch&&<p role="status" className="card card-pad text-sm">عملیات پرونده پس از تأیید دریافت دستگاه در شعبهٔ مبدأ فعال می‌شود.</p>}
      {(data.canCancel||t.status_name==='Cancelled')&&<RepairCancellation ticketId={t.id} version={Number(t.work_version)} cancelled={t.status_name==='Cancelled'} canCancel={data.canCancel} requiresReview={data.cancellationReview}/>}
      <RepairWorkspaceClient
        initialQc={sp.tab==='qc'}
        showManaged={data.showManaged}
        qcHistory={data.qcHistory}
        qcCriteria={deviceCatalog.types.find(type=>type.id===t.type)?.qcCriteria??[]}
        qcCatalogRevision={deviceCatalog.revision}
        quoteOnly={(('managedStage' in data&&data.managedStage==='diagnosis'))}
        key={t.id}
        ticket={JSON.parse(JSON.stringify({
          id: t.id,
          number: t.number,
          problem: t.problem,
          repair_type: t.repair_type,
          source: t.source,
          condition_notes: t.condition_notes,
          accessories: t.accessories,
          work_version: t.work_version,
          diagnosis: t.diagnosis,
          diagnosis_outcome: t.diagnosis_outcome,
          root_cause: t.root_cause,
          diagnostic_fee: t.diagnostic_fee,
          security_type: t.security_type,
          security_hint: t.security_hint,
          qc_status: t.qc_status,
          qc_notes: t.qc_notes,
          checklist,
          inspection,
          substatus: t.substatus,
          delivery_signature: t.delivery_signature,
          delivery_signed_name: t.delivery_signed_name,
          delivery_signed_at: t.delivery_signed_at,
          postal_tracking: t.postal_tracking,
          postal_sent_at: t.postal_sent_at,
        }))}
        statuses={statuses.map((s) => ({ id: s.id, name: s.name, color: s.color, category: s.category }))}
        statusName={t.status_name}
        history={JSON.parse(JSON.stringify(history))}
        notes={JSON.parse(JSON.stringify(notes))}
        items={JSON.parse(JSON.stringify(ticketItems))}
        attachments={JSON.parse(JSON.stringify(attachments))}
        timeEntries={JSON.parse(JSON.stringify(timeEntries))}
        workLog={workLog}
        activeTimer={activeTimer ? (plain(activeTimer) as any) : null}
        estimate={estimate ? { id: estimate.id, number: estimate.number, status: estimate.status??'', total: estimate.total, version: estimate.version } : null}
        invoice={invoice ? { id: invoice.id, number: invoice.number, status: invoice.status??'', total: invoice.total, paid: invoice.paid } : null}
        warranty={warranty ? { id: warranty.id, end_date: warranty.end_date, terms: warranty.terms } : null}
        messages={JSON.parse(JSON.stringify(messages))}
        parts={JSON.parse(JSON.stringify(parts))}
        services={JSON.parse(JSON.stringify(services))}
        tariffs={JSON.parse(JSON.stringify(tariffs))}
        users={users.map((u: any) => ({ id: u.id, name: u.name, role: u.role, avatar_color: u.avatar_color }))}
        flags={{ canEdit,canEstimate:'canEstimate' in data?data.canEstimate:canFinancial,canItems:'canItems' in data?data.canItems:canEdit,canTechnical:'canTechnical' in data?data.canTechnical:canEdit,canQc:'canQc' in data?data.canQc:canEdit,canNotes:'canNotes' in data?data.canNotes:canEdit,canTrack, canStatus, canFinancial, canReveal, hidePrices }}
        financialSummary={{ subtotal, cost, paid, availableAdvance, pendingAdvance }}
        nativeReadOnly={nativeReadOnly}
        nativeTimeSnapshot={timeSnapshot}
        financialReview={({notes:financialNotes,basis:costBasis})}
      />
      {pagination&&pagination.totalPages>1&&<div className="card overflow-hidden mt-4"><p className="px-4 pt-3 text-xs text-zinc-500">هر صفحه، بخش متناظر سوابق، یادداشت‌ها، اقلام، فایل‌ها و پیگیری عملکرد را نمایش می‌دهد.</p><Pagination base={`/repairs/${ticketId}`} sp={sp} page={pagination.page} perPage={pagination.perPage} total={pagination.total} totalPages={pagination.totalPages} unit="ردیف در هر بخش" /></div>}
    </div>
  );
}
