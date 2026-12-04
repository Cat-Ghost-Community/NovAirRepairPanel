import {BRANCH_REFERRAL_PERMISSION} from './perms-shared';

/** Shared role definitions; no database initialization or server framework imports. */
export const ROLE_LABELS: Record<string, string> = {
  owner: "صاحب کسب‌وکار",
  admin: "مدیر سیستم",
  manager: "مدیر",
  repair_manager: "مدیر تعمیرات",
  reception: "پذیرش",
  technician: "تعمیرکار",
  inventory: "مسئول انبار",
  accountant: "حسابدار",
  sales: "فروشنده",
};

// The primary role preserves existing branch and administrative boundaries.
// Operational memberships contribute permissions and assignment eligibility.
export const ROLE_ORDER = ['owner','admin','manager','repair_manager','reception','accountant','technician','inventory','sales'] as const;
export type AccountRole = typeof ROLE_ORDER[number];
export function accountRoles(user:{role:string;roles?:readonly string[]}):readonly string[]{
  return user.roles?.length ? user.roles : [user.role];
}
export function hasAccountRole(user:{role:string;roles?:readonly string[]},...roles:string[]){
  return accountRoles(user).some(role=>roles.includes(role));
}
export function canCancelRepair(user:{role:string;roles?:readonly string[]}) {
  return hasAccountRole(user,'owner','admin','manager','repair_manager');
}
// Accounting can see branch repair records. Its technician work still requires an assignment.
export function hasRestrictedTechnicianRole(user:{role:string;roles?:readonly string[]}){
  return user.role==='technician'||user.role==='accountant'&&hasAccountRole(user,'technician');
}

const ALL = ["*"];
export const ROLE_PERMISSIONS: Record<string, string[]> = {
  owner: [...ALL, BRANCH_REFERRAL_PERMISSION],
  admin: ALL,
  manager: [
    "repairs.*", "customers.*", "devices.*", "inventory.*", "suppliers.*", "purchasing.*",
    "sales.*", "invoices.*", "payments.*", "estimates.*", "expenses.view", "expenses.manage",
    "reports.view", "communication.view", "communication.send", "warranty.*", "complaints.*", "appointments.*",
    "team.view", "daily_reports.review", "payroll.manage", "dashboard.*", "management.overview", "portal.manage", "finance.view", "settings.view",
    "repairs.assign",
    "chat.view", "chat.dm", "chat.group.create", "chat.group.manage", "chat.channel.create",
    "chat.channel.post", "chat.files", "chat.moderate", "chat.pin", "chat.presence",
  ],
  repair_manager: [
    'repairs.view','repairs.assign','repairs.notes','repairs.edit','repairs.status','repairs.parts.add','customers.view','devices.view','inventory.view',
    'estimates.view','estimates.create','dashboard.view','management.overview','workbench.view','team.view','chat.view','chat.dm','chat.group.create','chat.files','chat.presence',
  ],
  reception: [
    "repairs.view", "repairs.create", "repairs.edit", "repairs.status", "repairs.deliver",
    "customers.*", "devices.*", "estimates.view", "estimates.create", "estimates.send",
    "invoices.view", "invoices.create", "payments.view", "payments.create", "payments.refund",
    "sales.*", "communication.view", "communication.send", "appointments.*", "complaints.view", "complaints.manage",
    "warranty.view", "warranty.create", "dashboard.*", "portal.manage",
    "chat.view", "chat.dm", "chat.group.create", "chat.channel.post", "chat.files", "chat.pin", "chat.presence",
  ],
  technician: [
    "repairs.view", "repairs.edit", "repairs.status", "repairs.parts.add", "repairs.notes",
    "workbench.view",
    "devices.view", "customers.view", "estimates.view", "estimates.create", "inventory.view",
    "dashboard.*", "warranty.view", "communication.send",
    "chat.view", "chat.dm", "chat.files", "chat.presence",
  ],
  inventory: [
    "inventory.*", "suppliers.*", "purchasing.*", "parts.view", "dashboard.*",
    "reports.view", "devices.view",
    "chat.view", "chat.dm", "chat.files", "chat.presence",
  ],
  accountant: [
    "invoices.*", "payments.*", "expenses.*", "reports.view", "finance.*",
    "customers.view", "repairs.view", "sales.view", "purchasing.view", "suppliers.view",
    "dashboard.*",
    "chat.view", "chat.dm", "chat.files", "chat.presence",
  ],
  sales: [
    "sales.*", "customers.*", "devices.view", "inventory.view", "invoices.view",
    "invoices.create", "payments.view", "payments.create", "dashboard.*", "estimates.view", "estimates.create",
    "chat.view", "chat.dm", "chat.files", "chat.presence",
  ],
};
