
import {readyApplicationPostgres} from '@/lib/db/pg-application';
import {readPostgresSettingsPage} from '@/lib/db/pg-settings-page';
import {PostgresBackup} from './postgres-backup';

import {SmsSettings} from './sms-settings';
import {RepairWorkflowSettings} from './repair-workflow-settings';
import { requirePageAccess } from "@/lib/page-access";
import {DeviceTypesManager} from './device-types/device-types-manager';

import { toFaDigits } from "@/lib/format";
import { SettingsShell, type ShellItem } from "./settings-shell";
import { SettingsSection, SettingsStat } from "./section";
import { SettingsForm } from "./settings-form";
import {PrintSettingsForm} from './print-settings-form';

import { StatusList } from "./status-list";
import { QuestionsManager } from "./questions-manager";
import { BlacklistManager } from "./blacklist-manager";

import { AccessFlagsSection } from "./access-flags";
import { BranchManager } from "./branch-manager";
import { AccountTotp } from "./account-totp";
import { ServicesManager } from "./services-manager";
import { ChatSettings } from "./chat-settings";
import {PanelAccessEditor} from './panel-access-editor';

import { cookies } from "next/headers";

import { BRANCH_COOKIE } from "@/lib/branch";
export const dynamic = "force-dynamic";

/** فهرست بخش‌های تنظیمات — همین ترتیب در ناوبری و صفحه رندر می‌شود */
const SECTIONS: ShellItem[] = [
  {id:'sms',title:'درگاه و ارسال خودکار پیامک',icon:'chat',group:'کسب‌وکار',keywords:'sms.ir پیامک کلید API ارسال قالب'},
  { id: "biz", title: "نمایه کسب‌وکار و مالیات", icon: "settings", group: "کسب‌وکار", keywords: "نام کسب‌وکار، مالیات، ارزش افزوده، واحد پول، شماره‌گذاری، پیش‌شماره، عیب‌یابی، سقف اعتبار، آدرس عمومی" },
  {id:'print',title:'چاپ و ظاهر اسناد',icon:'settings',group:'کسب‌وکار',keywords:'چاپ PDF فاکتور رسید برآورد سربرگ رنگ حاشیه فونت امضا'},
  { id: "branches", title: "شعبه‌ها", icon: "landmark", group: "کسب‌وکار", keywords: "شعبه، آدرس، تلفن، شهر، فعال" },
  { id: "repair-routing", title: "مسیر پذیرش و ارجاع", icon: "clipboard", group: "گردش کار تعمیر", keywords: "مدیر سرپرست صف آزاد تعمیرکار" },
  { id: "workflow", title: "وضعیت‌های گردش کار تعمیر", icon: "clipboard", group: "گردش کار تعمیر", keywords: "وضعیت، رنگ، انتقال، پیامک، SLA" },
  { id: "intake", title: "سوالات سفارشی پذیرش", icon: "list", group: "گردش کار تعمیر", keywords: "سوال، پذیرش، سفارشی، فرم" },
  { id: "devices", title: "انواع دستگاه", icon: "package", group: "گردش کار تعمیر", keywords: "دستگاه، موبایل، لپ‌تاپ، فیلدهای اختصاصی، IMEI" },
  { id: "services", title: "فهرست خدمات", icon: "tags", group: "کاتالوگ", keywords: "خدمت، اجرت، قیمت، مدت، گارانتی" },
  { id: "access", title: "دسترسی‌های ریز", icon: "shield", group: "دسترسی و محدودیت‌ها", keywords: "دسترسی، مخفی‌کردن قیمت، تعمیرکار، بهای تمام‌شده" },
  { id: "panel-access", title: "دسترسی بخش‌های پنل", icon: "shield", group: "دسترسی و محدودیت‌ها", keywords: "نقش کارمند مجوز استثنا نمایش نوار کناری منو" },
  { id: "chat", title: "گفتگوی داخلی", icon: "chat", group: "دسترسی و محدودیت‌ها", keywords: "چت، گفتگو، فایل، پیوست، ویرایش پیام، حجم فایل، پسوند" },
  { id: "blacklist", title: "لیست سیاه دستگاه‌ها", icon: "circle-x", group: "دسترسی و محدودیت‌ها", keywords: "لیست سیاه، بلک‌لیست، سریال، IMEI، سرقت" },
  { id: "backup", title: "پشتیبان‌گیری", icon: "database", group: "داده‌ها", keywords: "پشتیبان، بکاپ، دانلود، دیتابیس" },
];

