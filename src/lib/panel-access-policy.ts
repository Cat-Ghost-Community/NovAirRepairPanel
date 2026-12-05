import {panelSections,sectionDecisions,type SectionDecision,type SectionRules} from './page-permissions';

export type SectionPolicy={version:number;rules:SectionRules};
const precedence=['block','allow','hide'] as const;
export const panelRoleKey=(role:string)=>'panel_access:role:'+role;
export const panelUserKey=(id:number)=>'panel_access:user:'+id;

export function validSectionRules(input:unknown):input is SectionRules {
 return !!input&&typeof input==='object'&&!Array.isArray(input)&&Object.entries(input).every(
  ([path,decision])=>panelSections.includes(path)&&sectionDecisions.some(value=>value===decision)
 );
}

export function readSectionPolicy(value:unknown):SectionPolicy {
 if(value==null)return {version:0,rules:{}};
 const data=JSON.parse(String(value)) as SectionPolicy;
 if(!data||!Number.isSafeInteger(data.version)||data.version<1||!data.rules||typeof data.rules!=='object'||Array.isArray(data.rules))
  throw Error('Invalid stored panel section policy');
 // A release can remove sidebar destinations that older policy rows reference.
 const rules=Object.fromEntries(Object.entries(data.rules).filter(([path])=>panelSections.includes(path)));
 if(!validSectionRules(rules))throw Error('Invalid stored panel section policy');
 return {version:data.version,rules};
}

export function resolveSectionRules(roles:SectionRules[],personal:SectionRules) {
 const result:{section:string;decision:SectionDecision;grantView:boolean}[]=[];
 for(const section of panelSections){
  const roleDecision=precedence.find(value=>roles.some(role=>role[section]===value));
  const decision=personal[section]??roleDecision;
  if(decision)result.push({section,decision,grantView:decision==='allow'||decision==='hide'&&roleDecision==='allow'});
 }
 return result;
}
