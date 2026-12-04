import {BRANCH_REFERRAL_PERMISSION,hasPerm} from './perms-shared';

/** Route authorization is enforced by the server layout, separately from navigation visibility. */
export const ROUTE_PERMISSIONS: Readonly<Record<string, string>> = {
  workspace:'dashboard.view',dashboard:'management.overview',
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
};

export const PAGE_ACCESS_OVERRIDES = [...new Set([...Object.keys(PAGE_PERMISSIONS), ...Object.keys(ADDITIONAL_PAGE_PERMISSIONS)])];

export function pagePermission(pathname: string): string {
  if (pathname === "/") return "dashboard.view";
  return PAGE_PERMISSIONS[pathname] ?? ROUTE_PERMISSIONS[pathname.split("/")[1]] ?? "settings.view";
}

export function hasPageAccess(permissions:string[], pathname:string) {
  const additional=ADDITIONAL_PAGE_PERMISSIONS[pathname];
  return hasPerm(permissions,pagePermission(pathname)) && (!additional || hasPerm(permissions,additional));
}
