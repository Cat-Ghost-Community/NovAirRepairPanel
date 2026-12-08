import {createHash} from 'node:crypto';

import { assertOutboundUrl } from "./outbound";

/**
 * تاریخچه وضعیت مرسوله پستی از سامانه رهگیری پست ایران.
 * - چند endpoint شناخته‌شده به‌ترتیب امتحان می‌شود (در صورت در دسترس بودن)
 * - URL سفارشی از تنظیمات: settings → postal_api_url (با {code}) — مثلاً وب‌سرویس apieco
 * - کش ۱۰ دقیقه‌ای در حافظه تا صفحه پیگیری کند نشود
 * - در صورت خطا/عدم دسترسی: آرایه خالی برمی‌گردد و رابط فقط لینک رهگیری دستی را نشان می‌دهد
 */
export type PostalEvent = { title: string; date: string; location?: string };

const cache = new Map<string, { t: number; events: PostalEvent[] | null }>();
const CACHE_MS = 10 * 60 * 1000;
const TIMEOUT_MS = 4000;
const MAX_RESPONSE_BYTES = 256 * 1024;
const MAX_CACHE_ENTRIES = 512;

function extractEvents(data: unknown): PostalEvent[] {
  // جستجوی بازگشتی: اولین آرایه‌ای از آبجکت‌هایی که شبیه رویداد رهگیری‌اند
  const looksLikeEvent = (o: unknown): o is Record<string,unknown> =>
    !!o && typeof o === "object" && !Array.isArray(o) &&
    Object.keys(o).some((k) => /date|time/i.test(k)) &&
    Object.keys(o).some((k) => /desc|status|title|state|event|details/i.test(k));

  const found: Record<string,unknown>[] = [];
  const walk = (v: unknown, depth = 0) => {
    if (found.length || depth > 6) return;
    if (Array.isArray(v)) {
      if (v.length > 0 && v.every(looksLikeEvent)) { found.push(...v.slice(0,100)); return; }
      v.forEach((x) => walk(x, depth + 1));
    } else if (v && typeof v === "object") {
      Object.values(v).forEach((x) => walk(x, depth + 1));
    }
  };
  walk(data);

  const text=(value:unknown)=>typeof value==='string'||typeof value==='number'?String(value).trim().slice(0,300):'';
  return found
    .map((e) => ({
      title: text(e.desc ?? e.description ?? e.status ?? e.title ?? e.event ?? e.EventDesc ?? e.Status),
      date: text(e.date ?? e.Date ?? e.eventDate ?? e.SendDate ?? e.datetime ?? e.DateTime),
      location: text(e.location ?? e.city ?? e.office ?? e.Location)||undefined,
    }))
    .filter((e) => e.title);
}

async function readPostalResponse(response:Response):Promise<unknown>{
  const reader=response.body?.getReader();
  if(!reader)throw new Error('Empty postal response');
  const chunks:Uint8Array[]=[];
  let bytes=0;
  try{
    for(;;){
      const {done,value}=await reader.read();
      if(done)break;
      bytes+=value.byteLength;
      if(bytes>MAX_RESPONSE_BYTES){await reader.cancel();throw new Error('Postal response exceeds the size limit');}
      chunks.push(value);
    }
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  }finally{reader.releaseLock();}
}

export async function fetchPostalEventsWithSettings(code: string,custom:string): Promise<PostalEvent[]> {
  const clean = String(code ?? "").trim();
  if (!clean) return [];

  const cacheKey=createHash('sha256').update(custom).update('\0').update(clean).digest('hex');
  const hit = cache.get(cacheKey);
  if (hit && Date.now() - hit.t < CACHE_MS) return hit.events ?? [];

  const endpoints: string[] = [];
  // endpoint سفارشی از تنظیمات (مثلاً وب‌سرویس apieco با کلید)
  if (custom) endpoints.push(custom.replace("{code}", encodeURIComponent(clean)));
  endpoints.push(
    `https://tracking.post.ir/api/v1/track/${encodeURIComponent(clean)}`,
    `https://tracking.post.ir/api/Track?code=${encodeURIComponent(clean)}`,
  );

  // همه endpointها به‌صورت موازی — حداکثر انتظار = TIMEOUT_MS (نه به‌ازای هر endpoint)
  const attempts = await Promise.allSettled(
    endpoints.map(async (url) => {
      const res = await fetch(assertOutboundUrl(url), {
        redirect: "error",
        signal: AbortSignal.timeout(TIMEOUT_MS),
        headers: { Accept: "application/json", "User-Agent": "RePaird/1.0 (+tracking)" },
        cache: "no-store",
      });
      if (!res.ok){await res.body?.cancel();throw new Error(`http ${res.status}`);}
      const events = extractEvents(await readPostalResponse(res));
      if (events.length === 0) throw new Error("no events");
      return events;
    })
  );

  const first=attempts.find(attempt=>attempt.status==='fulfilled');
  const events=first?.value??null;
  cache.delete(cacheKey);
  if(cache.size>=MAX_CACHE_ENTRIES){
    const oldest=cache.keys().next();
    if(!oldest.done)cache.delete(oldest.value);
  }
  cache.set(cacheKey,{t:Date.now(),events});
  return events??[];
}
