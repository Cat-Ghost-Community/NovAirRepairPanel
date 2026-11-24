import {it} from 'node:test';
import assert from 'node:assert/strict';
import {postgresUserFields} from '../src/lib/db/pg-team';
import {PERM_CATALOG,PERM_TEMPLATES} from '../src/lib/permission-catalog';

it('validates repair manager accounts and normalizes email and mobile without returning password in update fields',()=>{
 const result=postgresUserFields({name:' Manager ',email:'MANAGER@EXAMPLE.INVALID',role:'repair_manager',branch_id:'2',phone:'۹۱۲۳۴۵۶۷۸۹',password:'private-fixture-password'},true);
 assert.equal(result.fields.name,'Manager');assert.equal(result.fields.email,'manager@example.invalid');assert.equal(result.fields.phone,'09123456789');assert.equal(result.fields.branch_id,2);assert.equal(result.fields.role,'repair_manager');assert.equal(result.fields.password_hash,undefined);assert.equal(result.fields.password,undefined);
});
it('rejects malformed privileged account inputs rather than coercing active flags or accepting unknown roles',()=>{
 for(const body of [{is_active:'false'},{role:'root'},{branch_id:'0'},{avatar_color:'url(private)'},{phone:'123'},{password:'short'},{password:'a'.repeat(1025)},{name:'\0'},{}])assert.throws(()=>postgresUserFields(body));
});
it('preserves distinct settings and team management permissions and repair-manager template',()=>{
 const keys=new Set(PERM_CATALOG.flatMap(group=>group.perms.map(permission=>permission.key)));assert.ok(keys.has('settings.edit'));assert.ok(keys.has('team.manage'));assert.ok(PERM_TEMPLATES.repair_manager.perms.includes('repairs.assign'));assert.ok(!PERM_TEMPLATES.repair_manager.perms.includes('*'));
});
