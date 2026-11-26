'use client';

import {Bell, CheckCheck, Trash2} from 'lucide-react';
import {parseDate, timeAgo, toFaDigits} from '@/lib/format';
import {notificationPathArea, type NotificationItem} from '@/lib/notification-inbox';
import {NotificationPreferences} from './notification-announcements';

export function NotificationBadge({count}: {count:number}) {
  return count > 0 ? (
    <span className="inline-flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-red-600 px-1 text-[10px] font-bold leading-none text-white">
      {toFaDigits(Math.min(99,count))}{count>99?'+':''}
      <span className="sr-only"> اعلان نخوانده</span>
    </span>
  ) : null;
}

export type InboxFilter = 'all'|'unread'|'read';

const dayFormat = new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Tehran',year:'numeric',month:'2-digit',day:'2-digit'});
function day(date: Date) {
  const parts=Object.fromEntries(dayFormat.formatToParts(date).map(part=>[part.type,part.value]));
  return Date.UTC(Number(parts.year),Number(parts.month)-1,Number(parts.day));
}

// Adapted from Vibe Farsi's notification inbox: Persian day groups and unread markers.
export function NotificationInbox({userId,items,unread,read,filter,onFilter,labels,page,more,onPage,busy,loading,error,onRetry,onRead,onReadAll,onClear}:{
  userId:number;items:NotificationItem[];unread:number;read:number;filter:InboxFilter;onFilter:(filter:InboxFilter)=>void;
  labels:Readonly<Record<string,string>>;page:number;more:boolean;onPage:(page:number)=>void;
  busy:boolean;loading:boolean;error:string|null;onRetry:()=>void;onRead:(item:NotificationItem)=>void;onReadAll:()=>void;onClear:()=>void;
}) {
  const today=day(new Date());
  const groups:{label:string;rows:NotificationItem[]}[]=[
    {label:'امروز',rows:[]},{label:'دیروز',rows:[]},{label:'قدیمی‌تر',rows:[]},
  ];
  for(const item of items){
    const date=parseDate(item.created_at);
    const difference=date?(today-day(date))/86400000:2;
    groups[difference<=0?0:difference===1?1:2].rows.push(item);
  }
  return (
    <section id="panel-notification-inbox" aria-label="صندوق اعلان‌ها" aria-busy={loading||busy}
      className="menu-panel max-sm:inset-x-0 max-sm:top-full max-sm:mt-1 sm:end-0 sm:top-11 sm:w-96 p-0 text-start">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-200 px-3 py-2.5 dark:border-zinc-700">
        <h2 className="text-sm font-semibold">اعلان‌ها</h2>
        <div className="flex flex-wrap gap-1">
          <button type="button" className="btn-ghost btn-sm gap-1" disabled={busy||loading||!unread} onClick={onReadAll}><CheckCheck size={15} aria-hidden/>خواندن همه</button>
          <button type="button" className="btn-ghost btn-sm gap-1" disabled={busy||loading||!read} onClick={onClear}><Trash2 size={14} aria-hidden/>پاک کردن خوانده‌ها</button>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-1 px-3 py-2" aria-label="فیلتر اعلان‌ها">
        {([['all','همه'],['unread','نخوانده'],['read','خوانده']] as const).map(([value,label])=>(
          <button key={value} type="button" aria-pressed={filter===value} className={filter===value?'btn-secondary btn-sm':'btn-ghost btn-sm'} onClick={()=>onFilter(value)}>{label}</button>
        ))}
      </div>
      <div className="max-h-[min(22rem,42dvh)] overflow-y-auto overscroll-contain">
        {error&&<div role="alert" className="p-3 text-sm">{error} <button type="button" className="btn-secondary btn-sm" onClick={onRetry}>تلاش دوباره</button></div>}
        {loading&&items.length===0&&<p role="status" className="p-4 text-sm text-zinc-500">در حال دریافت اعلان‌ها…</p>}
        {!loading&&!error&&items.length===0&&<p className="p-5 text-center text-sm text-zinc-500">اعلانی در این بخش نیست.</p>}
        {groups.filter(group=>group.rows.length).map(group=>(
          <div key={group.label}>
            <h3 className="px-3 pb-1 pt-2 text-xs text-zinc-500">{group.label}</h3>
            {group.rows.map(item=>(
              <button key={item.id} type="button" disabled={busy} onClick={()=>onRead(item)}
                className={`flex w-full gap-2.5 border-b border-zinc-100 px-3 py-2.5 text-start hover:bg-zinc-100 dark:border-zinc-800 dark:hover:bg-zinc-800 ${item.read?'':'bg-brand-50/70 dark:bg-brand-950/30'}`}>
                <span className="relative mt-0.5 grid size-8 shrink-0 place-items-center rounded-full bg-zinc-100 dark:bg-zinc-800">
                  <Bell size={15} aria-hidden/>{!item.read&&<span className="absolute -end-0.5 -top-0.5 size-2.5 rounded-full bg-brand-600" aria-hidden/>}
                </span>
                <span className="min-w-0 flex-1 break-words">
                  <span className="block text-sm font-medium">{item.title||'اعلان'}</span>
                  {item.body&&<span className="mt-0.5 block text-xs text-zinc-600 dark:text-zinc-300">{item.body}</span>}
                  <span className="mt-1 block text-xs text-zinc-500">{[labels[notificationPathArea(item.link)],timeAgo(item.created_at),item.read?'خوانده':'نخوانده'].filter(Boolean).join(' · ')}</span>
                </span>
              </button>
            ))}
          </div>
        ))}
      </div>
      {(page>1||more)&&<div className="flex justify-between gap-2 px-3 py-1.5">
        <button type="button" className="btn-ghost btn-sm" disabled={page===1||loading} onClick={()=>onPage(page-1)}>صفحهٔ قبل</button>
        <button type="button" className="btn-ghost btn-sm" disabled={!more||loading} onClick={()=>onPage(page+1)}>صفحهٔ بعد</button>
      </div>}
      <NotificationPreferences userId={userId}/>
    </section>
  );
}
