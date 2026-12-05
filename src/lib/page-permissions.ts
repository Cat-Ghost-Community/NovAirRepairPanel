import {BRANCH_REFERRAL_PERMISSION,hasPerm} from './perms-shared';
import {PANEL_NAV} from './panel-nav';

/** Route authorization is enforced by the server layout, separately from navigation visibility. */
export const ROUTE_PERMISSIONS: Readonly<Record<string, string>> = {
  workspace:'dashboard.view',dashboard:'dashboard.view',
  repairs: "repairs.view", customers: "customers.view", devices: "devices.view",
  parts: "inventory.view", "inventory-tools": "inventory.view", serials: "inventory.view",
  suppliers: "suppliers.view", "purchase-orders": "purchasing.view", purchasing: "purchasing.view",
  pos: "sales.view", sales: "sales.view", invoices: "invoices.view", returns:'invoices.view',payments: "payments.view",
  estimates: "estimates.view", expenses: "expenses.view", finance: "finance.view",
  installments: "finance.view", checks: "finance.view", bank: "finance.view", payroll: "finance.view",
  reports: "reports.view", "report-builder": "reports.view", team: "team.view",
  settings: "settings.view", audit: "audit.view", tariffs: "repairs.view",
  calendar: "finance.view", warranty: "warranty.view",
  complaints: "complaints.view", communication: "communication.view", outbox: "communication.view",
  chat: "chat.view", labels: "inventory.view", "daily-report": "dashboard.view", "staff-reports": "daily_reports.review",
};

const PAGE_PERMISSIONS: Readonly<Record<string, string>> = {
  '/repairs/new': 'repairs.create', '/repairs/quick': 'repairs.create', '/repairs/bulk': 'repairs.create',
  '/repairs/assignment': 'repairs.assign',
  '/repairs/queue': 'workbench.view',
  '/repairs/branch-referrals': BRANCH_REFERRAL_PERMISSION,
};

const ADDITIONAL_PAGE_PERMISSIONS: Readonly<Record<string, string>> = {
  '/payroll': 'team.view',
  '/reports/iran': 'finance.view',
  '/outbox': 'communication.send',
  '/repairs/branch-referrals': 'repairs.view',
  '/repairs/queue': 'repairs.view',
  '/inventory-tools': 'inventory.edit',
};

export const PAGE_ACCESS_OVERRIDES = [...new Set([...Object.keys(PAGE_PERMISSIONS), ...Object.keys(ADDITIONAL_PAGE_PERMISSIONS)])];

export function pagePermission(pathname: string): string {
  if (pathname === "/") return "dashboard.view";
  return PAGE_PERMISSIONS[pathname] ?? ROUTE_PERMISSIONS[pathname.split("/")[1]] ?? "settings.view";
}

export const panelSections=PANEL_NAV.flatMap(group=>group.items).map(item=>item.href);
const orderedSections=[...panelSections].sort((a,b)=>b.length-a.length);
export const sectionDecisions=['allow','hide','block'] as const;
export type SectionDecision=typeof sectionDecisions[number];
export type SectionRules=Partial<Record<string,SectionDecision>>;

export function panelSection(path:string) {
  const clean=path.split(/[?#]/,1)[0];
  return orderedSections.find(section=>clean===section||clean.startsWith(section+'/'));
}

export function sectionMarker(section:string,decision:SectionDecision) {
  return `panel-section:${decision}:${section}`;
}

export function sectionBlocked(permissions:string[],path:string) {
  const section=panelSection(path);
  return section!=null&&permissions.includes(sectionMarker(section,'block'));
}

export function hasPageAccess(permissions:string[], pathname:string) {
  pathname=pathname.split(/[?#]/,1)[0];
  if(pathname==='/')return true;
  if(sectionBlocked(permissions,pathname))return false;
  const additional=ADDITIONAL_PAGE_PERMISSIONS[pathname];
  return hasPerm(permissions,pagePermission(pathname)) && (!additional || hasPerm(permissions,additional));
}

export function hasSidebarAccess(permissions:string[],path:string) {
  return hasPageAccess(permissions,path)&&!permissions.includes(sectionMarker(path,'hide'));
}

const API_SECTION_ALIASES:Readonly<Record<string,string>>={
  '/accounting':'/finance/accounting',
  '/daily-reports':'/daily-report',
  '/purchasing':'/purchase-orders',
  '/customer-credit':'/customers',
  '/inventory/tools':'/inventory-tools',
  '/inventory/excel':'/inventory-tools',
  '/repair-tariffs':'/tariffs',
  '/repairs/assign':'/repairs/assignment',
  '/repairs/available':'/repairs/queue',
  '/repairs/claim':'/repairs/queue',
};

export function panelApiSection(path:string) {
  if(!path.startsWith('/api/'))return undefined;
  const route=path.slice(4);
  const alias=Object.keys(API_SECTION_ALIASES).find(base=>route===base||route.startsWith(base+'/'));
  return alias?API_SECTION_ALIASES[alias]:panelSection(route);
}

export function sectionViewGrants(section:string) {
  const needed=[pagePermission(section),ADDITIONAL_PAGE_PERMISSIONS[section],
    PANEL_NAV.flatMap(group=>group.items).find(item=>item.href===section)?.perm].filter((perm):perm is string=>!!perm);
  return needed.every(perm=>perm.endsWith('.view'))?[...new Set(needed)]:[];
}

export function preferredPanelRoute(permissions:string[],preferred:string) {
  return [preferred,'/dashboard','/workspace',...panelSections].find(path=>hasSidebarAccess(permissions,path));
}
