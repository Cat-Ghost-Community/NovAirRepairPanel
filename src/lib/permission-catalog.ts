import {ROLE_PERMISSIONS} from './auth-roles';
import {BRANCH_REFERRAL_PERMISSION} from './perms-shared';

export const PERM_CATALOG: Array<{ group: string; perms: Array<{ key: string; label: string }> }> = [
  {
    group: "پذیرش و تعمیرات",
    perms: [
      { key: "repairs.view", label: "مشاهده پذیرش‌ها" },
      { key: "repairs.create", label: "ثبت پذیرش جدید" },
      { key: "repairs.edit", label: "ویرایش پذیرش" },
      { key: "repairs.status", label: "تغییر وضعیت دستگاه" },
      { key: "repairs.deliver", label: "تحویل دستگاه به مشتری" },
      { key: "repairs.parts.add", label: "ثبت قطعه و اجرت" },
      { key: "repairs.notes", label: "نوشتن شرح کار" },
      { key: "repairs.assign", label: "ارجاع به تعمیرکار" },
      { key: BRANCH_REFERRAL_PERMISSION, label: "مدیریت ارجاع بین شعب (اعطای مستقیم توسط مالک)" },
      { key: 'approvals.repair_estimate', label: 'تأیید مستقل هزینهٔ برآورد تعمیر' },
    ],
  },
  {
    group: "مشتریان و دستگاه‌ها",
    perms: [
      { key: "customers.view", label: "مشاهده مشتریان" },
      { key: "customers.create", label: "ثبت مشتری جدید" },
      { key: "customers.edit", label: "ویرایش مشتری" },
      { key: "devices.view", label: "مشاهده دستگاه‌ها" },
      { key: "devices.create", label: "ثبت دستگاه" },
      { key: "devices.edit", label: "ویرایش دستگاه" },
    ],
  },
  {
    group: "انبار و خرید",
    perms: [
      { key: "inventory.view", label: "مشاهده موجودی" },
      { key: "inventory.edit", label: "ویرایش موجودی و قیمت" },
      { key: "parts.view", label: "مشاهده قطعات" },
      { key: "suppliers.view", label: "مشاهده تأمین‌کنندگان" },
      { key: "suppliers.manage", label: "مدیریت تأمین‌کنندگان" },
      { key: "purchasing.view", label: "مشاهده سفارش‌های خرید" },
      { key: "purchasing.manage", label: "ثبت و مدیریت خرید" },
    ],
  },
  {
    group: "فروش و فاکتور",
    perms: [
      { key: "sales.view", label: "مشاهده فروش‌ها" },
      { key: "sales.create", label: "ثبت فروش (POS)" },
      { key: "invoices.view", label: "مشاهده فاکتورها" },
      { key: "invoices.create", label: "صدور فاکتور" },
      { key: "invoices.edit", label: "ویرایش فاکتور" },
      { key: "estimates.view", label: "مشاهده برآوردها" },
      { key: "estimates.create", label: "ثبت برآورد" },
      { key: "estimates.send", label: "ارسال برآورد به مشتری" },
    ],
  },
  {
    group: "مالی",
    perms: [
      { key: "payments.view", label: "مشاهده پرداخت‌ها" },
      { key: "payments.create", label: "ثبت پرداخت/دریافت" },
      { key: "payments.refund", label: "ثبت برگشت وجه" },
      { key: "expenses.view", label: "مشاهده هزینه‌ها" },
      { key: "expenses.manage", label: "ثبت و ویرایش هزینه" },
      { key: "finance.view", label: "مشاهده خلاصه مالی" },
      { key: "payroll.manage", label: "مدیریت قرارداد حقوق و پیشنهاد اصلاح پورسانت" },
      { key: "finance.manage", label: "مدیریت حساب‌های بانکی و چک" },
    ],
  },
  {
    group: "ارتباطات و پشتیبانی",
    perms: [
      { key: "communication.view", label: "مشاهده پیام‌ها" },
      { key: "communication.send", label: "ارسال پیام" },
      { key: "communication.manage", label: "مدیریت قالب پیام‌ها" },
      { key: "warranty.view", label: "مشاهده گارانتی" },
      { key: "warranty.create", label: "صدور گارانتی" },
      { key: "warranty.manage", label: "رسیدگی به درخواست گارانتی" },
      { key: "complaints.view", label: "مشاهده شکایات" },
      { key: "complaints.manage", label: "رسیدگی به شکایات" },
      { key: "appointments.view", label: "مشاهده نوبت‌ها" },
      { key: "appointments.create", label: "ثبت نوبت" },
      { key: "appointments.manage", label: "مدیریت نوبت‌ها" },
    ],
  },
  {
    group: "گفتگوی داخلی",
    perms: [
      { key: "chat.view", label: "مشاهده گفتگوی داخلی" },
      { key: "chat.dm", label: "شروع گفتگوی خصوصی" },
      { key: "chat.group.create", label: "ساخت گروه" },
      { key: "chat.group.manage", label: "مدیریت گروه‌ها و اعضا" },
      { key: "chat.channel.create", label: "ساخت کانال سازمانی" },
      { key: "chat.channel.post", label: "انتشار در کانال" },
      { key: "chat.files", label: "ارسال فایل در چت" },
      { key: "chat.moderate", label: "مدیریت (حذف) پیام دیگران" },
      { key: "chat.pin", label: "سنجاق پیام و مکالمه" },
      { key: "chat.presence", label: "مشاهده وضعیت آنلاین همکاران" },
    ],
  },
  {
    group: "گزارش و مدیریت",
    perms: [
      { key: "reports.view", label: "مشاهده گزارش‌ها" },
      { key: "dashboard.view", label: "کارتابل شخصی" },
      { key: "management.overview", label: "نمای مدیریتی" },
      { key: "workbench.view", label: "کارتابل فنی تعمیرکار" },
      { key: "team.view", label: "مشاهده کارکنان" },
      { key: "daily_reports.review", label: "بررسی گزارش‌های کارکنان" },
      { key: "team.manage", label: "مدیریت کارکنان و دسترسی‌ها" },
      { key: "settings.edit", label: "تغییر تنظیمات سیستم" },
    ],
  },
];

