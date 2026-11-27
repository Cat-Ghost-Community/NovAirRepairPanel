"use client";

import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid } from "recharts";
import { fmtDate, fmtMoney, type CurrencyUnit } from "@/lib/format";

const compact=new Intl.NumberFormat("fa-IR",{notation:"compact",maximumFractionDigits:1});
const dayMs=86400000;

export function FinanceCharts({flow,from,to,unit}:{flow:{d:string;inflow:string;outflow:string}[];from:string;to:string;unit:CurrencyUnit}) {
  if(!flow.length)return <p className="mt-5 text-sm text-zinc-600 dark:text-zinc-300">در این بازه گردش ثبت نشده است.</p>;
  const byDate=new Map(flow.map(row=>[row.d,row]));
  const data=[];
  for(let time=Date.parse(from);time<=Date.parse(to);time+=dayMs){
    const d=new Date(time).toISOString().slice(0,10);
    const row=byDate.get(d);
    data.push({d,inflow:Number(row?.inflow??0),outflow:Number(row?.outflow??0)});
  }
  return (
    <>
      <div className="mt-3 flex flex-wrap gap-4 text-xs">
        <span className="flex items-center gap-1.5"><span className="size-2 rounded-full bg-emerald-600"/>ورود وجه</span>
        <span className="flex items-center gap-1.5"><span className="size-2 rounded-full bg-orange-500"/>خروج وجه</span>
      </div>
      <div className="mt-3 min-w-0" dir="ltr">
        <ResponsiveContainer width="100%" height={230} minWidth={0}>
          <BarChart data={data} margin={{top:6,right:4,bottom:0,left:2}}>
            <CartesianGrid strokeDasharray="3 3" stroke="#8884" vertical={false}/>
            <XAxis dataKey="d" tickFormatter={d=>fmtDate(d).slice(5)} tick={{fontSize:11,fill:"currentColor"}} minTickGap={20}/>
            <YAxis width={55} tick={{fontSize:11,fill:"currentColor"}} tickFormatter={value=>compact.format(unit==="toman"?value/10:value)}/>
            <Tooltip content={({active,label})=>{
              if(!active||typeof label!=="string")return null;
              const row=byDate.get(label);
              return <div dir="rtl" className="rounded-xl border border-zinc-300 bg-white px-3 py-2 text-sm shadow-lg dark:border-zinc-700 dark:bg-zinc-900">
                <div className="font-bold">{fmtDate(label)}</div><div>ورود وجه {fmtMoney(row?.inflow??"0",unit)}</div><div>خروج وجه {fmtMoney(row?.outflow??"0",unit)}</div>
              </div>;
            }}/>
            <Bar dataKey="inflow" name="ورود وجه" fill="#059669" radius={[3,3,0,0]} maxBarSize={15} isAnimationActive={false}/>
            <Bar dataKey="outflow" name="خروج وجه" fill="#f97316" radius={[3,3,0,0]} maxBarSize={15} isAnimationActive={false}/>
          </BarChart>
        </ResponsiveContainer>
      </div>
      <details className="mt-2 border-t border-zinc-200 dark:border-zinc-800">
        <summary className="cursor-pointer py-3 text-sm font-semibold">جدول گردش ثبت‌شده</summary>
        <table className="w-full table-fixed text-start text-xs sm:text-sm">
          <thead><tr className="text-start"><th scope="col">تاریخ</th><th scope="col">ورود وجه</th><th scope="col">خروج وجه</th></tr></thead>
          <tbody className="divide-y divide-zinc-200 dark:divide-zinc-800">
            {flow.map(row=><tr key={row.d}><th className="py-2 font-medium" scope="row">{fmtDate(row.d)}</th><td className="wrap-anywhere px-1 py-2">{fmtMoney(row.inflow,unit)}</td><td className="wrap-anywhere px-1 py-2">{fmtMoney(row.outflow,unit)}</td></tr>)}
          </tbody>
        </table>
      </details>
    </>
  );
}
