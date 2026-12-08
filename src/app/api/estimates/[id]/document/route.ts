
import {PostgresEstimates} from "@/lib/db/pg-estimates";
import {postgresFinancialRequest} from "@/lib/db/pg-financial-http";
import {postgresFailure} from "@/lib/db/pg-http";
import {postgresRelation} from "@/lib/db/postgres-auth";
import {currentPrintSettings} from "@/lib/print-settings-server";
import { NextRequest } from "next/server";
import QRCode from "qrcode";

import { escapeHtml } from "@/lib/html";

import { fmtMoney, fmtDate, fmtDateTime, toFaDigits } from "@/lib/format";
import {PRINT_FONT_ROOT} from '@/lib/network-policy';
import {documentTemplateCss,htmlDocumentSections} from '@/components/document-print';
import {documentTemplate,orderedDocumentFields,type DocumentField} from '@/lib/document-template';
import {documentPrintCss,printProfile} from '@/lib/print-settings';

import {customerDisplayName} from '@/lib/customer-identity';

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const {id}=await params,data=await loadDocument(req,id);if(data instanceof Response)return data;
    const {e,items,documentSettings,shop,origin}=data,money=(value:Parameters<typeof fmtMoney>[0])=>fmtMoney(value,data.currencyUnit);
    const trackingUrl=typeof e.public_token==='string'&&/^[a-f0-9]{64}$/.test(e.public_token)?`${origin}/track/estimate/${e.public_token}`:null;
    const trackingImage=trackingUrl?await QRCode.toDataURL(trackingUrl,{margin:1,width:240}):null;
    const customerName=escapeHtml(customerDisplayName(e));
    for (const key of Object.keys(e)) if (typeof e[key] === "string") e[key] = escapeHtml(e[key]);
    if (e.signature_data && !/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(e.signature_data)) e.signature_data = null;

    const columns=orderedDocumentFields('estimate',documentTemplate(documentSettings.print_template,'estimate')).filter(field=>!field.hidden);
    const headings=columns.map(field=>`<th scope="col" data-print-field="${field.id}">${escapeHtml(field.title)}</th>`).join('');
    const rows=items.map(item=>{
      const values:Partial<Record<DocumentField,string>>={
        description:item.name??'—',quantity:toFaDigits(String(item.qty)),unitPrice:money(item.unit_price),lineTotal:money(item.total),
      };
      return `<tr>${columns.map(field=>`<td class="${field.id==='description'?'':'num'}">${escapeHtml(values[field.id])}</td>`).join('')}</tr>`;
    }).join('');

    const statusFa: Record<string, string> = {
      draft: "پیش‌نویس", sent: "ارسال‌شده", approved: "تأیید مشتری", rejected: "رد شده", expired: "منقضی",
    };

    const body = htmlDocumentSections("estimate",documentSettings,{
      header: `<div class="head">
  <div class="document-brand" style="flex:1">
    ${documentSettings.print_logo&&documentSettings.print_show_logo==='1'?`<img class="document-logo" src="${escapeHtml(documentSettings.print_logo)}" alt="نشان شرکت"/>`:''}
    <strong class="document-brand-name">${documentSettings.print_brand?escapeHtml(documentSettings.print_brand):shop}</strong>
    ${documentSettings.print_registration?`<div class="document-contact">${escapeHtml(documentSettings.print_registration)}</div>`:''}
    ${documentSettings.business_phone?`<div class="document-contact" dir="ltr">${escapeHtml(documentSettings.business_phone)}</div>`:''}
    ${documentSettings.business_address?`<div class="document-contact">${escapeHtml(documentSettings.business_address)}</div>`:''}
    <div class="muted">برآورد هزینه تعمیرات</div>
    ${e.ticket_number ? `<div class="muted">پذیرش: <span class="num">${e.ticket_number}</span></div>` : ""}
  </div>
  <div style="text-align:left">
    <h1 class="num" dir="ltr">${e.number}</h1>
    <div class="muted">تاریخ صدور: ${fmtDate(e.created_at)}</div>
    <div class="muted">اعتبار تا: ${fmtDate(e.valid_until)}</div>
    <div class="badge">وضعیت: ${statusFa[e.status] ?? e.status}</div>
  </div>
</div>`,
      party: `<div class="info">
  <strong>صورتحساب برای:</strong> ${e.company || customerName}<br/>
  ${e.mobile ? `تلفن: <span class="num">${toFaDigits(e.mobile)}</span><br/>` : ""}
  ${(e.brand||e.model) ? `دستگاه: ${e.brand??''} ${e.model ?? ""}<br/>` : ""}
</div>`,
      items: `<table><thead><tr>${headings}</tr></thead>
<tbody>${rows}</tbody></table>`,
      totals: `<div class="totals">
  <div><span>جمع کل اقلام</span><span class="num">${money(e.subtotal)}</span></div>
  ${e.discount > 0 ? `<div><span>تخفیف</span><span class="num">−${money(e.discount)}</span></div>` : ""}
  <div><span>مالیات و عوارض</span><span class="num">${money(e.tax)}</span></div>
  <div class="grand"><span>مبلغ قابل پرداخت</span><span class="num">${money(e.total)}</span></div>
</div>`,
      notes: `${(e.notes || e.terms) ? `<p class="muted" style="margin-top:18px;line-height:2">${e.notes ?? ""} ${e.terms ?? ""}</p>` : ""}`,
      evidence: e.signature_data ? `
<div class="document-signed-evidence" style="margin-top:22px;border:1px solid #ddd;border-radius:8px;padding:14px;background:#fafafa">
  <div style="font-size:13px;font-weight:700;color:#059669;margin-bottom:8px">تأیید و امضای مشتری</div>
  <div style="display:flex;align-items:center;gap:16px;flex-wrap:wrap">
    <img src="${e.signature_data}" alt="امضای مشتری" style="display:block;width:100%;max-width:360px;height:120px;object-fit:contain;padding:12px;box-sizing:border-box;border:1px solid #d4d4d8;border-radius:12px;background:#fff"/>
    <div style="font-size:12px;line-height:2">
      <div>امضاکننده: <strong>${e.signed_name ?? ""}</strong></div>
      <div class="muted">تاریخ و ساعت امضا: ${fmtDateTime(e.signed_at)}</div>
      <div class="muted">نشانی IP: <span class="num" dir="ltr">${e.signed_ip ?? "—"}</span></div>
    </div>
  </div>
  <div class="muted" style="margin-top:8px;font-size:10.5px">این امضای الکترونیکی به‌منزله امضای دست‌نویس مشتری است و تأیید مبلغ و شروع تعمیر را اثبات می‌کند (مطابق قوانین تجارت الکترونیک).</div>
</div>` : '',
      signature: !e.signature_data ? `<div class="document-signature-lines" style="margin-top:26px;display:flex;justify-content:space-between;font-size:12px;color:#555">
  <div>امضای مشتری: ......................................</div>
  <div>مهر و امضای تعمیرگاه: ......................................</div>
</div>` : '',
      tracking: trackingUrl&&trackingImage?`<div class="qr">
  <p class="muted noprint">تأیید یا رد این برآورد به‌صورت آنلاین:</p>
  <img src="${escapeHtml(trackingImage)}" alt="QR تأیید برآورد" width="110"/>
  <div class="muted num" dir="ltr">${escapeHtml(trackingUrl)}</div>
</div>`:'',
      terms: `<p class="foot">این برآورد صرفاً اعلام هزینه است و تا پیش از تأیید مشتری، هیچ عملیاتی انجام نمی‌شود. پس از تأیید، موارد تأییدشده مشمول شرایط گارانتی درج‌شده در رسید پذیرش خواهد بود.</p>`,
    });
    const html = `<!doctype html><html lang="fa" dir="rtl"><head><meta charset="utf-8"><title>برآورد ${e.number}</title>
<style>
  @font-face { font-family: Vazirmatn; src: url("${PRINT_FONT_ROOT}/Vazirmatn-Regular.woff2") format("woff2"); font-weight: 400; font-display: swap; }
  @font-face { font-family: Vazirmatn; src: url("${PRINT_FONT_ROOT}/Vazirmatn-Bold.woff2") format("woff2"); font-weight: 700; font-display: swap; }
  * { font-family: Vazirmatn, system-ui, sans-serif; box-sizing: border-box; }
  body{max-width:700px;margin:32px auto;color:#1c1c1c;padding:0 20px;background:#fff}
  .head{display:flex;justify-content:space-between;align-items:flex-start;border-bottom:2px solid #111;padding-bottom:12px}
  h1{font-size:19px;margin:0 0 4px}
  .muted{color:#777;font-size:12px}
  .badge{display:inline-block;background:#eef;padding:2px 10px;border-radius:12px;font-size:11px;margin-top:6px}
  .info{margin-top:18px;font-size:13px;line-height:2}
  table{width:100%;border-collapse:collapse;margin-top:18px;font-size:13px}
  th,td{padding:8px 8px;border-bottom:1px solid #e5e5e5;text-align:right}
  th{font-size:12px;color:#555;border-bottom:1.5px solid #999}
  .num{font-variant-numeric:tabular-nums}
  .totals{margin-top:14px;margin-right:auto;width:240px;font-size:13px}
  .totals div{display:flex;justify-content:space-between;padding:4px 0}
  .grand{font-weight:700;border-top:1.5px solid #333;padding-top:6px;font-size:14px}
  .foot{margin-top:26px;font-size:11px;color:#888;border-top:1px solid #eee;padding-top:10px;line-height:1.9}
  .qr{margin-top:14px;text-align:center}
  @media print {
    body{margin:0;padding:12mm}
    .noprint{display:none}
  }
  ${documentPrintCss(documentSettings)}${documentTemplateCss}
</style></head><body class="document-sheet" data-document="estimate">
<div class="noprint" style="margin-bottom:18px"><button id="document-print" type="button">چاپ / ذخیره PDF</button><p>برای خروجی تمیز، سربرگ و پابرگ مرورگر را در پنجرهٔ چاپ خاموش کنید.</p></div>
${body}
<script nonce="${escapeHtml(req.headers.get('x-nonce')??'')}">async function printDocument(){await document.fonts.ready;await Promise.all(Array.from(document.images).map(image=>image.decode().catch(()=>{})));window.print()}document.getElementById('document-print').addEventListener('click',printDocument);if(new URLSearchParams(location.search).get('print')==='1')printDocument();</script>
</body></html>`;
    return new Response(html, { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control":"private, no-store" } });
  } catch (e) {
    return (postgresFailure(e));
  }
}

async function loadDocument(req:NextRequest,id:string){
 {const ctx=await postgresFinancialRequest(req,"estimates.view"),bundle=await new PostgresEstimates(ctx.database,ctx.schema).detail(ctx.token,ctx.branchId,Number(id)),settings=Object.fromEntries((await ctx.database.query(`SELECT key,value FROM ${postgresRelation(ctx.schema,"settings")} WHERE key IN ('business_name','public_base_url','currency_unit')`)).rows.map(row=>[String(row.key),String(row.value??"")]));return {...bundle,documentSettings:printProfile(await currentPrintSettings(),'estimate'),shop:escapeHtml(settings.business_name||"تعمیرگاه"),origin:escapeHtml(new URL(settings.public_base_url||process.env.APP_ORIGIN||req.nextUrl.origin).origin),currencyUnit:settings.currency_unit==="rial"?"rial" as const:"toman" as const};}

}
