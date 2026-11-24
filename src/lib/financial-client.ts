"use client";

const fallbackKeys = new Map<string, string>();

export class FinancialRequestError extends Error{
 constructor(readonly url:string,readonly status:number,readonly data:Record<string,unknown>){super(typeof data.error==='string'?data.error:'عملیات انجام نشد؛ دوباره تلاش کنید.');this.name='FinancialRequestError';}
}

/** Multipart retries bind the file digest and metadata without storing its bytes. */
export async function postAttachment<T>(url:string,form:FormData):Promise<T>{
 const file=form.get('file');if(!(file instanceof File))throw new Error('یک فایل معتبر انتخاب کنید.');
 const hash=async(bytes:BufferSource)=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('');
 const storageKey='repaid-upload:'+await hash(new TextEncoder().encode(JSON.stringify({url,name:file.name,mime:file.type,phase:form.get('phase'),content:await hash(await file.arrayBuffer())})));
 let key=fallbackKeys.get(storageKey);try{key=sessionStorage.getItem(storageKey)??key;}catch{/* Memory retains retries if browser storage is unavailable. */}key??=crypto.randomUUID();fallbackKeys.set(storageKey,key);try{sessionStorage.setItem(storageKey,key);}catch{/* No file data is stored. */}
 let response:Response,data:Record<string,unknown>;
 try{response=await fetch(url,{method:'POST',headers:{'Idempotency-Key':key},body:form});data=await response.json();}catch{throw new Error('نتیجهٔ بارگذاری دریافت نشد؛ با همان فایل دوباره تلاش کنید. شناسهٔ عملیات حفظ شد.');}
 if(!response.ok)throw new Error(typeof data.error==='string'?data.error:'بارگذاری ثبت نشد؛ دوباره تلاش کنید.');
 fallbackKeys.delete(storageKey);try{sessionStorage.removeItem(storageKey);}catch{/* Only an operation identity was stored. */}return data as T;
}

/** Retain an uncertain operation identity across retries/reloads in this tab.
 * Store only a digest and random key, never financial form data. */
export async function postFinancial<T>(url: string, body: unknown,method:'POST'|'PATCH'|'DELETE'|'PUT'='POST',options:{persistIdentity?:boolean}={}): Promise<T> {
  const payload = JSON.stringify(body);
  const identity=method==='POST'?url:method+' '+url;
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${identity}\n${payload}`));
  const storageKey = `repaid-operation:${Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, "0")).join("")}`;
  let key = fallbackKeys.get(storageKey);
  if(options.persistIdentity!==false)try { key = sessionStorage.getItem(storageKey) ?? key; } catch { /* Private browser storage can be unavailable. */ }
  key ??= crypto.randomUUID();
  fallbackKeys.set(storageKey, key);
  // Credential forms keep even their request digests in memory only.
  if(options.persistIdentity!==false)try { sessionStorage.setItem(storageKey, key); } catch { /* In-memory identity still protects retries in this page. */ }
  let response: Response;
  let data;
  try {
    response = await fetch(url, { method, headers: { "Content-Type": "application/json", "Idempotency-Key": key }, body: payload });
    data = await response.json();
  } catch {
    throw new Error("نتیجهٔ عملیات دریافت نشد. با همین اطلاعات دوباره تلاش کنید؛ شناسهٔ ضدتکرار حفظ شده است.");
  }
  if (!response.ok) throw new FinancialRequestError(url,response.status,data&&typeof data==='object'&&!Array.isArray(data)?data:{});
  fallbackKeys.delete(storageKey);
  if(options.persistIdentity!==false)try { sessionStorage.removeItem(storageKey); } catch { /* No form data is persisted. */ }
  return data as T;
}
