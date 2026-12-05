"use client";

import {useEffect,useRef,useState,type FormEvent} from 'react';
import {ROLE_LABELS,ROLE_ORDER} from '@/lib/auth-roles';
import {postFinancial} from '@/lib/financial-client';
import {sectionViewGrants,type SectionDecision,type SectionRules} from '@/lib/page-permissions';
import {PANEL_NAV} from '@/lib/panel-nav';

type Scope='role'|'user';
type Policy={rules:SectionRules;version:number};
type LoadedPolicy=Policy&{defaults:string[]|null};
type Users={users:{id:number;name:string;role:string;branch:string|null}[];more:boolean};
const roles=ROLE_ORDER.filter(role=>role!=='owner');
const url='/api/settings/panel-access';

async function load<T>(params:Record<string,string>,signal?:AbortSignal):Promise<T>{
 const response=await fetch(url+'?'+new URLSearchParams(params),{cache:'no-store',signal});
 const data=await response.json();
 if(!response.ok)throw new Error(data.error||'دریافت اطلاعات امکان‌پذیر نبود.');
 return data;
}

export function PanelAccessEditor(){
 const [scope,setScope]=useState<Scope>('role');
 const [role,setRole]=useState<string>(roles[0]);
 const [user,setUser]=useState('');
 const [term,setTerm]=useState('');
 const [results,setResults]=useState<Users>();
 const [searching,setSearching]=useState(false);
 const [error,setError]=useState('');
 const searchRequest=useRef<AbortController|null>(null);

 async function search(event:FormEvent){
  event.preventDefault();
  searchRequest.current?.abort();
  const controller=new AbortController();
  searchRequest.current=controller;
  setSearching(true);
  setError('');
  try{
   const next=await load<Users>({scope:'search',q:term.trim()},controller.signal);
   if(!controller.signal.aborted){
    setResults(next);
    setUser(current=>next.users.some(candidate=>String(candidate.id)===current)?current:'');
   }
  }catch(e){if(!controller.signal.aborted)setError(e instanceof Error?e.message:'جست‌وجو انجام نشد.');}
  finally{if(!controller.signal.aborted)setSearching(false);}
 }

 useEffect(()=>()=>searchRequest.current?.abort(),[]);
 const subject=scope==='role'?role:user;
 return <div className="min-w-0 space-y-4 px-4 py-4 sm:px-5">
  <div className="grid gap-3 sm:grid-cols-2">
   <label className="min-w-0 text-sm">تنظیم برای
    <select className="input mt-1 w-full" value={scope} onChange={e=>setScope(e.target.value as Scope)}>
     <option value="role">نقش سازمانی</option><option value="user">استثنای کارمند</option>
    </select>
   </label>
   {scope==='role'&&<div className="min-w-0 text-sm">
    <label htmlFor="panel-access-role">نقش</label>
    <select id="panel-access-role" className="input mt-1 w-full" value={role} onChange={e=>setRole(e.target.value)}>
     {roles.map(value=><option key={value} value={value}>{ROLE_LABELS[value]}</option>)}
    </select>
   </div>}
  </div>
  {scope==='user'&&<div className="min-w-0 space-y-2">
   <form onSubmit={search} className="grid items-end gap-2 sm:grid-cols-[minmax(0,1fr)_auto]">
    <label className="min-w-0 text-sm">نام یا ایمیل کارمند
     <input className="input mt-1 w-full" value={term} maxLength={100} onChange={e=>setTerm(e.target.value)}/>
    </label>
    <button className="btn-secondary" disabled={searching}>{searching?'در حال جست‌وجو…':'جست‌وجو'}</button>
   </form>
   {error&&<p role="alert" className="text-sm text-red-700 dark:text-red-300">{error}</p>}
   {results?.users.length?<label className="block min-w-0 text-sm">حساب کارمند
    <select className="input mt-1 w-full" value={user} onChange={e=>setUser(e.target.value)}>
     <option value="">انتخاب کنید</option>
     {results.users.map(candidate=><option key={candidate.id} value={candidate.id}>{[candidate.name,ROLE_LABELS[candidate.role as keyof typeof ROLE_LABELS]??candidate.role,candidate.branch].filter(Boolean).join(' · ')}</option>)}
    </select>
   </label>:results&&<p role="status" className="text-sm text-zinc-500">کارمندی پیدا نشد.</p>}
   {results?.more&&<p role="status" className="text-sm text-zinc-500">برای مشاهدهٔ افراد بیشتر، جست‌وجو را دقیق‌تر کنید.</p>}
  </div>}
  <p className="text-sm text-zinc-600 dark:text-zinc-300">استثنای کارمند بر قانون نقش اولویت دارد. در چند نقش، مسدودسازی، سپس نمایش و سپس پنهان‌سازی اعمال می‌شود. حساب مالک مشمول این محدودیت‌ها نیست.</p>
  {subject&&<PolicyRules key={scope+':'+subject} scope={scope} subject={subject}/>}
 </div>;
}

