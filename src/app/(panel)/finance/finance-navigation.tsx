import Link from "next/link";
import {Icon,type IconName} from "@/components/icon";
import {pagePermission} from "@/lib/page-permissions";
import {hasPerm} from "@/lib/perms-shared";

type Destination={href:string;label:string;icon:IconName;permission?:string;central?:boolean};

const groups:{title:string;destinations:Destination[]}[]=[
  {title:"دریافت و پرداخت",destinations:[
    {href:"/payments",label:"دریافت‌ها و پرداخت‌ها",icon:"banknote"},
    {href:"/expenses",label:"هزینه‌ها",icon:"banknote-down"},
    {href:"/bank",label:"حساب‌های بانکی",icon:"landmark",central:true},
    {href:"/checks",label:"چک‌ها",icon:"bank"},
    {href:"/installments",label:"اقساط",icon:"calendar"},
    {href:"/payments/credit",label:"اعتبار مشتریان",icon:"wallet",permission:"finance.view"},
  ]},
  {title:"اسناد و عملیات",destinations:[
    {href:"/invoices",label:"فاکتورها",icon:"receipt"},
    {href:"/returns",label:"مرجوعی و اعتبارنامه",icon:"receipt"},
    {href:"/purchase-orders",label:"سفارش‌های خرید",icon:"truck"},
    {href:"/sales",label:"فروش صندوق",icon:"cart"},
    {href:"/parts",label:"قطعات و موجودی",icon:"package"},
    {href:"/payroll",label:"حقوق و دستمزد",icon:"hand-coins",permission:"team.view"},
  ]},
  {title:"حسابداری و گزارش‌ها",destinations:[
    {href:"/finance/accounting?section=trial",label:"تراز آزمایشی",icon:"bar-chart"},
    {href:"/finance/accounting?section=reconciliation",label:"تطبیق حساب‌ها",icon:"list"},
    {href:"/finance/accounting?section=periods",label:"دوره‌های مالی",icon:"calendar"},
    {href:"/reports/iran",label:"گزارش‌های مالی",icon:"trending-up"},
    {href:"/reports/vat",label:"ارزش افزوده",icon:"receipt"},
  ]},
];

export function FinanceNavigation({permissions,central}:{permissions:string[];central:boolean}){
  return <nav aria-label="دسترسی به عملیات مالی" className="grid gap-3 md:grid-cols-3">
    {groups.map(group=>{
      const visible=group.destinations.filter(item=>hasPerm(permissions,item.permission??pagePermission(item.href))&&(!item.central||central));
      if(!visible.length)return null;
      return <section key={group.title} className="card min-w-0 p-4 sm:p-5">
        <h2 className="mb-2 font-bold">{group.title}</h2>
        <ul className="grid grid-cols-1 gap-0.5 min-[420px]:grid-cols-2 md:grid-cols-1 lg:grid-cols-2">
          {visible.map(item=><li key={item.href}><Link prefetch={false} href={item.href} className="group flex min-h-11 items-center gap-2 rounded-lg px-2 text-sm transition-colors hover:bg-zinc-100 focus-visible:outline dark:hover:bg-white/10">
            <Icon name={item.icon} size={17} className="shrink-0 text-emerald-700 dark:text-emerald-400"/><span>{item.label}</span>
          </Link></li>)}
        </ul>
      </section>;
    })}
  </nav>;
}
