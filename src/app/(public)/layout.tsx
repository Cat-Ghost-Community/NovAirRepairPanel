import type {ReactNode} from 'react';
import {ThemeInitEffect} from '@/components/theme-init';

export default function PublicLayout({children}:{children:ReactNode}){
 return <ThemeInitEffect><main id="main-content" tabIndex={-1} className="public-shell">{children}</main></ThemeInitEffect>;
}
