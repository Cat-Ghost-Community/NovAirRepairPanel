

import {PostgresCustomerProfile} from '@/components/pg-customer-profile';

const TYPE_FA: Record<string, string> = {
  mobile: "موبایل", laptop: "لپ‌تاپ", desktop: "دسکتاپ", tablet: "تبلت",
  console: "کنسول بازی", smartwatch: "ساعت هوشمند", printer: "پرینتر",
  network: "تجهیزات شبکه", other: "سایر",
};
const METHOD_FA: Record<string, string> = {
  cash: "نقدی", card: "کارتخوان", transfer: "کارت به کارت", credit: "نسیان",
  online: "درگاه آنلاین", cheque: "چک",
};

export const dynamic = "force-dynamic";

export default async function CustomerDetailPage({ params,searchParams }: { params: Promise<{ id: string }>;searchParams:Promise<Record<string,string|undefined>> }) {
  return <PostgresCustomerProfile id={Number((await params).id)} historyPage={Number((await searchParams).historyPage??1)}/>;

}
