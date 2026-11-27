'use client';

import {useEffect,useState,type FormEvent} from 'react';

export function AccountTotp(){
 const [password,setPassword]=useState(''),[secret,setSecret]=useState(''),[code,setCode]=useState('');
 const [recovery,setRecovery]=useState<string[]>([]),[message,setMessage]=useState(''),[busy,setBusy]=useState(false);
 const [enabled,setEnabled]=useState<boolean|null>(null),[currentCode,setCurrentCode]=useState('');
 const [check,setCheck]=useState(0);
 useEffect(()=>{
  const controller=new AbortController();
  void fetch('/api/auth/totp',{signal:controller.signal,cache:'no-store'}).then(async response=>{
   if(!response.ok)throw Error('وضعیت تأیید دومرحله‌ای دریافت نشد.');
   const result=await response.json();
   if(!controller.signal.aborted){setEnabled(result.enabled);setMessage('');}
  }).catch(error=>{if(!controller.signal.aborted)setMessage(error.message);});
  return ()=>controller.abort();
 },[check]);
 async function submit(event:FormEvent){
  event.preventDefault();
  if(busy)return;
  setBusy(true);setMessage('');
  try{
   const response=await fetch('/api/auth/totp',{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({action:secret?'confirm':enabled?'rotate':'begin',password,code,current_code:currentCode})});
   const result=await response.json();
   if(!response.ok)throw Error(result.error??'راه‌اندازی انجام نشد.');
   if(result.secret){setSecret(result.secret);setCurrentCode('');}
   if(result.codes){setEnabled(true);setRecovery(result.codes);setPassword('');setSecret('');setCode('');}
  }catch(error){setMessage(error instanceof Error?error.message:'راه‌اندازی انجام نشد.');}
  finally{setBusy(false);}
 }
 if(recovery.length)return <div className="space-y-2 p-4">
  <p>تأیید دومرحله‌ای فعال شد. کدهای یک‌بارمصرف را در جای امن نگه دارید. این کدها فقط یک بار نمایش داده می‌شوند.</p>
  <ul dir="ltr" className="grid grid-cols-1 gap-1 font-mono sm:grid-cols-2">{recovery.map(value=><li key={value}>{value}</li>)}</ul>
 </div>;
 if(enabled===null)return <div className="p-4">
  {message?<><p role="alert">{message}</p><button type="button" className="btn-secondary" onClick={()=>{setMessage('');setCheck(check+1);}}>تلاش دوباره</button></>:<p role="status">در حال دریافت وضعیت…</p>}
 </div>;
 return <form className="space-y-3 p-4" onSubmit={submit}>
  <label className="block">گذرواژهٔ فعلی<input className="input" type="password" autoComplete="current-password" required value={password} onChange={event=>setPassword(event.target.value)}/></label>
  {enabled&&!secret&&<label className="block">کد فعلی یا کد بازیابی<input className="input" dir="ltr" autoComplete="one-time-code" required maxLength={20} value={currentCode} onChange={event=>setCurrentCode(event.target.value)}/></label>}
  {secret&&<>
   <p>این کلید را در برنامهٔ تأیید هویت با نوع «زمانی» وارد کنید.</p>
   <code dir="ltr" className="block select-all break-all">{secret}</code>
   <label className="block">کد شش‌رقمی<input className="input" dir="ltr" autoComplete="one-time-code" inputMode="numeric" required maxLength={6} value={code} onChange={event=>setCode(event.target.value)}/></label>
  </>}
  {message&&<p role="alert">{message}</p>}
  <button className="btn-primary btn-sm" disabled={busy}>{secret?'تأیید و فعال‌سازی':enabled?'جایگزینی برنامهٔ تأیید':'شروع راه‌اندازی'}</button>
 </form>;
}
