import {redirect} from 'next/navigation';
import {requirePageContext} from '@/lib/page-access';
import {preferredPanelRoute} from '@/lib/page-permissions';

export default async function HomePage(){
 const {permissions}=await requirePageContext('/');
 const target=preferredPanelRoute(permissions,'/workspace');
 if(target)redirect(target);
 return <section className="card card-pad m-4 sm:m-6">
  <h1 className="page-title">هیچ بخشی در منوی شما فعال نیست</h1>
  <p className="page-sub">برای بررسی دسترسی‌ها با مالک کسب‌وکار تماس بگیرید.</p>
 </section>;
}
