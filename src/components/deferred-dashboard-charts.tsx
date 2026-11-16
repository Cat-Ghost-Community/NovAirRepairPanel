'use client';
import dynamic from 'next/dynamic';
import {useEffect,useRef,useState,type ComponentProps} from 'react';
import type {DashboardCharts} from './dashboard-charts';

function ChartPlaceholder(){return <div className="grid gap-4 md:grid-cols-2" role="status" aria-label="در حال آماده‌سازی نمودارها"><div className="h-[254px] rounded-xl border border-zinc-100 dark:border-zinc-800/70"/><div className="h-[254px] rounded-xl border border-zinc-100 dark:border-zinc-800/70"/></div>;}
const Charts=dynamic(()=>import('./dashboard-charts').then(module=>module.DashboardCharts),{ssr:false,loading:ChartPlaceholder});
export function DeferredDashboardCharts(props:ComponentProps<typeof DashboardCharts>){
 const container=useRef<HTMLDivElement>(null),[visible,setVisible]=useState(false);
 const hasData=props.revenue.some(row=>Number(row.v)>0)||props.repairs.some(row=>Number(row.c)>0);
 useEffect(()=>{
  if(!hasData)return;
  const element=container.current;if(!element)return;
  if(!('IntersectionObserver' in window)){
   const frame=requestAnimationFrame(()=>setVisible(true));
   return()=>cancelAnimationFrame(frame);
  }
  const observer=new IntersectionObserver(entries=>{if(entries.some(entry=>entry.isIntersecting)){setVisible(true);observer.disconnect();}},{rootMargin:'200px'});
  observer.observe(element);return()=>observer.disconnect();
 },[hasData]);
 if(!hasData)return <p className="py-10 text-center text-sm text-zinc-400">در ۳۰ روز گذشته فروش یا پذیرشی ثبت نشده است.</p>;
 return <div ref={container} className="min-h-[524px] md:min-h-[254px]">{visible?<Charts {...props}/>:<ChartPlaceholder/>}</div>;
}
