'use client';
import type {ComponentProps} from 'react';
import {Shell} from './shell';
import {FeedbackProvider} from './feedback-provider';
import {setCurrencyUnit,type CurrencyUnit} from '@/lib/format';

export function PanelShell({currencyUnit,...props}:ComponentProps<typeof Shell>&{currencyUnit:CurrencyUnit}){
 // Existing money controls share this formatter. Initialize it before the
 // first child render, including hydration; an effect would run too late.
 setCurrencyUnit(currencyUnit);
 return <FeedbackProvider><Shell {...props}/></FeedbackProvider>;
}
