export const WORKSPACE_SECTIONS={repairs:'پرونده‌ها و ارجاع‌های من',tasks:'کارهای شخصی',notifications:'اعلان‌های من',finance:'پیگیری مالی',inventory:'انبار و خرید',appointments:'نوبت‌های پذیرش'} as const;
export const WORKSPACE_LINKS=[
 {id:'general',href:'/repairs/assignment',label:'داشبورد عمومی تعمیرات',perm:'repairs.assign'},
 {id:'intake',href:'/repairs/new',label:'پذیرش دستگاه',perm:'repairs.create'},
 {id:'queue',href:'/repairs/queue',label:'کارهای فنی من',perm:'repairs.edit'},
 {id:'repairs',href:'/repairs',label:'پرونده‌های تعمیر',perm:'repairs.view'},
 {id:'chat',href:'/chat',label:'گفتگوی همکاران',perm:'chat.view'},
 {id:'invoices',href:'/invoices',label:'فاکتورها',perm:'invoices.view'},
 {id:'payments',href:'/payments',label:'دریافت و پرداخت',perm:'payments.view'},
 {id:'parts',href:'/parts',label:'موجودی قطعات',perm:'inventory.view'},
 {id:'purchasing',href:'/purchase-orders',label:'سفارش خرید',perm:'purchasing.view'},
 {id:'appointments',href:'/appointments',label:'نوبت‌ها',perm:'appointments.view'},
 {id:'reports',href:'/dashboard',label:'نمای مدیریتی',perm:'dashboard.view'},
 {id:'team',href:'/team',label:'کارکنان',perm:'team.view'},
] as const;
export type WorkspacePreferences={sections:string[];pins:string[];density:'comfortable'|'compact';sort:'priority'|'oldest'|'recent'};
export const DEFAULT_WORKSPACE:WorkspacePreferences={sections:Object.keys(WORKSPACE_SECTIONS),pins:['general','intake','queue','chat','invoices','parts'],density:'comfortable',sort:'priority'};
export function workspacePreferences(value:unknown):WorkspacePreferences{
 if(!value||typeof value!=='object'||Array.isArray(value))throw Error('تنظیمات کارتابل معتبر نیست.');
 const input=value as Record<string,unknown>;
 const list=(key:string,allowed:string[],fallback:string[])=>{const raw=input[key]??fallback;if(!Array.isArray(raw)||raw.length>allowed.length||raw.some(item=>typeof item!=='string'||!allowed.includes(item))||new Set(raw).size!==raw.length)throw Error('بخش یا میانبر کارتابل معتبر نیست.');return raw as string[];};
 const density=input.density??'comfortable',sort=input.sort??'priority';
 if(!['comfortable','compact'].includes(String(density))||!['priority','oldest','recent'].includes(String(sort)))throw Error('چیدمان کارتابل معتبر نیست.');
 return {sections:list('sections',Object.keys(WORKSPACE_SECTIONS),DEFAULT_WORKSPACE.sections),pins:list('pins',WORKSPACE_LINKS.map(link=>link.id),DEFAULT_WORKSPACE.pins),density:density as WorkspacePreferences['density'],sort:sort as WorkspacePreferences['sort']};
}
