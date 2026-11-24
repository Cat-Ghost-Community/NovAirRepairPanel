import {hasPerm} from './perms-shared';
export function payrollManagerAllowed(permissions:string[]){
 if(['!*','!payroll.*','!payroll.manage'].some(permission=>permissions.includes(permission)))return false;
 return hasPerm(permissions,'payroll.manage')||(hasPerm(permissions,'team.manage')&&hasPerm(permissions,'finance.manage'));
}