const CHAT_BASE = ["chat.view", "chat.dm", "chat.files", "chat.presence"];
export const PERM_TEMPLATES: Record<string, { label: string; perms: string[] }> = {
  repair_manager:{label:'مدیر تعمیرات',perms:ROLE_PERMISSIONS.repair_manager},
  accountant: { label: "حسابدار", perms: ["invoices.*", "payments.*", "expenses.*", "reports.view", "finance.*", "customers.view", "repairs.view", "sales.view", "dashboard.view", ...CHAT_BASE] },
  warehouse: { label: "انباردار", perms: ["inventory.*", "suppliers.*", "purchasing.*", "parts.view", "reports.view", "dashboard.view", "devices.view", ...CHAT_BASE] },
  reception: { label: "پذیرش", perms: ["repairs.view", "repairs.create", "repairs.edit", "repairs.status", "repairs.deliver", "customers.*", "devices.*", "estimates.*", "invoices.view", "invoices.create", "payments.*", "sales.*", "communication.*", "appointments.*", "complaints.view", "complaints.manage", "warranty.view", "warranty.create", "dashboard.view", "chat.group.create", "chat.pin", ...CHAT_BASE] },
  senior_tech: { label: "تعمیرکار ارشد", perms: ["repairs.*", "devices.view", "customers.view", "estimates.*", "inventory.view", "dashboard.view", "warranty.view", "communication.send", "reports.view", ...CHAT_BASE] },
  cashier: { label: "فروشنده صندوق", perms: ["sales.*", "customers.*", "inventory.view", "invoices.*", "payments.*", "dashboard.view", "devices.view", ...CHAT_BASE] },
  viewer: { label: "فقط مشاهده", perms: ["repairs.view", "customers.view", "devices.view", "inventory.view", "invoices.view", "payments.view", "reports.view", "dashboard.view", "estimates.view", "finance.view", ...CHAT_BASE] },
};
