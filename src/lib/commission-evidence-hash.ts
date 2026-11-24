import {createHash} from 'node:crypto';
export function commissionEvidenceHash(run:Record<string,unknown>,refunds:Record<string,unknown>[],credits:Record<string,unknown>[]){
 const stable={id:run.id,user_id:run.user_id,base_salary:run.base_salary,earned_commission:run.earned_commission,deductions:run.deductions,net_payable:run.net_payable,
  source_ticket_id:run.source_ticket_id,branch_id:run.branch_id,ticket_status:run.ticket_status,refunds,...(credits.length?{credits}:{})};
 return createHash('sha256').update(JSON.stringify(stable)).digest('hex');
}
