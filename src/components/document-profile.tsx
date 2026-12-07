"use client";

import {createContext,useContext,type ReactNode} from 'react';
import {DocumentBrand,DocumentFooter} from './document-print';
import {PRINT_DEFAULTS,printProfile,type PrintDocument,type PrintSettings} from '@/lib/print-settings';

const PrintSettingsContext=createContext<PrintSettings>(PRINT_DEFAULTS);

export function DocumentProfileProvider({settings,children}:{settings:PrintSettings;children:ReactNode}){
  return <PrintSettingsContext.Provider value={settings}>{children}</PrintSettingsContext.Provider>;
}

export function PrintProfileHeader({document}:{document:PrintDocument}){
  const settings=printProfile(useContext(PrintSettingsContext),document);
  if(!(settings.print_brand||settings.print_registration||settings.business_phone||settings.business_address))return null;
  return <div className="hidden print:block"><DocumentBrand name="" settings={settings}/></div>;
}

export function PrintProfileFooter({document}:{document:PrintDocument}){
  const settings=printProfile(useContext(PrintSettingsContext),document);
  return <DocumentFooter settings={settings}/>;
}
