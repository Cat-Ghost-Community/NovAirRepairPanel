import type {ReactNode} from 'react';
import {FeedbackProvider} from '@/components/feedback-provider';

export default function TrackingLayout({children}:{children:ReactNode}){
 return <FeedbackProvider>{children}</FeedbackProvider>;
}
