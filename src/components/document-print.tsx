import {documentPrintCss,printProfile,readPrintProfiles,type PrintDocument,type PrintPaper,type PrintSettings} from '@/lib/print-settings';

export function DocumentPrintStyles({settings,paper,document}:{settings:PrintSettings;paper?:PrintPaper;document?:PrintDocument}){
  if(document)return <style>{documentPrintCss(settings,paper,document)}</style>;
  const profiles=new Set<PrintDocument>(['labels',...Object.keys(readPrintProfiles(settings.print_profiles)??{}) as PrintDocument[]]);
  return <><style data-document-print>{documentPrintCss(settings)+Array.from(profiles,kind=>documentPrintCss(printProfile(settings,kind),undefined,kind)).join('\n')}</style><span hidden data-print-settings={JSON.stringify(settings)}/></>;
}
export function DocumentBrand({name,settings}:{name:string;settings:PrintSettings}){
  return <div className="document-brand"><div className="document-brand-name">{settings.print_brand||name}</div>
    {settings.print_registration&&<div className="document-contact">{settings.print_registration}</div>}
    {settings.business_phone&&<div className="document-contact"><bdi dir="ltr">{settings.business_phone}</bdi></div>}
    {settings.business_address&&<div className="document-contact">{settings.business_address}</div>}
  </div>;
}
export function DocumentFooter({settings}:{settings:PrintSettings}){
  return settings.print_footer?<footer className="document-footer">{settings.print_footer}</footer>:null;
}
