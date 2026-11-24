import { redirect } from 'next/navigation';
import { requirePageAccess } from '@/lib/page-access';
export const dynamic='force-dynamic';
export default async function BulkRepairsPage(){await requirePageAccess('/repairs/bulk');redirect('/repairs/new');}