export default async function SettingsPage() {
  await requirePageAccess('/settings');
  const cookieStore=await cookies(),app=(await readyApplicationPostgres());
  const data=(await readPostgresSettingsPage(app.database,app.schema,cookieStore.get('repaid_session')?.value,cookieStore.get(BRANCH_COOKIE)?.value));
  const {session,values,printValues,statuses,statusCounts,deviceTypes,canEdit,canAccessFlags,branchCount,serviceCount,flagCount,branches,sms,chat}=data;
  const currencyFa = (values.currency_unit || "toman") === "rial" ? "ریال" : "تومان";
  const canManagePanelAccess=session.user.role==='owner'&&canEdit;

  return (
    <div className="mx-auto max-w-6xl p-4 sm:p-6">
      <div className="page-head static">
        <div>
          <h1 className="page-title">تنظیمات</h1>
          <p className="page-sub">
            هر بخش را از فهرست کنار (در موبایل: نوار بالای صفحه) باز کنید — تغییرها بلافاصله در همهٔ اسناد و روندهای کار اعمال می‌شوند.
          </p>
        </div>
        {!canEdit && <span className="badge-amber max-w-full whitespace-normal">دسترسی ویرایش تنظیمات برای شما فعال نیست — فقط مشاهده</span>}
      </div>

      <div className="mt-4 grid grid-cols-1 gap-2.5 min-[375px]:grid-cols-2 md:grid-cols-3 2xl:grid-cols-6">
        <SettingsStat href="#biz" icon="settings" tone="brand" label="کسب‌وکار" value={values.business_name?.trim() || "تنظیم نشده"} />
        <SettingsStat href="#biz" icon="banknote" tone="emerald" label="واحد پول و مالیات" value={`${currencyFa} · ${toFaDigits(values.tax_rate || "0")}٪`} />
        <SettingsStat href="#branches" icon="landmark" tone="zinc" label="شعبهٔ فعال" value={toFaDigits(branchCount)} />
        <SettingsStat href="#workflow" icon="clipboard" tone="purple" label="وضعیت گردش کار" value={toFaDigits(statuses.length)} />
        <SettingsStat href="#services" icon="tags" tone="amber" label="خدمات فعال" value={toFaDigits(serviceCount)} />
        <SettingsStat href="#access" icon="shield" tone="red" label="محدودیت فعال" value={toFaDigits(flagCount)} />
      </div>

      <SettingsShell
        items={SECTIONS.filter(item=>item.id!=='panel-access'||canManagePanelAccess)}
        panes={Object.fromEntries([
          <SettingsSection key="panel-access" id="panel-access" index={14} icon="shield" title="دسترسی بخش‌های پنل" desc="نمایش منو و ورود به هر بخش را برای نقش‌ها و حساب‌های کارکنان تنظیم کنید.">
            {canManagePanelAccess&&<PanelAccessEditor/>}
          </SettingsSection>,
          <SettingsSection key="sms" id="sms" index={13} icon="chat" title="درگاه و ارسال خودکار پیامک" desc="اتصال sms.ir، کلید امن و ارسال خودکار صف پیامک.">
            <div className="px-4 py-4 sm:px-5">
              {['owner','admin'].includes(session.user.role)?<SmsSettings canEdit={canEdit} keyConfigured={sms.keyConfigured} values={sms.values}/>:<p className="text-sm text-zinc-500">تنظیم درگاه سراسری توسط مالک یا مدیر سیستم انجام می‌شود.</p>}
            </div>
          </SettingsSection>,
          <SettingsSection key="print" id="print" index={12} icon="settings" title="چاپ و ظاهر اسناد" desc="سربرگ، کاغذ، حاشیه، قلم و متن پایانی فاکتور، رسید و برآورد.">
            <fieldset disabled={!canEdit} className="min-w-0"><PrintSettingsForm key={JSON.stringify(printValues)} values={{...printValues}} name={values.business_name??''}/></fieldset>
          </SettingsSection>,
          <SettingsSection
            key="biz"
            id="biz"
            index={1}
            icon="settings"
            title="نمایه کسب‌وکار و مالیات"
            desc="نام کسب‌وکار، واحد پول، نرخ مالیات و پیش‌فرض‌های اسناد. این مقادیر در فاکتور، برآورد، پیامک و پورتال مشتری استفاده می‌شوند."
          >
            <fieldset disabled={!canEdit} className="min-w-0"><SettingsForm values={{ ...values }} /></fieldset>
          </SettingsSection>,

          <SettingsSection
            key="branches"
            id="branches"
            index={2}
            icon="landmark"
            tone="zinc"
            title="شعبه‌ها"
            desc="پذیرش‌ها، انبار و گزارش‌ها به شعبه گره می‌خورند؛ کاربران هر شعبه فقط دادهٔ شعبهٔ خودشان را می‌بینند."
          >
            <BranchManager canEdit={canEdit&&['owner','admin'].includes(session.user.role)} />
            {['owner','admin'].includes(session.user.role)&&<details className="border-t border-zinc-200 dark:border-zinc-800"><summary className="cursor-pointer p-4 font-medium">امنیت حساب و تأیید دومرحله‌ای</summary><AccountTotp/></details>}
          </SettingsSection>,

          <SettingsSection key="repair-routing" id="repair-routing" index={3} icon="clipboard" title="مسیر پذیرش و ارجاع" desc="روش کار فعلی، ارجاع مدیریتی یا صف آزاد را برای هر شعبه انتخاب کنید.">
            <RepairWorkflowSettings canEdit={canEdit} branches={branches} />
          </SettingsSection>,

          <SettingsSection
            key="workflow"
            id="workflow"
            index={4}
            icon="clipboard"
            tone="purple"
            title="وضعیت‌های گردش کار تعمیر"
            desc="کارت‌ها فقط بین وضعیت‌های متصل جابجا می‌شوند — این کار از پرش‌های اتفاقی جلوگیری می‌کند. رنگ‌ها در تابلو، لیست‌ها و پورتال مشتری اعمال می‌شوند."
          >
            <fieldset disabled={!canEdit} className="min-w-0 px-4 py-4 sm:px-5">
              <StatusList
                statuses={statuses}
                counts={statusCounts}
              />
            </fieldset>
          </SettingsSection>,

          <SettingsSection
            key="intake"
            id="intake"
            index={5}
            icon="list"
            title="سوالات سفارشی پذیرش"
            desc="علاوه بر فیلدهای استاندارد، سوال دلخواه خود را به فرم پذیرش اضافه کنید — نوع تاریخ با تقویم شمسی است."
          >
            <fieldset disabled={!canEdit} className="min-w-0"><QuestionsManager /></fieldset>
          </SettingsSection>,

          <SettingsSection
            key="devices"
            id="devices"
            index={6}
            icon="package"
            tone="zinc"
            title="انواع دستگاه"
            desc="هر نوع دستگاه هنگام پذیرش فقط فیلدهای مرتبط خودش را نشان می‌دهد (مثلاً IMEI برای موبایل، CPU/RAM برای کامپیوتر)."
          >
            {session.user.role==='owner'?<DeviceTypesManager/>:<div className="flex flex-wrap gap-1.5 px-4 py-4 sm:px-5">
              {deviceTypes.map((t) => <span key={t.id} className="chip">{t.label}</span>)}
            </div>}
          </SettingsSection>,

          <SettingsSection
            key="services"
            id="services"
            index={7}
            icon="tags"
            tone="amber"
            title="فهرست خدمات"
            desc="خدمات در برآورد، فاکتور و اقلام اجرت استفاده می‌شوند؛ مبالغ بر پایهٔ واحد پول فعال نمایش داده می‌شوند."
          >
            <ServicesManager canEdit={canEdit} />
          </SettingsSection>,

          <SettingsSection
            key="access"
            id="access"
            index={8}
            icon="shield"
            tone="red"
            title="دسترسی‌های ریز"
            desc="محدودیت‌های نمایشی برای نقش‌های عملیاتی؛ مدیران و صاحبان کسب‌وکار همیشه کامل می‌بینند."
          >
            {canAccessFlags ? (
              <AccessFlagsSection />
            ) : (
              <p className="px-4 py-4 text-sm text-zinc-500 sm:px-5 dark:text-zinc-400">
                این تنظیمات سراسری فقط در دسترس مدیر شرکت است.
              </p>
            )}
          </SettingsSection>,

          <SettingsSection
            key="blacklist"
            id="blacklist"
            index={10}
            icon="circle-x"
            tone="amber"
            title="لیست سیاه دستگاه‌ها"
            desc="دستگاه‌هایی که نمی‌خواهید دوباره پذیرش شوند (سرقتی، مشکل‌ساز و…). هنگام پذیرش، با سریال/IMEI هشدار خودکار نمایش داده می‌شود."
          >
            <BlacklistManager />
          </SettingsSection>,

          <SettingsSection
            key="backup"
            id="backup"
            index={11}
            icon="database"
            tone="zinc"
            title="پشتیبان‌گیری"
            desc="نسخهٔ تأییدشدهٔ دیتابیس را دریافت کنید؛ فایل‌های خصوصی و بازیابی آزمایشی نیز بخشی از برنامهٔ پشتیبان‌اند."
          >
            <div className="px-4 py-4 sm:px-5">
              {(canEdit&&['owner','admin'].includes(session.user.role)?<PostgresBackup/>:<p className="text-sm">کنترل پشتیبان در دسترس مدیر ارشد دارای مجوز ویرایش تنظیمات است.</p>)}
            </div>
          </SettingsSection>,

          <SettingsSection
            key="chat"
            id="chat"
            index={9}
            icon="chat"
            title="گفتگوی داخلی"
            desc="محدودیت‌های ارسال فایل و ویرایش پیام در چت سازمانی. این مقادیر سمت سرور اعمال می‌شوند."
          >
            <ChatSettings
              canEdit={canEdit}
              values={{
                max_file_mb: chat.max_file_mb,
                allowed_ext: chat.allowed_ext,
                edit_window_min: chat.edit_window_min,
              }}
            />
          </SettingsSection>,
        ].map(pane=>[String(pane.key),pane]))}
      />
    </div>
  );
}
