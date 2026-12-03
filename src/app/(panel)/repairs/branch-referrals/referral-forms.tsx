"use client";

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, useTransition, type FormEvent } from 'react';
import { Icon } from '@/components/icon';
import { branchReferralActions, branchReferralLabels, type BranchReferral } from '@/lib/branch-referral';
import { FinancialRequestError, postFinancial } from '@/lib/financial-client';
import { fmtDateTime } from '@/lib/format';

const endpoint = '/api/repairs/branch-referrals';

export function BranchReferralForms({referrals,branches,prefill}: {
  referrals: BranchReferral[];
  branches: {id:number;name:string}[];
  prefill: string;
}) {
  const router = useRouter();
  const [saving,setSaving] = useState(false);
  const [refreshing,startRefresh] = useTransition();
  const [feedback,setFeedback] = useState<{id:number;message:string;error:boolean;stale?:boolean}>();

  async function submit(event: FormEvent<HTMLFormElement>, referral?: BranchReferral) {
    event.preventDefault();
    const form = event.currentTarget, values = new FormData(form);
    const note = String(values.get('note')??'').trim(), id = referral?.id??0;
    if (note.length<5) {
      setFeedback({id,message:'شرح باید دست‌کم پنج نویسه داشته باشد.',error:true});
      return;
    }
    setSaving(true);
    setFeedback(undefined);
    try {
      const body = referral
        ? {id,version:referral.version,action:values.get('action'),note}
        : {ticket_number:values.get('ticket_number'),destination_branch_id:Number(values.get('destination_branch_id')),note};
      const saved = await postFinancial<{id:number}>(endpoint,body,referral?'PATCH':'POST');
      form.reset();
      startRefresh(()=>{
        if (referral) router.refresh();
        else router.push(`/repairs/branch-referrals?referral=${saved.id}`);
      });
      setFeedback({id,message:'ارجاع با موفقیت ثبت شد.',error:false});
    } catch (error) {
      setFeedback({id,message:error instanceof Error?error.message:'ثبت ارجاع انجام نشد.',error:true,
        stale:!!referral&&error instanceof FinancialRequestError&&error.status===409});
    } finally { setSaving(false); }
  }

  function status(id: number) {
    if (feedback?.id!==id) return null;
    return <p role={feedback.error?'alert':'status'} className={feedback.error?'text-sm text-red-600 dark:text-red-400':'text-sm text-emerald-700 dark:text-emerald-300'}>
      {feedback.message} {feedback.stale && <button type="button" className="btn-secondary btn-sm" onClick={()=>startRefresh(()=>router.refresh())}>به‌روزرسانی</button>}
    </p>;
  }

  return <>
    <details className="card card-pad space-y-3" open={prefill?true:undefined}>
      <summary className="cursor-pointer font-semibold">ارجاع جدید</summary>
      {branches.length===0 ? <p className="text-sm text-zinc-500">شعبهٔ فعال دیگری برای دریافت ارجاع وجود ندارد.</p> :
        <form className="space-y-3" onSubmit={event=>void submit(event)}>
          <fieldset className="grid gap-3 sm:grid-cols-2" disabled={saving||refreshing}>
            <div>
              <label className="label" htmlFor="branch-referral-ticket">شمارهٔ پذیرش</label>
              <input id="branch-referral-ticket" className="input" name="ticket_number" dir="ltr" defaultValue={prefill} required maxLength={100} />
            </div>
            <div>
              <label className="label" htmlFor="branch-referral-destination">شعبهٔ مقصد</label>
              <select id="branch-referral-destination" className="input" name="destination_branch_id" required defaultValue="">
                <option value="" disabled>انتخاب شعبه</option>
                {branches.map(branch=><option key={branch.id} value={branch.id}>{branch.name}</option>)}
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
    </details>
    {!referrals.length && <p className="card card-pad text-sm text-zinc-500">ارجاعی در این نما وجود ندارد.</p>}
    {referrals.map(referral=>(
      <article className="card card-pad space-y-3" key={referral.id}>
        <header className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <h2 className="font-semibold">پذیرش <bdi>{referral.ticketNumber}</bdi></h2>
            {referral.device&&<p className="break-words text-sm" dir="auto">{referral.device}</p>}
            <p className="break-words text-sm text-zinc-500">{referral.source} ← {referral.destination}</p>
          </div>
          <span className={referral.state==='rejected'?'badge-red':'badge-gray'}>
            {referral.state==='rejected'&&<Icon name="ban" size={14} />}
            {branchReferralLabels[referral.state]}
          </span>
        </header>
        {referral.ticketId!=null && <Link href={`/repairs/${referral.ticketId}`} className="btn-secondary btn-sm">باز کردن پذیرش</Link>}
        <details className="space-y-2" open={referrals.length===1?true:undefined}>
          <summary className="cursor-pointer text-sm font-medium">سابقه و توضیحات</summary>
          <ol className="space-y-2 border-s ps-3">
            {referral.events.map(event=>(
              <li key={event.version} className="min-w-0 text-sm">
                <p className="break-words font-medium">{branchReferralLabels[event.state]} · {event.actor}</p>
                <time dateTime={event.at} className="text-xs text-zinc-500">{fmtDateTime(event.at)}</time>
                <p className="whitespace-pre-wrap break-words">{event.note}</p>
              </li>
            ))}
          </ol>
        </details>
        {referral.actions.length>0 && <form key={referral.version} onSubmit={event=>void submit(event,referral)}>
          <fieldset className="flex flex-wrap items-end gap-3" disabled={saving||refreshing}>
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
    ))}
  </>;
}