function PolicyRules({scope,subject}:{scope:Scope;subject:string}){
 const [snapshot,setSnapshot]=useState<LoadedPolicy>();
 const [rules,setRules]=useState<SectionRules>({});
 const [reload,setReload]=useState(0);
 const [saving,setSaving]=useState(false);
 const [message,setMessage]=useState<{error:boolean;text:string}>();
 const pending=useRef(false);
 useEffect(()=>{
  const controller=new AbortController();
  load<LoadedPolicy>({scope,subject},controller.signal).then(data=>{
   if(controller.signal.aborted)return;
   setSnapshot(data);
   setRules(data.rules);
  }).catch(error=>{
   if(!controller.signal.aborted)setMessage({error:true,text:error instanceof Error?error.message:'دریافت دسترسی‌ها ناموفق بود.'});
  });
  return ()=>controller.abort();
 },[scope,subject,reload]);
 const dirty=snapshot&&Object.keys({...snapshot.rules,...rules}).some(path=>snapshot.rules[path]!==rules[path]);

 async function save(event:FormEvent){
  event.preventDefault();
  if(pending.current||!snapshot||!dirty)return;
  pending.current=true;
  setSaving(true);
  setMessage(undefined);
  try{
   const stored=await postFinancial<Policy>(url,{scope,subject,version:snapshot.version,rules});
   setSnapshot({...snapshot,...stored});
   setRules(stored.rules);
   setMessage({error:false,text:'دسترسی‌ها ذخیره شد.'});
  }catch(error){setMessage({error:true,text:error instanceof Error?error.message:'ذخیره انجام نشد.'});}
  finally{pending.current=false;setSaving(false);}
 }

 return <form className="space-y-4" onSubmit={save} aria-busy={saving||(!snapshot&&!message)}>
  <p className="text-sm text-zinc-600 dark:text-zinc-300">پنهان‌سازی فقط پیوند منو را حذف می‌کند. مسدودسازی ورود به بخش را هم می‌بندد. نمایش، مجوز مشاهده را فراهم می‌کند و ممکن است شامل بخش‌هایی با مجوز مشاهدهٔ مشترک شود. مجوزهای عملیاتی در بخش کارکنان مدیریت می‌شوند.</p>
  {snapshot?<fieldset disabled={saving} className="min-w-0 space-y-3">
   {PANEL_NAV.map(group=><fieldset key={group.section} className="min-w-0 rounded-xl border border-zinc-200 p-3 dark:border-zinc-700">
    <legend className="px-2 text-sm font-semibold">{group.section}</legend>
    <div className="grid gap-x-4 gap-y-3 md:grid-cols-2">
     {group.items.map(({href,label})=><label key={href} className="min-w-0 text-sm">
      <span>{label}</span>
      <select aria-label={label} className="input mt-1 w-full" value={rules[href]??''} onChange={e=>{
       const value=e.target.value as SectionDecision|'';
       setRules(current=>{
        const next={...current};
        if(value)next[href]=value;
        else delete next[href];
        return next;
       });
       setMessage(undefined);
      }}>
       <option value="">{snapshot.defaults?(snapshot.defaults.includes(href)?'پیش‌فرض نقش · نمایش':'پیش‌فرض نقش · بدون نمایش'):'طبق نقش‌های کارمند'}</option>
       <option value="allow">نمایش و دسترسی</option>
       <option value="hide">پنهان از منو</option>
       <option value="block">مسدودسازی بخش</option>
      </select>
      {!sectionViewGrants(href).length&&<span className="mt-1 block text-xs text-zinc-500">نمایش نیازمند مجوز این بخش در تنظیمات کارکنان است.</span>}
     </label>)}
    </div>
   </fieldset>)}
  </fieldset>:!message&&<p role="status" className="text-sm text-zinc-500">در حال دریافت دسترسی‌ها…</p>}
  {message&&<p role={message.error?'alert':'status'} className={message.error?'text-sm text-red-700 dark:text-red-300':'text-sm text-emerald-700 dark:text-emerald-300'}>{message.text}</p>}
  <div className="flex flex-wrap gap-2">
   {snapshot&&<button className="btn-primary" disabled={saving||!dirty}>{saving?'در حال ذخیره…':'ذخیرهٔ دسترسی‌ها'}</button>}
   {(dirty||message?.error)&&<button type="button" className="btn-secondary" disabled={saving} onClick={()=>{
    setSnapshot(undefined);setMessage(undefined);setReload(value=>value+1);
   }}>{dirty?'کنار گذاشتن تغییرات و بارگذاری دوباره':'بارگذاری دوباره'}</button>}
  </div>
 </form>;
}
