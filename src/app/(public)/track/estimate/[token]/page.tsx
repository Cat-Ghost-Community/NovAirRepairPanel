
import {readyApplicationPostgres} from "@/lib/db/pg-application";
import {PostgresEstimates} from "@/lib/db/pg-estimates";

import { SignatureView } from "@/components/signature-pad";
import { notFound } from "next/navigation";

import { fmtMoney, fmtDate, fmtDateTime } from "@/lib/format";
import { TrackActions } from "../../[token]/track-actions";

import {customerDisplayName} from '@/lib/customer-identity';

export const dynamic = "force-dynamic";

export default async function TrackEstimatePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const data=(await (async()=>{const app=await readyApplicationPostgres();return new PostgresEstimates(app.database,app.schema).publicDetail(token);})());
  if(!data)notFound();const {e,items,shop}=data,money=(value:Parameters<typeof fmtMoney>[0])=>fmtMoney(value,data.currencyUnit);

  if (e.status !== "sent" && e.status !== "viewed") {
    return (
      <div className="min-h-dvh flex items-center justify-center bg-zinc-100 dark:bg-zinc-950 p-4">
        <div className="card card-pad text-center max-w-sm">
          <h1 className="font-semibold">برآورد {e.number} قبلاً {e.status === "approved" ? "تأیید" : e.status === "rejected" ? "رد" : "بررسی"} شده است</h1>
          {e.status === "approved" && e.signature_data && (
            <div className="mt-3 space-y-2">
              <SignatureView dataUrl={e.signature_data} alt="امضای تأیید" className="w-full sm:max-w-md" />
              <p className="text-sm">امضاکننده: <strong>{e.signed_name}</strong></p>
              <p className="text-xs text-zinc-400">تاریخ امضا: {fmtDateTime(e.signed_at)}</p>
            </div>
          )}
          <p className="text-sm text-zinc-500 mt-1">برای هر سوال با تعمیرگاه تماس بگیرید.</p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-dvh bg-zinc-100 dark:bg-zinc-950 py-8 px-4">
      <div className="max-w-lg mx-auto card card-pad">
        <div className="text-center mb-4">
          <span className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-brand-600 text-white text-xl font-bold">R</span>
          <div className="mt-2 text-lg font-bold">{shop}</div>
          <div className="text-sm text-zinc-500">برآورد برای پذیرش <span className="font-mono">{e.ticket_number ?? e.number}</span></div>
        </div>
        <h1 className="font-semibold">{customerDisplayName(e)}، برآورد هزینه شما آماده است</h1>
        {e.brand && <p className="text-sm text-zinc-500">{e.brand} {e.model}</p>}
        <div className="mt-3 divide-y divide-zinc-100 dark:divide-zinc-800/60">
          {items.map((i) => (
            <div key={i.id} className="flex justify-between py-2 text-sm">
              <span>{i.name}</span>
              <span>{money(i.total)}</span>
            </div>
          ))}
        </div>
        <div className="flex justify-between pt-2 mt-1 border-t border-zinc-200 dark:border-zinc-800 font-bold">
          <span>جمع با احتساب مالیات</span><span>{money(e.total)}</span>
        </div>
        <p className="mt-3 text-xs text-zinc-400">{e.notes} {e.terms} اعتبار تا {e.valid_until ? fmtDate(String(e.valid_until)) : "—"}.</p>
        <TrackActions estimateToken={e.public_token} customerName={customerDisplayName(e)} total={e.total} validUntil={e.valid_until} currencyUnit={data.currencyUnit}/>
      </div>
    </div>
  );
}
