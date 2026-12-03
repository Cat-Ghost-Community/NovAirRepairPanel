import {requirePageContext} from '@/lib/page-access';
import IntakeClient from './intake-client';

export default async function NewRepairPage() {
  const {session, scope} = await requirePageContext('/repairs/new');
  return <IntakeClient key={`${session.user.id}:${scope.branchId ?? 'all'}`}/>;
}
