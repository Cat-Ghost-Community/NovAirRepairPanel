"use client";

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useRef, useState, useTransition, type FormEvent } from 'react';
import { Icon } from '@/components/icon';
import { branchReferralActions, branchReferralLabels, branchReferralNextStep, type BranchReferral } from '@/lib/branch-referral';
import { FinancialRequestError, postFinancial } from '@/lib/financial-client';
import { fmtDateTime } from '@/lib/format';
import { statusFa } from '@/lib/status-fa';

const endpoint = '/api/repairs/branch-referrals';

export function BranchReferralForms({referrals,branches,sourceBranch,initialSource,prefill,focus,listHref}: {
  referrals: BranchReferral[];
  branches: {id:number;name:string}[];
  sourceBranch: {id:number;name:string}|null;
  initialSource?:number;
  prefill: string;
  focus:boolean;
  listHref:string;
}) {
  const router = useRouter();
  const [saving,setSaving] = useState(false);
  const [refreshing,startRefresh] = useTransition();
  const [feedback,setFeedback] = useState<{id:number;message:string;error:boolean;stale?:boolean}>();
  const [source,setSource] = useState(initialSource??0);
  const [draftVersions,setDraftVersions] = useState<Record<number,number>>({});
  const inFlight=useRef(false);
  const eligibleDestinations=branches.filter(branch=>branch.id!==source);

  async function submit(event: FormEvent<HTMLFormElement>, referral?: BranchReferral) {
    event.preventDefault();
    if(inFlight.current||refreshing)return;
    const form = event.currentTarget, values = new FormData(form);
    const note = String(values.get('note')??'').trim(), id = referral?.id??0;
    if (note.length<5) {
      setFeedback({id,message:'شرح باید دست‌کم پنج نویسه داشته باشد.',error:true});
      return;
    }
    if(referral&&values.get('action')!=='record_work'&&draftVersions[id]!=null&&draftVersions[id]!==referral.version)return;
    inFlight.current=true;
    setSaving(true);
    setFeedback(undefined);
    try {
      const body = referral
        ? {id,version:referral.version,action:values.get('action'),note}
        : {ticket_number:values.get('ticket_number'),destination_branch_id:Number(values.get('destination_branch_id')),
          ...(source?{source_branch_id:source}:{}),note};
      const saved = await postFinancial<{id:number}>(endpoint,body,referral?'PATCH':'POST');
      form.reset();
      if(referral)setDraftVersions(previous=>{const next={...previous};delete next[id];return next;});
      startRefresh(()=>{
        if (referral) router.refresh();
        else {
          const query=new URLSearchParams(listHref.split('?')[1]);
          query.set('referral',String(saved.id));
          router.push(`/repairs/branch-referrals?${query}`);
        }
      });
      setFeedback({id,message:'ارجاع با موفقیت ثبت شد.',error:false});
    } catch (error) {
      setFeedback({id,message:error instanceof Error?error.message:'ثبت ارجاع انجام نشد.',error:true,
        stale:!!referral&&error instanceof FinancialRequestError&&error.status===409});
    } finally { inFlight.current=false;setSaving(false); }
  }

  function status(id: number) {
    if (feedback?.id!==id) return null;
    return <p role={feedback.error?'alert':'status'} className={feedback.error?'text-sm text-red-600 dark:text-red-400':'text-sm text-emerald-700 dark:text-emerald-300'}>
      {feedback.message} {feedback.stale && <button type="button" className="btn-secondary btn-sm" onClick={()=>startRefresh(()=>router.refresh())}>به‌روزرسانی</button>}
    </p>;
  }

  return <>
    {!focus&&<details className="card card-pad space-y-3" open={prefill?true:undefined}>
      <summary className="cursor-pointer font-semibold">ارجاع جدید</summary>
      {branches.length<(sourceBranch?1:2) ? <p className="text-sm text-zinc-500">شعبهٔ فعال دیگری برای دریافت ارجاع وجود ندارد.</p> :
        <form className="space-y-3" onSubmit={event=>void submit(event)}>
          <fieldset className="grid gap-3 sm:grid-cols-2" disabled={saving||refreshing}>
            <div>
              <label className="label" htmlFor="branch-referral-ticket">شمارهٔ پذیرش</label>
              <input id="branch-referral-ticket" className="input" name="ticket_number" dir="ltr" defaultValue={prefill} required maxLength={100} />
            </div>
            <div className="sm:col-start-1">
              <label className="label" htmlFor="branch-referral-source">شعبهٔ مبدأ</label>
              {sourceBranch?<input id="branch-referral-source" className="input" value={sourceBranch.name} readOnly/>:
                <select id="branch-referral-source" className="input" value={source||''} required onChange={event=>setSource(Number(event.target.value))}>
                  <option value="" disabled>انتخاب شعبه</option>
                  {branches.map(branch=><option key={branch.id} value={branch.id}>{branch.name}</option>)}
                </select>}
            </div>
            <div>
              <label className="label" htmlFor="branch-referral-destination">شعبهٔ مقصد</label>
              <select key={source} id="branch-referral-destination" className="input" name="destination_branch_id" disabled={!sourceBranch&&!source} required defaultValue="">
                <option value="" disabled>انتخاب شعبه</option>
                {eligibleDestinations.map(branch=><option key={branch.id} value={branch.id}>{branch.name}</option>)}
              </select>
            </div>
            <div className="sm:col-span-2">
              <label className="label" htmlFor="branch-referral-reason">دلیل ارجاع و کار درخواستی</label>
              <textarea id="branch-referral-reason" className="input min-h-20" name="note" required minLength={5} maxLength={4000} />
            </div>
            <div><button className="btn-primary">ارسال به شعبه</button></div>
          </fieldset>
          {status(0)}
        </form>}
    </details>}
    {!referrals.length && <p className="card card-pad text-sm text-zinc-500">{focus?'ارجاع در شعبهٔ فعال در دسترس نیست.':'ارجاعی با این فیلترها پیدا نشد.'}</p>}
    {referrals.map(referral=>{
      const stale=draftVersions[referral.id]!=null&&draftVersions[referral.id]!==referral.version;
      const detailQuery=new URLSearchParams(listHref.split('?')[1]);
      detailQuery.set('referral',String(referral.id));
      return (
      <article className="card card-pad space-y-3" key={referral.id}>
        <header className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <h2 className="wrap-anywhere font-semibold">پذیرش <bdi>{referral.ticketNumber}</bdi></h2>
            <p className="text-sm text-zinc-500">{statusFa(referral.ticketStatus)}</p>
            {referral.device&&<p className="break-words text-sm" dir="auto">{referral.device}</p>}
          </div>
          <span className={referral.state==='rejected'?'badge-red':'badge-gray'}>
            {referral.state==='rejected'&&<Icon name="ban" size={14} />}
            {branchReferralLabels[referral.state]}
          </span>
        </header>
        <dl className="grid grid-cols-2 gap-3 rounded-lg border border-zinc-200 p-3 text-sm dark:border-zinc-700">
          <div className="min-w-0"><dt className="text-xs text-zinc-500">شعبهٔ مبدأ</dt><dd className="wrap-anywhere">{referral.source}</dd></div>
          <div className="min-w-0"><dt className="text-xs text-zinc-500">شعبهٔ مقصد</dt><dd className="wrap-anywhere">{referral.destination}</dd></div>
        </dl>
        <p className="text-sm text-zinc-600 dark:text-zinc-300">{branchReferralNextStep[referral.state]}</p>
        <div className="flex flex-wrap gap-2">
          {!focus&&<Link href={`/repairs/branch-referrals?${detailQuery}`} className="btn-secondary btn-sm" aria-label={`جزئیات ارجاع ${referral.ticketNumber}`}>جزئیات ارجاع</Link>}
          {referral.ticketId!=null&&<Link href={`/repairs/${referral.ticketId}`} className="btn-secondary btn-sm">باز کردن پذیرش</Link>}
        </div>
        <details className="space-y-2" open={referrals.length===1?true:undefined}>
          <summary className="cursor-pointer text-sm font-medium">سابقه و توضیحات</summary>
          <ol className="space-y-2 border-s ps-3">
            {referral.events.map(event=>(
              <li key={event.version} className="min-w-0 text-sm">
                <p className="break-words font-medium">{branchReferralLabels[event.state]} · {event.actor}{event.status&&<> · {statusFa(event.status)}</>}</p>
                <time dateTime={event.at} className="text-xs text-zinc-500">{fmtDateTime(event.at)}</time>
                <p className="whitespace-pre-wrap wrap-anywhere" dir="auto">{event.note}</p>
              </li>
            ))}
          </ol>
        </details>
        {(referral.canRecordWork||referral.workNotes.length>0)&&<section className="space-y-3 rounded-lg border p-3 dark:border-zinc-700" aria-label="گزارش کار شعبهٔ مقصد">
          <h3 className="text-sm font-bold">گزارش کار شعبهٔ مقصد</h3>
          {referral.workNotes.length>0&&<ol className="space-y-2">
            {referral.workNotes.map(entry=><li key={entry.id} className="border-s ps-3 text-sm">
              <p className="text-xs text-zinc-500">{entry.actor} · <time dateTime={entry.at}>{fmtDateTime(entry.at)}</time></p>
              <p dir="auto" className="whitespace-pre-wrap wrap-anywhere">{entry.note}</p>
            </li>)}
          </ol>}
          {referral.canRecordWork&&<form className="space-y-2" onSubmit={event=>void submit(event,referral)}>
            <input type="hidden" name="action" value="record_work"/>
            <label className="block">
              <span className="label">کار انجام‌شده در شعبهٔ مقصد</span>
              <textarea name="note" dir="auto" className="input min-h-20" required minLength={5} maxLength={4000} disabled={saving||refreshing}/>
            </label>
            <button type="submit" className="btn-secondary btn-sm" disabled={saving||refreshing}>ثبت گزارش کار</button>
          </form>}
        </section>}
        {referral.actions.length>0 && <form onSubmit={event=>void submit(event,referral)}
          onChange={()=>setDraftVersions(previous=>previous[referral.id]!=null?previous:{...previous,[referral.id]:referral.version})}>
          {stale&&<div className="mb-2 flex flex-wrap items-center gap-2" role="status">
            <span className="text-sm text-amber-700 dark:text-amber-300">ارجاع تغییر کرده است. پیش از ثبت، وضعیت و سابقهٔ جدید را بررسی کنید.</span>
            <button type="button" className="btn-secondary btn-sm" onClick={()=>setDraftVersions(previous=>({...previous,[referral.id]:referral.version}))}>وضعیت جدید را بررسی کردم</button>
          </div>}
          <fieldset className="flex flex-wrap items-end gap-3" disabled={saving||refreshing||stale}>
            <div className="w-full sm:w-auto">
              <label className="label" htmlFor={`branch-action-${referral.id}`}>اقدام</label>
              <select id={`branch-action-${referral.id}`} className="input" name="action" defaultValue="" required>
                <option value="" disabled>انتخاب اقدام</option>
                {referral.actions.map(action=><option key={action} value={action}>{branchReferralActions[action].label}</option>)}
              </select>
            </div>
            <div className="min-w-0 basis-full sm:flex-1">
              <label className="label" htmlFor={`branch-note-${referral.id}`}>توضیح اقدام</label>
              <textarea id={`branch-note-${referral.id}`} className="input min-h-12" name="note" minLength={5} maxLength={4000} required />
            </div>
            <button className="btn-primary btn-sm">ثبت اقدام</button>
          </fieldset>
        </form>}
        {status(referral.id)}
      </article>
     );
    })}
  </>;
}
