import {HttpError} from './http-error';
import {BLOCKED_EXT} from './chat-shared';
import {assertOutboundUrl} from './outbound';
import {validDocumentAffix} from './document-number';
import {PRINT_SETTING_KEYS,printSettingError,type PrintSettingKey} from './print-settings';
import {signatureValidationError} from './signature-validation';
/** کلیدهای مجاز تنظیمات — از نوشتن کلیدهای نامعتبر/ناشناخته جلوگیری می‌کند */
const ALLOWED_SETTING_KEYS = [
  ...PRINT_SETTING_KEYS,
  "business_name",
  "currency_unit",
  "tax_rate",
  "vat_enabled",
  "duty_rate",
  "round_to",
  "invoice_prefix",
  "ticket_prefix",
  "ticket_suffix", "invoice_suffix",
  "tracking_ticket_example",
  "diagnostic_fee",
  "default_credit_limit",
  "public_base_url",
  "postal_api_url",
  "sms_provider", "sms_api_key", "sms_sender", "sms_webhook_url", "sms_auto_send",
  "chat.max_file_mb",
  "chat.allowed_ext",
  "chat.edit_window_min",
  "repair.timer_idle_seconds",
] as const;

/** بازه‌های عددی مجاز هر کلید */
const NUMERIC_RANGE: Record<string, [number, number]> = {
  tax_rate: [0, 100],
  duty_rate: [0, 100],
  round_to: [0, 1_000_000],
  diagnostic_fee: [0, 100_000_000],
  default_credit_limit: [0, 1_000_000_000],
  "chat.max_file_mb": [1, 50],
  "chat.edit_window_min": [0, 1440],
  "repair.timer_idle_seconds": [30, 3600],
};

/** آدرس وب‌سرویس باید http/https باشد تا فقط به همان دو پروتکل درخواست برود */
function assertHttpUrl(key: string, raw: string) {
  if (!/^https?:\/\/\S+$/i.test(raw)) {
    throw new HttpError(400, `آدرس «${key}» باید با http:// یا https:// شروع شود.`);
  }
  if (key !== "public_base_url") assertOutboundUrl(raw.replace("{code}", "1234567890"));
}

export function validateSettingValues(input:unknown,role:string){
 if(!input||typeof input!=='object'||Array.isArray(input))throw new HttpError(400,'Invalid settings payload');
 const values:Record<string,string>={};
    for (const [k, v] of Object.entries(input as Record<string,unknown>)) {
      const key = String(k);
      if (!(ALLOWED_SETTING_KEYS as readonly string[]).includes(key)) {
        throw new HttpError(400, `تنظیم «${key}» شناخته‌شده نیست.`);
      }
      let value = String(v ?? "").trim();
      if(value.includes('\0'))throw new HttpError(400,'مقدار تنظیم معتبر نیست.');
      if((PRINT_SETTING_KEYS as readonly string[]).includes(key)){
        const error=printSettingError(key as PrintSettingKey,value);if(error)throw new HttpError(400,error);
      }
      if(['ticket_prefix','ticket_suffix','invoice_prefix','invoice_suffix'].includes(key)&&!validDocumentAffix(value))throw new HttpError(400,'پیشوند و پسوند حداکثر ۳۲ نویسه دارند؛ فقط حرف، رقم، خط تیره، نقطه و زیرخط مجاز است.');
      if (key.startsWith("sms_") && !["owner", "admin"].includes(role)) throw new HttpError(403, "تنظیم درگاه پیام فقط توسط مدیر ارشد مجاز است.");
      if(key==='tracking_ticket_example'&&(value.length>160||/[\u0000-\u001f]/.test(value)))throw new HttpError(400,'متن نمونهٔ پیگیری باید کوتاه و تک‌خطی باشد.');
      if(key==='print_logo'&&signatureValidationError(value))throw new HttpError(400,'ساختار تصویر نشان شرکت معتبر نیست.');
      if (!['print_profiles','print_logo','print_template'].includes(key)&&value.length > 4096) throw new HttpError(400, "مقدار تنظیم بیش از حد طولانی است.");
      if (key === "sms_provider" && !["none", "smsir", "kavenegar", "melipayamak", "ghasedak", "custom"].includes(value)) throw new HttpError(400, "درگاه پیامک معتبر نیست.");
      if(key==='sms_auto_send'&&!['0','1'].includes(value))throw new HttpError(400,'وضعیت ارسال خودکار معتبر نیست.');
      if(key==='sms_api_key'&&!value)continue;

      if (NUMERIC_RANGE[key]) {
        const n = Number(value || 0);
        if (!Number.isFinite(n)) throw new HttpError(400, `مقدار «${key}» باید عدد باشد.`);
        const [min, max] = NUMERIC_RANGE[key];
        if (n < min || n > max) throw new HttpError(400, `مقدار «${key}» باید بین ${min} و ${max} باشد.`);
        value = String(Math.round(n));
      }
      if (key === "currency_unit" && !["toman", "rial"].includes(value)) {
        throw new HttpError(400, "واحد پول باید «تومان» یا «ریال» باشد.");
      }
      if (key === "vat_enabled" && !["0", "1"].includes(value)) {
        throw new HttpError(400, "وضعیت ارزش افزوده باید «روشن» یا «خاموش» باشد.");
      }
      if (key === "business_name" && !value) throw new HttpError(400, "نام کسب‌وکار نمی‌تواند خالی باشد.");
      if (key === "chat.allowed_ext") {
        const clean = [...new Set(
          value
            .split(",")
            .map((e) => e.trim().toLowerCase().replace(/^\./, ""))
            .filter((e) => /^[a-z0-9]{1,8}$/.test(e) && !BLOCKED_EXT.includes(e))
        )];
        if (!clean.length) throw new HttpError(400, "حداقل یک پسوند مجاز برای فایل‌های چت وارد کنید.");
        value = clean.join(",");
      }
      if (key.endsWith("_url") && value) assertHttpUrl(key, value);

      values[key]=value;
    }
 return values;
}
