'use client';
import type {ComponentProps} from 'react';
import {Shell} from './shell';
import {FeedbackProvider} from './feedback-provider';

export function PanelShell(props:ComponentProps<typeof Shell>){
 return <FeedbackProvider><Shell {...props}/></FeedbackProvider>;
}
