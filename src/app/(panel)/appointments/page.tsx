import {postgresIntegration} from '@/lib/db/pg-integration-config';
import {postgresShellState} from '@/lib/db/pg-shell';
import {readyApplicationPostgres} from '@/lib/db/pg-application';
import {PostgresAppointments} from '@/lib/db/pg-appointments';
import {hasPerm} from '@/lib/perms-shared';
import { requirePageAccess } from "@/lib/page-access";
import Link from "next/link";

import { fmtDateTime, toFaDigits } from "@/lib/format";
import { EmptyState } from "@/components/ui";
import { ConvertButton } from "./convert-button";
import { NewAppointmentButton } from "./new-appointment";
import { AppointmentActions } from "./appointment-actions";
import { Pagination } from "@/components/pagination";

import { cookies } from "next/headers";
import { BRANCH_COOKIE } from "@/lib/branch";

export const dynamic = "force-dynamic";

const STATUS_LABEL: Record<string, string> = { requested: "درخواستی", confirmed: "تأییدشده", completed: "انجام‌شده", cancelled: "لغوشده", converted: "تبدیل‌شده" };
const STATUS_BADGE: Record<string, string> = {
  requested: "badge-amber", confirmed: "badge-blue", completed: "badge-green", cancelled: "badge-gray", converted: "badge-green",
};

export default async function AppointmentsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  await requirePageAccess("/appointments");
  const cookieStore = await cookies();
  const sp=await searchParams;
  const native=Boolean(postgresIntegration());
  const {appts,customers,technicians,upcoming,total,page,perPage,totalPages,canCreate,canManage,canConvert}=await(async()=>{
    {
      const state=await postgresShellState(cookieStore.get('repaid_session')?.value,cookieStore.get(BRANCH_COOKIE)?.value),{database,schema}=await readyApplicationPostgres(),repo=new PostgresAppointments(database,schema),token=cookieStore.get('repaid_session')?.value,branch=state.scope?.branchId??null;
      const data=await repo.list(token,branch,{q:sp.q,status:sp.status,page:Number(sp.page??1),perPage:Number(sp.perPage??50)}),customerData=await repo.selectors(token,branch,{kind:'customers'}),techData=await repo.selectors(token,branch,{kind:'technicians'});
      return {...data,appts:data.appointments as any[],customers:customerData.options.map(c=>({id:Number(c.id),first_name:String(c.first_name??''),last_name:String(c.last_name??''),mobile:String(c.mobile??'')})),technicians:techData.options.map(u=>({id:Number(u.id),name:String(u.name),role:String(u.role)})),canCreate:hasPerm(state.permissions,'appointments.create'),canManage:hasPerm(state.permissions,'appointments.manage'),canConvert:hasPerm(state.permissions,'repairs.create')};
    }

})();

  return (
    <div className="mx-auto max-w-5xl p-4 sm:p-6">
      <div className="page-head">
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <div>
            <h1 className="page-title">نوبت‌ها</h1>
            <p className="page-sub">
              {toFaDigits(upcoming)} نوبت پیش‌رو — با تبدیل نوبت، یک پذیرش آماده به‌صورت خودکار ساخته می‌شود.
            </p>
          </div>
          {canCreate&&<NewAppointmentButton customers={customers} technicians={technicians} native={native} />}
        </div>
      </div>
      {appts.length === 0 ? (
        <div className="card"><EmptyState icon="calendar-days" title="نوبتی نیست" body="مشتری‌ها قبل از مراجعه نوبت رزرو می‌کنند — با یک کلیک به پذیرش تبدیل می‌شود." /></div>
      ) : (
        <div className="space-y-2">
          {appts.map((a) => (
            <div key={a.id} className="card card-pad flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="text-sm font-medium">
                  {a.repair_type ? a.repair_type + " — " : ""}
                  {a.customer_id ? (
                    <Link href={`/customers/${a.customer_id}`} className="text-brand-600 hover:underline">{a.first_name} {a.last_name}</Link>
                  ) : "—"}
                </div>
                <div className="text-[13px] text-zinc-500">
                  {fmtDateTime(a.preferred_at)}
                  {a.brand && a.model ? ` · ${a.brand} ${a.model}` : ""}
                  {a.tech_name ? ` · تعمیرکار: ${a.tech_name}` : ""}
                </div>
                {a.notes && <div className="text-xs text-zinc-400 mt-0.5">{a.notes}</div>}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <span className={STATUS_BADGE[a.status] ?? "badge-gray"}>{STATUS_LABEL[a.status] ?? a.status}</span>
                {canConvert && ['requested','confirmed'].includes(a.status) && a.customer_id && (
                  <ConvertButton appointmentId={Number(a.id)} customerId={Number(a.customer_id)} deviceId={a.device_id ? Number(a.device_id) : null} repairType={a.repair_type ?? null} native={native} version={(Number(a.version))} />
                )}
                {canManage && a.status !== "converted" && a.customer_id && (
                  <AppointmentActions id={Number(a.id)} status={a.status} preferredAt={a.preferred_at} notes={a.notes} version={(Number(a.version))} />
                )}
              </div>
            </div>
          ))}
          <div className="card overflow-hidden">
            <Pagination base="/appointments" sp={sp} page={page} totalPages={totalPages} total={total} perPage={perPage} unit="نوبت" />
          </div>
        </div>
      )}
    </div>
  );
}
