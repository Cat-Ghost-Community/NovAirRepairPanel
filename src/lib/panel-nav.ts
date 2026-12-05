export type NavItem = { href: string; label: string; icon: string; perm?: string };
type NavGroup = { section: string; items: NavItem[] };
export const PANEL_NAV: NavGroup[] = [
  {
    section: "مرور کلی",
    items: [{href:'/dashboard',label:'داشبورد',icon:'board',perm:'dashboard.view'},{href:'/workspace',label:'کارتابل شخصی',icon:'dashboard',perm:'dashboard.view'}],
  },
  {
    section: "عملیات",
    items: [
      { href: "/repairs", label: "پذیرش‌ها", icon: "wrench", perm: "repairs.view" },
      { href: "/repairs/completed", label: "سفارش‌های تکمیل‌شده", icon: "check", perm: "repairs.view" },
      { href: "/repairs/board", label: "تابلوی وضعیت", icon: "board", perm: "repairs.view" },
      { href: "/repairs/assignment", label: "کارتابل مدیر ارجاع", icon: "clipboard", perm: "repairs.assign" },
      { href: "/repairs/branch-referrals", label: "ارجاع بین شعب", icon: "building" },
      { href: "/repairs/queue", label: "کارتابل من", icon: "timer", perm: "workbench.view" },
      { href: "/chat", label: "گفتگوی داخلی", icon: "chat", perm: "chat.view" },
      { href: "/estimates", label: "برآوردها", icon: "clipboard", perm: "estimates.view" },
      { href: "/complaints", label: "شکایت‌ها", icon: "clipboard", perm: "complaints.view" },
      { href: "/tariffs", label: "تعرفه تعمیرات", icon: "calculator", perm: "repairs.view" },
    ],
  },
  {
    section: "اشخاص",
    items: [
      { href: "/customers", label: "مشتریان", icon: "user", perm: "customers.view" },
      { href: "/devices", label: "دستگاه‌ها", icon: "phone", perm: "devices.view" },
    ],
  },
  {
    section: "انبار و فروش",
    items: [
      { href: "/parts", label: "قطعات و موجودی", icon: "package", perm: "inventory.view" },
      { href: "/labels", label: "چاپ برچسب و بارکد", icon: "tags", perm: "inventory.view" },
      { href: "/inventory-tools", label: "ابزارهای انبار", icon: "sliders", perm: "inventory.edit" },
      { href: "/suppliers", label: "تأمین‌کنندگان", icon: "factory", perm: "suppliers.view" },
      { href: "/purchase-orders", label: "سفارش‌های خرید", icon: "truck", perm: "purchasing.view" },
    ],
  },
  {
    section: "امور مالی",
    items: [
      { href: "/finance", label: "مرکز مالی", icon: "trending-up", perm: "finance.view" },
      { href: "/finance/accounting", label: "دفتر حسابداری", icon: "list", perm: "finance.view" },
      { href: "/invoices", label: "فاکتورها", icon: "receipt", perm: "invoices.view" },
      { href: '/returns',label:'مرجوعی و اعتبارنامه',icon:'receipt',perm:'invoices.view' },
      { href: "/payments", label: "دریافت و پرداخت", icon: "banknote", perm: "payments.view" },
      { href: "/expenses", label: "هزینه‌ها", icon: "banknote-down", perm: "expenses.view" },
      { href: "/checks", label: "چک‌ها", icon: "bank", perm: "finance.view" },
      { href: "/installments", label: "اقساط", icon: "calendar", perm: "finance.view" },
      { href: "/bank", label: "حساب‌های بانکی", icon: "landmark", perm: "finance.view" },
      { href: "/sales", label: "سوابق فروش صندوق", icon: "cart", perm: "sales.view" },
    ],
  },
  {
    section: "سایر",
    items: [
      { href: "/warranty", label: "گارانتی", icon: "shield", perm: "warranty.view" },
      { href: "/communication", label: "ارتباطات", icon: "chat", perm: "communication.view" },
      { href: "/outbox", label: "صف ارسال پیام", icon: "send", perm: "communication.send" },
      { href: "/report-builder", label: "گزارش‌ساز", icon: "calculator", perm: "reports.view" },
      { href: "/daily-report", label: "گزارش پایان روز", icon: "notebook-pen", perm: "dashboard.view" },
      { href: "/staff-reports", label: "گزارش‌های کارکنان", icon: "clipboard", perm: "daily_reports.review" },
      { href: "/calendar", label: "تقویم سررسید", icon: "calendar-days", perm: "finance.view" },
      { href: "/reports", label: "گزارش‌ها", icon: "bar-chart", perm: "reports.view" },
      { href: "/reports/iran", label: "گزارش‌های مالی", icon: "trending-up", perm: "reports.view" },
      { href: "/team", label: "کارکنان", icon: "users", perm: "team.view" },
      { href: "/payroll", label: "حقوق و دستمزد", icon: "hand-coins", perm: "team.view" },
      { href: "/settings", label: "تنظیمات", icon: "settings", perm: "settings.view" },
      { href: "/audit", label: "گزارش رخدادها", icon: "clock", perm: "audit.view" },
    ],
  },
];
