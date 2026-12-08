import {documentPrintCss,printProfile,readPrintProfiles,type PrintDocument,type PrintPaper,type PrintSettings} from '@/lib/print-settings';
import {documentTemplate,orderedDocumentBlocks,type DocumentBlock} from '@/lib/document-template';
import type {ReactNode} from 'react';
import {escapeHtml} from '@/lib/html';

export function DocumentPrintStyles({settings,paper,document}:{settings:PrintSettings;paper?:PrintPaper;document?:PrintDocument}){
  if(document)return <style>{documentPrintCss(settings,paper,document)}</style>;
  const profiles=new Set<PrintDocument>(['labels',...Object.keys(readPrintProfiles(settings.print_profiles)??{}) as PrintDocument[]]);
  return <><style data-document-print>{documentPrintCss(settings)+Array.from(profiles,kind=>documentPrintCss(printProfile(settings,kind),undefined,kind)).join('\n')+documentTemplateCss}</style><span hidden data-print-settings={JSON.stringify(settings)}/></>;
}
export function DocumentBrand({name,settings}:{name:string;settings:PrintSettings}){
  return <div className="document-brand">
    {/* eslint-disable-next-line @next/next/no-img-element */}
    {settings.print_logo&&settings.print_show_logo==='1'&&<img className="document-logo" src={settings.print_logo} alt="نشان شرکت"/>}
    <div className="document-brand-name">{settings.print_brand||name}</div>
    {settings.print_registration&&<div className="document-contact">{settings.print_registration}</div>}
    {settings.business_phone&&<div className="document-contact"><bdi dir="ltr">{settings.business_phone}</bdi></div>}
    {settings.business_address&&<div className="document-contact">{settings.business_address}</div>}
  </div>;
}
export function DocumentFooter({settings}:{settings:PrintSettings}){
  return settings.print_footer?<footer className="document-footer">{settings.print_footer}</footer>:null;
}

export function DocumentSections({kind,settings,blocks}:{kind:PrintDocument;settings:PrintSettings;blocks:Partial<Record<DocumentBlock,ReactNode>>}){
  const template=documentTemplate(settings.print_template,kind);
  const contents={
    custom:template.customText?<p className="document-template-text">{template.customText}</p>:null,
    footer:<DocumentFooter settings={settings}/>,
    ...blocks,
    ...(template.terms&&Object.hasOwn(blocks,'terms')?{terms:<p className="document-template-text">{template.terms}</p>}:{}),
  };
  return <div className="document-flow" data-design={template.variant} data-table-style={template.table}>
    {template.watermark&&<div aria-hidden className="document-watermark">{template.watermark}</div>}
    {orderedDocumentBlocks(kind,template).map(({id})=>contents[id]&&<div key={id} data-print-block={id}
      className={template.hidden.includes(id)?'document-block-hidden':undefined}>
      {template.titles[id]&&<h2 className="document-section-title">{template.titles[id]}</h2>}
      {contents[id]}
    </div>)}
  </div>;
}
/** Block bodies are existing renderer markup. Template text is always escaped here. */
export function htmlDocumentSections(kind:PrintDocument,settings:PrintSettings,blocks:Partial<Record<DocumentBlock,string>>){
  const template=documentTemplate(settings.print_template,kind);
  const contents={
    custom:template.customText?`<p class="document-template-text">${escapeHtml(template.customText)}</p>`:'',
    footer:settings.print_footer?`<footer class="document-footer">${escapeHtml(settings.print_footer)}</footer>`:'',
    ...blocks,
    ...(template.terms&&Object.hasOwn(blocks,'terms')?{terms:`<p class="document-template-text">${escapeHtml(template.terms)}</p>`}:{}),
  };
  const watermark=template.watermark?`<div aria-hidden="true" class="document-watermark">${escapeHtml(template.watermark)}</div>`:'';
  return `<div class="document-flow" data-design="${template.variant}" data-table-style="${template.table}">${watermark}${
    orderedDocumentBlocks(kind,template).map(({id})=>contents[id]?`<div data-print-block="${id}"${template.hidden.includes(id)?' class="document-block-hidden"':''}>${
      template.titles[id]?`<h2 class="document-section-title">${escapeHtml(template.titles[id])}</h2>`:''
    }${contents[id]}</div>`:'').join('')
  }</div>`;
}

export const documentTemplateCss=`
.document-flow{position:relative;min-width:0;color:inherit}
.document-flow>[data-print-block]{position:relative;min-width:0}
.document-logo{display:inline-block;width:var(--document-logo-width,25mm);max-width:100%;max-height:25mm;object-fit:contain;object-position:center;margin-block-end:2mm}
.document-template-text{white-space:pre-wrap;overflow-wrap:anywhere;line-height:1.75}
.document-section-title{font-size:.92em;font-weight:700;margin:3mm 0 1.5mm;color:var(--document-accent,#27272a)}
.document-flow[data-design="corporate"]>[data-print-block="header"]{border-block-start:1.3mm solid var(--document-accent,#27272a);padding-block:3mm 2mm}
.document-flow[data-design="corporate"]>[data-print-block="party"]{border:1px solid #d4d4d8;border-radius:2mm;padding:2mm;margin-block-start:2mm;break-inside:avoid}
.document-flow[data-design="corporate"]>[data-print-block="totals"] .document-totals{border:1px solid #d4d4d8;border-radius:2mm;padding:3mm}
.document-flow[data-design="classic"]>[data-print-block="header"]{border-block-end:1mm double var(--document-accent,#27272a);padding-block-end:3mm}
.document-flow[data-design="minimal"]>[data-print-block="header"]{border-block-end:1px solid #d4d4d8;padding-block-end:2mm}
.document-watermark{display:none}
.template-preview .document-block-hidden{display:none}
.template-preview .document-watermark{display:grid;place-items:center;position:absolute;inset:30% 0 auto;color:#a1a1aa;opacity:.38;rotate:-18deg;pointer-events:none;overflow-wrap:anywhere;text-align:center;font-size:1.75em}
.template-preview [data-table-style="grid"] :is(th,td){border:1px solid #a1a1aa}
.template-preview [data-table-style="banded"] td{background:#f4f4f5}
.template-preview [data-table-style="ruled"] :is(th,td){border-bottom:1px solid #d4d4d8}
@media print{
 .document-block-hidden{display:none!important}
 .document-flow[data-table-style="grid"] :is(th,td){border:1px solid #a1a1aa}
 .document-flow[data-table-style="ruled"] :is(th,td){border-inline:0;border-bottom:1px solid #d4d4d8}
 .document-flow[data-table-style="banded"] tbody tr:nth-child(even) td{background:#f4f4f5!important;print-color-adjust:exact}
 .document-flow[data-design="corporate"]>[data-print-block="party"]{background:#fafafa!important;print-color-adjust:exact}
 .document-watermark{display:grid;place-items:center;position:absolute;inset:10mm 0 auto;min-height:110mm;pointer-events:none;color:#d4d4d8;font-size:clamp(16pt,8vw,42pt);text-align:center;overflow-wrap:anywhere;opacity:.38;rotate:-18deg}
}
`;
