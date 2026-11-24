export type ReportSourceDefinition = {
  key: string;
  label: string;
  sql: string;
  cols: Array<{ key: string; label?: string; type?: "money" | "date" | "num" }>;
  filters: Array<{ key: string; label: string; type: "text" | "date" | "money"; col: string }>;
  defaultSort: string;
};

export const REPORT_SOURCES: ReportSourceDefinition[] = [
  {
    key: "repairs",
    label: "پذیرش‌ها",
    sql: `SELECT t.number AS 'شماره', COALESCE(c.first_name,'') || ' ' || COALESCE(c.last_name,'') AS 'مشتری', d.brand || ' ' || d.model AS 'دستگاه',
      s.name AS 'وضعیت', u.name AS 'تعمیرکار', t.problem AS 'ایراد', t.created_at AS 'تاریخ', t.estimated_completion AS 'تحویل تخمینی',
      b.name AS 'شعبه'
      FROM repair_tickets t
      JOIN customers c ON c.id = t.customer_id
      JOIN devices d ON d.id = t.device_id
      JOIN repair_statuses s ON s.id = t.status_id
      LEFT JOIN users u ON u.id = t.technician_id
      LEFT JOIN branches b ON b.id = t.branch_id
      WHERE date(t.created_at) BETWEEN @from AND @to`,
    cols: [
      { key: "شماره" }, { key: "مشتری" }, { key: "دستگاه" }, { key: "وضعیت" }, { key: "تعمیرکار" },
      { key: "ایراد" }, { key: "تاریخ", type: "date" }, { key: "تحویل تخمینی", type: "date" }, { key: "شعبه" },
    ],
    filters: [
      { key: "customer", label: "مشتری", type: "text", col: "COALESCE(c.first_name,'') || ' ' || COALESCE(c.last_name,'')" },
      { key: "status", label: "وضعیت", type: "text", col: "s.name" },
      { key: "device", label: "دستگاه", type: "text", col: "d.brand || ' ' || d.model" },
    ],
    defaultSort: "تاریخ",
  },
  {
    key: "invoices",
    label: "فاکتورها",
    sql: `SELECT i.number AS 'شماره', COALESCE(c.first_name,'') || ' ' || COALESCE(c.last_name,'') AS 'مشتری', i.status AS 'وضعیت',
      i.total AS 'مبلغ کل', i.paid AS 'پرداخت‌شده', (i.total - i.paid) AS 'مانده', i.date AS 'تاریخ', i.due_date AS 'موعد'
      FROM effective_invoices i JOIN customers c ON c.id = i.customer_id
      WHERE date(i.date) BETWEEN @from AND @to`,
    cols: [
      { key: "شماره" }, { key: "مشتری" }, { key: "وضعیت" }, { key: "مبلغ کل", type: "money" },
      { key: "پرداخت‌شده", type: "money" }, { key: "مانده", type: "money" }, { key: "تاریخ", type: "date" }, { key: "موعد", type: "date" },
    ],
    filters: [
      { key: "customer", label: "مشتری", type: "text", col: "COALESCE(c.first_name,'') || ' ' || COALESCE(c.last_name,'')" },
      { key: "status", label: "وضعیت", type: "text", col: "i.status" },
    ],
    defaultSort: "تاریخ",
  },
  {
    key: "sales",
    label: "فروش‌ها",
    sql: `SELECT sa.number AS 'شماره', COALESCE(c.first_name,'') || ' ' || COALESCE(c.last_name,'') AS 'مشتری', sa.total AS 'مبلغ',
      sa.status AS 'وضعیت', date(sa.created_at) AS 'تاریخ', u.name AS 'فروشنده'
      FROM sales sa
      LEFT JOIN customers c ON c.id = sa.customer_id
      LEFT JOIN users u ON u.id = sa.user_id
      WHERE date(sa.created_at) BETWEEN @from AND @to`,
    cols: [
      { key: "شماره" }, { key: "مشتری" }, { key: "مبلغ", type: "money" }, { key: "وضعیت" },
      { key: "تاریخ", type: "date" }, { key: "فروشنده" },
    ],
    filters: [{ key: "customer", label: "مشتری", type: "text", col: "COALESCE(c.first_name,'') || ' ' || COALESCE(c.last_name,'')" }],
    defaultSort: "تاریخ",
  },
  {
    key: "payments",
    label: "دریافت‌ها و پرداخت‌ها",
    sql: `SELECT p.number AS 'شماره سند', COALESCE(c.first_name,'') || ' ' || COALESCE(c.last_name,'') AS 'شخص', p.amount AS 'مبلغ',
      p.method AS 'روش', p.direction AS 'نوع', p.created_at AS 'تاریخ', u.name AS 'کاربر'
      FROM payments p
      LEFT JOIN customers c ON c.id = p.customer_id
      LEFT JOIN users u ON u.id = p.user_id
      WHERE date(p.created_at) BETWEEN @from AND @to`,
    cols: [
      { key: "شماره سند" }, { key: "شخص" }, { key: "مبلغ", type: "money" }, { key: "روش" },
      { key: "نوع" }, { key: "تاریخ", type: "date" }, { key: "کاربر" },
    ],
    filters: [{ key: "person", label: "شخص", type: "text", col: "COALESCE(c.first_name,'') || ' ' || COALESCE(c.last_name,'')" }],
    defaultSort: "تاریخ",
  },
  {
    key: "parts",
    label: "قطعات و موجودی",
    sql: `SELECT p.name AS 'کالا', p.category AS 'گروه', p.price AS 'قیمت فروش',
      p.purchase_price AS 'قیمت خرید', p.reorder_point AS 'نقطه سفارش', p.barcode AS 'بارکد'
      FROM parts p WHERE p.is_active = 1`,
    cols: [
      { key: "کالا" }, { key: "گروه" }, { key: "قیمت فروش", type: "money" },
      { key: "قیمت خرید", type: "money" }, { key: "نقطه سفارش", type: "num" }, { key: "بارکد" },
    ],
    filters: [{ key: "name", label: "کالا", type: "text", col: "p.name" }],
    defaultSort: "کالا",
  },
  {
    key: "customers",
    label: "مشتریان",
    sql: `SELECT COALESCE(c.first_name,'') || ' ' || COALESCE(c.last_name,'') AS 'نام', c.mobile AS 'موبایل', c.city AS 'شهر',
      (SELECT COUNT(*) FROM repair_tickets t WHERE t.customer_id = c.id AND (@branch IS NULL OR t.branch_id=@branch)) AS 'تعداد پذیرش',
      (SELECT COALESCE(SUM(e.amount),0) FROM party_balance_events e WHERE e.kind='customer' AND e.party_id=c.id AND (@branch IS NULL OR e.branch_id=@branch)) AS 'مانده حساب',
      c.created_at AS 'تاریخ عضویت'
      FROM customers c WHERE c.is_archived = 0`,
    cols: [
      { key: "نام" }, { key: "موبایل" }, { key: "شهر" }, { key: "تعداد پذیرش", type: "num" },
      { key: "مانده حساب", type: "money" }, { key: "تاریخ عضویت", type: "date" },
    ],
    filters: [
      { key: "name", label: "نام", type: "text", col: "COALESCE(c.first_name,'') || ' ' || COALESCE(c.last_name,'')" },
      { key: "city", label: "شهر", type: "text", col: "c.city" },
    ],
    defaultSort: "نام",
  },
];
