"use client";

import {createContext,useContext,type ReactNode} from 'react';
import {DocumentBrand,DocumentSections} from './document-print';
import type {DocumentBlock} from '@/lib/document-template';
import {PRINT_DEFAULTS,printProfile,type PrintDocument,type PrintSettings} from '@/lib/print-settings';

const PrintSettingsContext=createContext<PrintSettings>(PRINT_DEFAULTS);

export function DocumentProfileProvider({settings,children}:{settings:PrintSettings;children:ReactNode}){
  return <PrintSettingsContext.Provider value={settings}>{children}</PrintSettingsContext.Provider>;
}

export function PrintProfileSections({document,blocks}:{document:PrintDocument;blocks:Partial<Record<DocumentBlock,ReactNode>>}){
  const settings=printProfile(useContext(PrintSettingsContext),document);
  const branded=Boolean(settings.print_logo||settings.print_brand||settings.print_registration||settings.business_phone||settings.business_address);
  return <DocumentSections kind={document} settings={settings} blocks={{
    ...blocks,header:branded?<><div className="hidden print:block"><DocumentBrand name="" settings={settings}/></div>{blocks.header}</>:blocks.header,
  }}/>;
}
