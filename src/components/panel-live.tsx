"use client";

import {useEffect,useEffectEvent} from 'react';
import {usePathname,useRouter} from 'next/navigation';

type Topic='repairs'|'referrals'|'notifications'|'operations'|'chat';
const topics:Topic[]=['repairs','referrals','notifications','operations','chat'];
const prefix='repaid:live:';
const operationalLists=new Set(['/dashboard','/finance','/parts','/purchase-orders','/complaints','/warranty','/staff-reports']);

export function usePanelLive(topic:Topic, refresh:()=>void) {
  const receive=useEffectEvent(refresh);
  useEffect(()=>{
    const handler=()=>receive();
    window.addEventListener(prefix+topic,handler);
    return ()=>window.removeEventListener(prefix+topic,handler);
  },[topic]);
}

export function PanelLive({scope}:{scope:string}) {
  const path=usePathname(),router=useRouter();
  const apply=useEffectEvent((pending:Set<Topic>)=>{
    for (const topic of pending) window.dispatchEvent(new Event(prefix+topic));
    if (pending.has('notifications')||pending.has('chat')) window.dispatchEvent(new Event('repaid:notifications'));
    const repairSnapshot=/^\/repairs(?:$|\/\d+$|\/completed$|\/board$)/.test(path);
    if (pending.has('repairs')&&repairSnapshot ||
        pending.has('referrals')&&(path==='/repairs/branch-referrals'||repairSnapshot) ||
        pending.has('operations')&&operationalLists.has(path)) router.refresh();
  });
  useEffect(()=>{
    const source=typeof EventSource==='undefined'?null:new EventSource('/api/live');
    let pending=new Set<Topic>();
    let scheduled:ReturnType<typeof setTimeout>|undefined;
    let fallback:ReturnType<typeof setInterval>|undefined;
    const schedule=()=>{
      if(scheduled||document.hidden||!pending.size)return;
      scheduled=setTimeout(()=>{
        scheduled=undefined;
        if(document.hidden)return;
        const ready=pending;
        pending=new Set();
        apply(ready);
      },350);
    };
    const reconcile=()=>{
      for (const topic of topics)pending.add(topic);
      schedule();
    };
    source?.addEventListener('update',event=>{
      const topic=event.data as Topic;
      if(topics.includes(topic)){pending.add(topic);schedule();}
    });
    source?.addEventListener('ready',()=>{
      clearInterval(fallback);
      fallback=undefined;
      reconcile();
    });
    if(source)source.onerror=()=>{fallback??=setInterval(reconcile,15_000);};
    else fallback=setInterval(reconcile,15_000);
    document.addEventListener('visibilitychange',schedule);
    return ()=>{
      source?.close();
      clearTimeout(scheduled);
      clearInterval(fallback);
      document.removeEventListener('visibilitychange',schedule);
    };
  },[scope]);
  return null;
}
