"use client";

import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid, Legend } from "recharts";
import { fmtDate, fmtMoney } from "@/lib/format";

const short = (d: string) => fmtDate(d);

export function FinanceCharts({ flow }: { flow: Array<{ d: string; inflow: string|number; outflow: string|number }> }) {
  // Chart coordinates are approximate; hover values retain exact integer rials.
  const data=flow.map(row=>({...row,inflow:Number(row.inflow),outflow:Number(row.outflow),exact_inflow:String(row.inflow),exact_outflow:String(row.outflow)}));
  return (
    <ResponsiveContainer width="100%" height={220}>
      <BarChart data={data} margin={{ top: 4, right: 4, bottom: 0, left: -14 }}>
        <CartesianGrid strokeDasharray="3 3" stroke="#8884" vertical={false} />
        <XAxis dataKey="d" tickFormatter={short} tick={{ fontSize: 10 }} interval="preserveStartEnd" />
        <YAxis tick={{ fontSize: 10 }} tickFormatter={(v: number) => fmtMoney(v)} />
        <Tooltip formatter={(v, n,item) => [fmtMoney(BigInt(item.payload?.[n==='inflow'?'exact_inflow':'exact_outflow']??String(v))), n === "inflow" ? "ورود وجه" : "خروج وجه"]} labelFormatter={(l) => short(String(l))} />
        <Legend formatter={(v: any) => (v === "inflow" ? "ورود وجه" : "خروج وجه")} />
        <Bar dataKey="inflow" fill="#10b981" radius={[3, 3, 0, 0]} maxBarSize={14} />
        <Bar dataKey="outflow" fill="#ef4444" radius={[3, 3, 0, 0]} maxBarSize={14} />
      </BarChart>
    </ResponsiveContainer>
  );
}
