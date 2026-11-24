import type {Session} from '@/lib/auth';

import {readyApplicationPostgres} from '@/lib/db/pg-application';
import {PostgresDailyReports} from '@/lib/db/pg-daily-reports';
import {postgresCookieBranch} from '@/lib/db/pg-branch';
import { BRANCH_COOKIE } from "@/lib/branch";
import { requirePageAccess } from "@/lib/page-access";
import { cookies } from "next/headers";

import { toJalaali, toGregorian, jalaaliMonthLength, jWeekdayIndexOfMonthStart } from "@/lib/jdate";

import { DailyReportClient } from "./daily-report-client";
import type { DayCell } from "./calendar-view";
import type { DailyReport } from "./report-sheet";

export const dynamic = "force-dynamic";

export default async function DailyReportPage({
  searchParams,
}: {
  searchParams: Promise<{ jy?: string; jm?: string }>;
}) {
  const session=await requirePageAccess('/daily-report'),cookieStore=await cookies();

  const sp = await searchParams;
  const now = new Date();
  const tj = toJalaali(now.getUTCFullYear(), now.getUTCMonth() + 1, now.getUTCDate());
  const requestedYear = Number(sp.jy);
  const requestedMonth = Number(sp.jm);
  const jy = Number.isInteger(requestedYear) && requestedYear >= 1200 && requestedYear <= 1600 ? requestedYear : tj.jy;
  const jm = Number.isInteger(requestedMonth) && requestedMonth >= 1 && requestedMonth <= 12 ? requestedMonth : tj.jm;

  const monthLen = jalaaliMonthLength(jy, jm);
  const firstWeekday = jWeekdayIndexOfMonthStart(jy, jm);
  const firstG = toGregorian(jy, jm, 1);
  const lastG = toGregorian(jy, jm, monthLen);
  const fromIso = `${firstG.gy}-${String(firstG.gm).padStart(2, "0")}-${String(firstG.gd).padStart(2, "0")}`;
  const toIso = `${lastG.gy}-${String(lastG.gm).padStart(2, "0")}-${String(lastG.gd).padStart(2, "0")}`;
  const pad = (n: number) => String(n).padStart(2, "0");
  const todayIso = `${now.getUTCFullYear()}-${pad(now.getUTCMonth() + 1)}-${pad(now.getUTCDate())}`;

  const {reportRows,overview,branch,streak}=await loadDailyMonth(session,cookieStore,fromIso,toIso,todayIso);

  // Pass JSON-safe values through the server/client boundary.
  const plainReports = JSON.parse(JSON.stringify(reportRows)) as DailyReport[];
  const reports: Record<string, DailyReport> = {};
  for (const r of plainReports) reports[r.report_date] = r;

// خانه‌های تقویم: وضعیت گزارش + فعالیت واقعی هر روز
  const days: DayCell[] = [];
  for (let jd = 1; jd <= monthLen; jd++) {
    const g = toGregorian(jy, jm, jd);
    const iso = `${g.gy}-${String(g.gm).padStart(2, "0")}-${String(g.gd).padStart(2, "0")}`;
    const rep = reports[iso];
    const ov = overview.get(iso);
    const isFuture = iso > todayIso;
    const isToday = iso === todayIso;
    const state: DayCell["state"] = rep
      ? rep.status === "submitted"
        ? "submitted"
        : "draft"
      : isFuture
        ? "none"
        : (ov?.minutes || ov?.tickets) || (jy === tj.jy && jm === tj.jm && jd <= tj.jd)
          ? "missing"
          : "none";

    days.push({
      iso,
      jd,
      weekday: new Date(Date.UTC(g.gy, g.gm - 1, g.gd)).getUTCDay(),
      inMonth: true,
      isToday,
      isFuture,
      state,
      mood: rep?.mood ?? null,
      minutes: rep?.worked_minutes ?? ov?.minutes ?? 0,
      tickets: rep?.ticket_count ?? ov?.tickets ?? 0,
    });
  }

  // آمار ماه
  const submitted = plainReports.filter((r) => r.status === "submitted").length;
  const moods = reportRows.filter((r) => r.status === "submitted" && r.mood).map((r) => r.mood);
  const avgMood = moods.length ? moods.reduce((a: number, b: number) => a + b, 0) / moods.length : 0;

  // زنجیرهٔ پیوسته
  const monthMinutes = [...overview.values()].reduce((s, v) => s + v.minutes, 0);

  return (
    <DailyReportClient
      key={`${jy}-${jm}-${branch ?? "all"}`}
      jy={jy}
      jm={jm}
      monthLen={monthLen}
      firstWeekday={firstWeekday}
      days={days}
      reports={reports}
      stats={{
        submitted,
        drafts: plainReports.length - submitted,
        streak,
        avgMood,
        totalMinutes: monthMinutes,
      }}
      canWrite={!!session.user.id}
      todayIso={todayIso}
    />
  );
}

async function loadDailyMonth(session:Session,cookieStore:Awaited<ReturnType<typeof cookies>>,fromIso:string,toIso:string,todayIso:string){
 {const app=await readyApplicationPostgres(),selectedBranch=await postgresCookieBranch(app.database,app.schema,session,cookieStore.get(BRANCH_COOKIE)?.value),repo=new PostgresDailyReports(app.database,app.schema),token=cookieStore.get('repaid_session')?.value;return app.database.transaction(async()=>{const result=await repo.get(token,selectedBranch,new URLSearchParams({from:fromIso,to:toIso}));if(!result.reports||!result.stats)throw Error('Daily month report contract differs');return {reportRows:result.reports,overview:await repo.overview(token,selectedBranch,session.user.id,fromIso,toIso),branch:selectedBranch,streak:result.stats.streak};},{isolation:'repeatable read',readOnly:true});}

}
