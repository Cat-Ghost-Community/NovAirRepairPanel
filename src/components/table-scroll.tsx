import type {ReactNode} from 'react';
/** Native tables retain all columns; narrow screens scroll this region, not the page. */
export function TableScroll({children,label}:{children:ReactNode;label:string}){
 return <div className="table-scroll" role="region" aria-label={label} tabIndex={0}>{children}</div>;
}
