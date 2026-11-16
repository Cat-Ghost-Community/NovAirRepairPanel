'use client';
import type {ReactNode} from 'react';
import {Toaster} from 'sonner';
import {ToastProvider} from './ui';

export function FeedbackProvider({children}:{children:ReactNode}){
 return <ToastProvider>{children}<Toaster position="bottom-right" dir="rtl" richColors closeButton/></ToastProvider>;
}
