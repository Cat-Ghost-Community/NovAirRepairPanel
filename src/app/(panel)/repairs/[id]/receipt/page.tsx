
import {readyApplicationPostgres} from '@/lib/db/pg-application';
import {postgresCookieBranch} from '@/lib/db/pg-branch';
import {readPostgresRepairReceipt} from '@/lib/db/pg-repair-receipt';
import {customerDisplayName} from '@/lib/customer-identity';
import { SignatureView } from "@/components/signature-pad";
import { requirePageAccess } from "@/lib/page-access";

import { cookies } from "next/headers";

import { fmtMoney as formatMoney, fmtDate, fmtDateTime, toFaDigits } from "@/lib/format";
import PrintControls from "./print-controls";

import {DocumentBrand,DocumentSections,DocumentPrintStyles} from '@/components/document-print';
import {documentTemplate,orderedDocumentFields,type DocumentField} from '@/lib/document-template';

import {printPaper,printProfile} from '@/lib/print-settings';
import {currentDeviceCatalog} from '@/lib/current-device-catalog';
import {deviceTypeLabel} from '@/lib/device-catalog';
import {HttpError} from '@/lib/http-error';
import {notFound} from 'next/navigation';

export const dynamic = "force-dynamic";

export default async function ReceiptPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const session = await requirePageAccess("/repairs/[id]/receipt");
  const { id } = await params;
  const ticketId = Number(id);
  if (!Number.isSafeInteger(ticketId) || ticketId <= 0) notFound();
  const sp=await searchParams,store=await cookies();
  const {database,schema}=await readyApplicationPostgres();
  const branch=await postgresCookieBranch(database,schema,session,store.get('repaid_branch')?.value);
  const data=await readPostgresRepairReceipt(database,schema,store.get('repaid_session')?.value,branch,ticketId).catch(error=>{
   if(error instanceof HttpError && [403,404].includes(error.status)) notFound();
   throw error;
  });
  const {t,position,shop,trackingBase}=data,documentSettings=printProfile(data.documentSettings,'receipt'),catalog=await currentDeviceCatalog(),paper=printPaper(sp.paper,documentSettings.print_receipt_paper),showPrice=sp.price!=='0'&&!data.hidePrices,deposit=position.review?null:position.net;
  const fmtMoney=(value:number|bigint|string|null|undefined)=>formatMoney(value,data.currencyUnit);

  const facts:Partial<Record<DocumentField,string|null>>={
    device:deviceTypeLabel(catalog,t.type),model:`${t.brand??'—'} ${t.model??''}`.trim(),
    imei:t.imei,serial:t.serial,color:t.color,problem:t.problem??'—',
    condition:t.condition_notes,accessories:t.accessories,repairType:t.repair_type,
    dueDate:t.estimated_completion?fmtDate(t.estimated_completion):null,
    diagnosisFee:showPrice&&t.diagnostic_fee>0?fmtMoney(t.diagnostic_fee):null,
    security:t.security_type?'ثبت شده (تحویل با رسید)':null,
  };
  const rows=orderedDocumentFields('receipt',documentTemplate(documentSettings.print_template,'receipt'))
    .filter(field=>!field.hidden&&facts[field.id]);

  return (
    <div className="overflow-x-auto print:overflow-visible">
    <DocumentPrintStyles settings={documentSettings} paper={paper} document="receipt"/>
    <div className={`receipt mx-auto w-full p-4 ${paper === "roll" ? "max-w-[8cm]" : "max-w-[21cm]"} bg-white text-black`}>
      <PrintControls paper={paper} priceHidden={!showPrice} />

      <div className="receipt-sheet document-sheet" data-document="receipt">
        <DocumentSections kind="receipt" settings={documentSettings} blocks={{
          header: (<>
              <header className="text-center border-b-2 border-black pb-2">
                <DocumentBrand name={shop} settings={documentSettings}/>
                {t.branch_name && <p className="text-xs">{t.branch_name}{t.branch_phone ? ` — ${t.branch_phone}` : ""}</p>}
                <p className="text-sm font-bold mt-1">رسید پذیرش دستگاه</p>
              </header>
          </>),
          party: (<>
              <div className="flex items-start justify-between gap-3 mt-3 text-sm">
                <div className="space-y-0.5">
                  <p><b>شماره پذیرش:</b> <span className="font-mono text-base">{t.number}</span></p>
                  <p><b>تاریخ:</b> {fmtDate(t.created_at)}</p>
                  <p><b>مشتری:</b> {customerDisplayName(t)}</p>
                  <p dir="ltr" className="text-right"><b>تلفن:</b> {toFaDigits(t.mobile ?? t.phone ?? "—")}</p>
                  {t.address && <p className="text-xs"><b>نشانی:</b> {t.address}</p>}
                </div>
              </div>
          </>),
          tracking: (<>
                {trackingBase&&<div className="text-center shrink-0">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={`/api/qr?text=${encodeURIComponent(trackingBase+'/track?ticket='+encodeURIComponent(t.number))}`} alt="QR پیگیری" className="h-20 w-20" />
                  <p className="text-[11px] mt-0.5">اسکن برای پیگیری</p>
                </div>}
          </>),
          items: (<>
              <table className="w-full mt-3 border-collapse text-sm">
                <tbody>
                  {rows.map(field=>(
                    <tr key={field.id} className="align-top" data-print-field={field.id}>
                      <th scope="row" className="border border-zinc-300 px-1.5 py-1 w-[32%] text-start font-medium text-xs">{field.title}</th>
                      <td className="border border-zinc-300 px-1.5 py-1 whitespace-pre-wrap">{facts[field.id]}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
          </>),
          totals: (<>
              {showPrice&&deposit==null&&<p className="mt-2 text-sm">ماندهٔ دریافت نیازمند بررسی مالی است.</p>}
              {deposit!=null&&deposit > 0 && showPrice && (
                <p className="mt-2 text-sm"><b>خالص دریافت قطعی پس از استرداد:</b> {fmtMoney(deposit)}</p>
              )}
              {showPrice&&position.pending>0&&<p className="mt-2 text-xs text-zinc-600">اسناد در انتظار وصول: {fmtMoney(position.pending)}؛ این مبلغ دریافت قطعی نیست.</p>}

          </>),
          terms: (<>
              <div className="mt-4 text-xs leading-5 border border-black p-2">
                <p className="font-bold">شرایط تحویل:</p>
                <p>۱. دستگاه پس از اتمام تعمیر حداکثر تا ۳۰ روز نگهداری می‌شود؛ پس از آن هزینه نگهداری تعلق می‌گیرد.</p>
                <p>۲. مسئولیت اطلاعات ذخیره‌شده دستگاه بر عهده مشتری است؛ قبل از تحویل نسخه پشتیبان تهیه کنید.</p>
                <p>۳. این رسید هنگام تحویل دستگاه همراه داشته باشید.</p>
              </div>
          </>),
          evidence: (<>
              {/* رسید تحویل حضوری با امضا — فقط وقتی تحویل با امضا ثبت شده باشد چاپ می‌شود */}
              {t.delivery_signature && (
                <div className="document-signed-evidence print-avoid-break mt-3 border-2 border-black p-2">
                  <p className="font-bold text-sm">رسید تحویل دستگاه — امضای تحویل‌گیرنده</p>
                  <div className="flex flex-col items-start gap-3 mt-2 sm:flex-row print:flex-row">
                    <SignatureView dataUrl={t.delivery_signature} alt="امضای تحویل‌گیرنده" className="w-full sm:max-w-md" compact />
                    <div className="text-xs leading-5">
                      <p><b>تحویل‌گیرنده:</b> {t.delivery_signed_name ?? "—"}</p>
                      <p><b>تاریخ و ساعت تحویل:</b> {fmtDateTime(t.delivery_signed_at)}</p>
                      <p><b>شماره پذیرش:</b> <span className="font-mono">{t.number}</span></p>
                    </div>
                  </div>
                  <p className="text-[11px] leading-4 mt-2 border-t border-black pt-1">
                    تحویل‌گیرنده با امضای خود تأیید می‌کند دستگاه تعمیرشده به‌همراه لوازم همراه ذکرشده در این رسید، سالم و کامل تحویل گرفته شد و از انجام کار و هزینه نهایی مطابق فاکتور اطلاع دارد.
                  </p>
                </div>
              )}
          </>),
          signature: (<>
              <div className="document-signature-lines flex justify-between mt-6 text-sm">
                {t.delivery_signature ? (
                  <div className="text-xs">امضای مشتری در کادر بالا ثبت شده است.</div>
                ) : (
                  <div>
                    <p className="border-t border-black pt-1 px-6">امضای مشتری</p>
                  </div>
                )}
                <div>
                  <p className="border-t border-black pt-1 px-6">مهر و امضای تعمیرگاه</p>
                </div>
              </div>
          </>),
        }}/>
      </div>
    </div>
    </div>
  );
}
