import type {Metadata} from 'next';
import '@fontsource-variable/estedad';
import './globals.css';
import {currentPrintSettings} from '@/lib/print-settings-server';
import {DocumentPrintStyles} from '@/components/document-print';
import {DocumentProfileProvider} from '@/components/document-profile';

import {headers} from 'next/headers';

export const metadata:Metadata={title:'تعمیرکار — سیستم مدیریت تعمیرگاه',description:'پلتفرم جامع مدیریت تعمیرگاه لوازم الکترونیکی'};
export const dynamic='force-dynamic';

export default async function RootLayout({children}:{children:React.ReactNode}){
 // Mark request rendering before runtime database initialization during build probes.
 await headers();
 const printSettings=await currentPrintSettings();

 return <html lang="fa" dir="rtl" className="--font-vazir h-full antialiased" suppressHydrationWarning><body className="min-h-full flex flex-col">
  <DocumentPrintStyles settings={printSettings}/>
  <a href="#main-content" className="sr-only focus:not-sr-only focus:absolute focus:top-2 focus:right-2 focus:z-[100] focus:rounded-lg focus:bg-brand-600 focus:px-3 focus:py-2 focus:text-white">پرش به محتوای اصلی</a>
  <DocumentProfileProvider settings={printSettings}>{children}</DocumentProfileProvider>
 </body></html>;
}
