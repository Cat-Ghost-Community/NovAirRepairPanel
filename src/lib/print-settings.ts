import {readDocumentTemplate} from './document-template';

export const PRINT_DEFAULTS = {
  print_paper: 'a4', print_receipt_paper: 'a5', print_font_size: '11', print_margin: '10',
  print_density: 'standard', print_accent: '#222222', print_header_align: 'right',
  print_show_signature: '1', print_footer: '', business_phone: '', business_address: '',
  print_orientation:'portrait', print_brand:'', print_registration:'', print_profiles:'{}', print_template:'{}', print_logo:'',
  print_show_logo:'1', print_logo_width:'25',
  print_page_width:'210', print_page_height:'297',
  print_margin_top:'',print_margin_right:'',print_margin_bottom:'',print_margin_left:'',
};
export type PrintSettingKey = keyof typeof PRINT_DEFAULTS;
export const PRINT_SETTING_KEYS = Object.keys(PRINT_DEFAULTS) as PrintSettingKey[];
export type PrintPaper = 'a3' | 'a4' | 'a5' | 'letter' | 'legal' | 'custom' | 'roll';
export type PrintSettings = typeof PRINT_DEFAULTS;
export const PRINT_DOCUMENTS={
 invoice:'فاکتور',estimate:'برآورد',receipt:'رسید پذیرش یا تحویل','group-receipt':'رسید گروهی',
 statement:'صورت‌حساب مشتری','vat-report':'گزارش ارزش افزوده','financial-report':'گزارش مالی',
 'work-log':'پیگیری عملکرد','custom-report':'گزارش سفارشی','purchase-list':'لیست خرید','purchase-order':'سفارش خرید',labels:'برچسب و بارکد',
} as const;
export type PrintDocument=keyof typeof PRINT_DOCUMENTS;
export type PrintOverrides=Partial<Omit<PrintSettings,'print_profiles'|'print_logo'>>;
export const PRINT_LOGO_LIMIT=32_792;
type PrintProfiles=Partial<Record<PrintDocument,PrintOverrides>>;
const choices: Partial<Record<PrintSettingKey,readonly string[]>> = {
  print_paper:['a3','a4','a5','letter','legal','custom'],print_receipt_paper:['a4','a5','roll','custom'],print_density:['compact','standard'],
  print_header_align:['right','center','left'],print_show_signature:['0','1'],print_show_logo:['0','1'],print_orientation:['portrait','landscape'],
};
export const PRINT_NUMERIC_RANGES={
 print_font_size:[9,14],print_margin:[5,20],print_logo_width:[12,52],print_page_width:[60,420],print_page_height:[75,600],
 print_margin_top:[0,20],print_margin_right:[0,20],print_margin_bottom:[0,20],print_margin_left:[0,20],
} as const;
const edgeMargins=['print_margin_top','print_margin_right','print_margin_bottom','print_margin_left'] as const;
export function printSettingError(key: PrintSettingKey, value: string): string | null {
  if(key==='print_profiles')return readPrintProfiles(value)===null?'تنظیمات اختصاصی اسناد معتبر نیست.':null;
  if(key==='print_template')return readDocumentTemplate(value)===null?'چیدمان سند معتبر نیست.':null;
  if(key==='print_logo'&&value&&(value.length>PRINT_LOGO_LIMIT||!/^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/.test(value)))return 'نشان شرکت باید PNG و حداکثر ۲۴ کیلوبایت باشد.';
  const options=choices[key];
  if (options && !options.includes(value)) return 'گزینهٔ تنظیم چاپ معتبر نیست.';
  if(Object.hasOwn(PRINT_NUMERIC_RANGES,key)&&!(value===''&&edgeMargins.some(edge=>edge===key))){
    const [minimum,maximum]=PRINT_NUMERIC_RANGES[key as keyof typeof PRINT_NUMERIC_RANGES];
    if (!/^\d+$/.test(value)||Number(value)<minimum||Number(value)>maximum) return `مقدار چاپ باید عدد صحیح بین ${minimum} و ${maximum} باشد.`;
  }
  if (key==='print_accent'&&!/^#[\da-f]{6}$/i.test(value)) return 'رنگ چاپ باید کد شش‌رقمی مانند #222222 باشد.';
  if (['print_footer','business_address'].includes(key)&&(value.length>600||/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(value))) return 'متن سند حداکثر ۶۰۰ نویسه و بدون نویسهٔ کنترلی باشد.';
  if (key==='business_phone'&&(value.length>80||/[\u0000-\u001f]/.test(value))) return 'شمارهٔ تماس سند معتبر نیست.';
  if (['print_brand','print_registration'].includes(key)&&(value.length>160||/[\u0000-\u001f]/.test(value))) return 'متن سربرگ حداکثر ۱۶۰ نویسه و تک‌خطی باشد.';
  return null;
}
export function readPrintProfiles(value:string):PrintProfiles|null {
  if(value.length>96000)return null;
  try{
    const data:unknown=JSON.parse(value);
    if(!data||typeof data!=='object'||Array.isArray(data))return null;
    for(const [kind,profile] of Object.entries(data)){
      if(!Object.hasOwn(PRINT_DOCUMENTS,kind)||!profile||typeof profile!=='object'||Array.isArray(profile))return null;
      for(const [key,field] of Object.entries(profile)){
        if(key==='print_profiles'||key==='print_logo'||!(PRINT_SETTING_KEYS as readonly string[]).includes(key)||typeof field!=='string'||printSettingError(key as PrintSettingKey,field))return null;
        if(key==='print_template'&&!readDocumentTemplate(field,kind))return null;
      }
    }
    return data as PrintProfiles;
  }catch{return null;}
}
export function printProfile(settings:PrintSettings,document:PrintDocument):PrintSettings{
  const overrides=readPrintProfiles(settings.print_profiles)?.[document];
  return {...settings,print_template:'{}',...(document==='labels'?{print_margin:'5'}:{}),...overrides,print_profiles:'{}'};
}
export function parsePrintSettings(values: Record<string,unknown>): PrintSettings {
  const result={...PRINT_DEFAULTS};
  for (const key of PRINT_SETTING_KEYS) {
    const value=typeof values[key]==='string'?(values[key] as string).trim():undefined;
    if(value!==undefined&&!printSettingError(key,value))result[key]=value;
  }
  return result;
}
export function printPaper(value: unknown, fallback: string): PrintPaper {
  const allowed:readonly string[]=[...(choices.print_paper??[]),'roll'];
  return typeof value==='string'&&allowed.includes(value)?value as PrintPaper:allowed.includes(fallback)?fallback as PrintPaper:'a4';
}
/** Only validated enum, integer and hex values enter CSS. User text stays in escaped markup. */
export function documentPrintCss(values: PrintSettings, paper?: PrintPaper, document?:PrintDocument): string {
  const settings=parsePrintSettings(values),defaultPaper=document==='receipt'||document==='group-receipt'?settings.print_receipt_paper:settings.print_paper,selected=printPaper(paper??defaultPaper,'a4');
  const landscape=settings.print_orientation==='landscape';
  const [width,height]=[Number(settings.print_page_width),Number(settings.print_page_height)];
  const dimensions=landscape&&width<height?[height,width]:[width,height];
  const size=selected==='roll'?'80mm 297mm':selected==='custom'?dimensions.map(side=>side+'mm').join(' '):selected.toUpperCase()+(landscape?' landscape':'');
  const margin=selected==='roll'?'3mm':edgeMargins.some(edge=>settings[edge]!=='')?edgeMargins.map(edge=>(settings[edge]||settings.print_margin)+'mm').join(' '):settings.print_margin+'mm';
  const font=selected==='roll'?10:Number(settings.print_font_size);
  const pageName=document?'document-'+document:'';
  const template=readDocumentTemplate(settings.print_template,document);
  const sheet=document?`.document-sheet[data-document="${document}"]`:'.document-sheet';
  return `${sheet}{--document-accent:${settings.print_accent};--document-font:${font}pt;--document-logo-width:${settings.print_logo_width}mm;--document-cell:${settings.print_density==='compact'?'1.5mm':'2.5mm'};overflow-wrap:anywhere}
${sheet} .document-brand{text-align:var(--document-header-align,${settings.print_header_align});color:inherit}.document-brand-name{font-size:1.45em;font-weight:800}.document-contact{font-size:.85em;line-height:1.8;white-space:pre-line}.document-footer{white-space:pre-line;font-size:.85em;border-top:1px solid #d4d4d8;margin-top:6mm;padding-top:3mm;line-height:1.8}
${settings.print_show_signature==='0'?`${sheet} .document-signature-lines{display:none}`:document?`${sheet} .document-signature-lines{display:revert-layer}`:''}
@page ${pageName}{size:${size};margin:${margin};@bottom-left{content:${selected==='roll'||document==='labels'||template?.pageNumbers===false?'none':'counter(page) " / " counter(pages)'};direction:ltr;font-family:Tahoma,sans-serif;font-size:8pt;color:#52525b}}
@media print{${sheet}{${pageName?'page:'+pageName+';':''}color:#18181b;font-size:var(--document-font);line-height:1.65;font-family:var(--font-vazir),Estedad Variable,Vazirmatn,Tahoma,sans-serif!important;width:100%!important;max-width:none!important;margin:0!important;padding:0!important;border:0!important;box-shadow:none!important;background:#fff!important}
${sheet} table{width:100%;border-collapse:collapse;table-layout:auto}${sheet} :is(th,td){font-size:.88em;padding:var(--document-cell);vertical-align:top;overflow-wrap:anywhere}${sheet} th{font-weight:700;color:#18181b!important;background:#f4f4f5!important;border-bottom:1px solid var(--document-accent)}
${sheet} thead{display:table-header-group}${sheet} :is(tr,.document-brand,.document-signature-lines,.document-signed-evidence,.document-footer){break-inside:avoid;page-break-inside:avoid}${sheet} :is(h1,h2,h3){break-after:avoid}${sheet} img{max-width:100%;object-fit:contain}${sheet} [class*="text-zinc-"]{color:#3f3f46!important}${sheet} [class*="dark:"]{border-color:#d4d4d8}
${sheet} .overflow-x-auto{overflow:visible!important}.document-money{white-space:nowrap;font-variant-numeric:tabular-nums}.document-contact{color:#52525b}${sheet} .document-brand{color:var(--document-accent);border-color:var(--document-accent);print-color-adjust:exact;-webkit-print-color-adjust:exact}}
`;
}
