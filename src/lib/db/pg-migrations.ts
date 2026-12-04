import {postgresRefundBankStatements,verifyPostgresRefundBankGuards} from './pg-refund-bank-guards';
import {postgresNotificationInboxStatements} from './pg-notification-inbox-migration';
import {postgresReliabilityStatements} from './pg-reliability-migration';
import {applyPostgresMultiRoles,postgresMultiRoleMigrationIdentity} from './pg-multi-role-guards';
import {postgresAuditFixStatements} from './pg-audit-fixes-migration';
import {postgresBooksStatements} from './pg-books-migration';
import {postgresBookPostingStatements} from './pg-book-posting-migration';
import {postgresBranchReferralStatements} from './pg-branch-referral-migration';
import {postgresLiveStatements} from './pg-live-migration';
import {postgresReferralAccessStatements} from './pg-referral-access-migration';
import {postgresRepairControlStatements} from './pg-repair-controls-migration';
import {postgresRepairCancellationStatements,verifyPostgresRepairCancellationGuards} from './pg-repair-cancellation-guards';
import {postgresFinancialSetupStatements,verifyPostgresFinancialSetupGuards} from './pg-financial-setup-guards';
import {postgresDeploymentStateStatements,verifyPostgresDeploymentStateGuards} from './pg-deployment-state';
import {postgresPhysicalReturnStatements,verifyPostgresPhysicalReturnGuards} from './pg-physical-return-guards';
import {postgresRecoveryJobStatements,verifyPostgresRecoveryJobGuards} from './pg-recovery-jobs-guards';
import {postgresServiceCreditStatements,verifyPostgresServiceCreditGuards} from './pg-service-credit-guards';
import {postgresSalesStatements,verifyPostgresSalesGuards} from './pg-sales-guards';
import {postgresRepairTransferStatements,verifyPostgresRepairTransferGuards} from './pg-repair-transfer-guards';
import {postgresRepairGroupStatements,verifyPostgresRepairGroupGuards} from './pg-repair-group-guards';
import {postgresRepairBillingStatements,verifyPostgresRepairBillingGuards} from './pg-repair-billing-guards';
import {postgresRepairDeliveryStatements,verifyPostgresRepairDeliveryGuards} from './pg-repair-delivery-guards';
import {postgresRepairAttachmentStatements,verifyPostgresRepairAttachmentGuards} from './pg-repair-attachment-guards';
import {postgresRepairItemStatements,verifyPostgresRepairItemGuards} from './pg-repair-item-guards';
import {postgresEstimateStatements,verifyPostgresEstimateGuards} from './pg-estimate-guards';
import {postgresManagedRepairStatements,verifyPostgresManagedRepairGuards} from './pg-managed-repair-guards';
import {postgresPayrollStatements,verifyPostgresPayrollGuards} from './pg-payroll-guards';
import {postgresReportBuilderStatements,verifyPostgresReportBuilderGuards} from './pg-report-builder-guards';
import {postgresSmsStatements,verifyPostgresSmsGuards} from './pg-sms-guards';
import {postgresInventoryThresholdStatements} from './pg-inventory-threshold-migration';
import {postgresRepairRoleStatements} from './pg-repair-role-migration';
import {postgresRepairCatalogStatements,verifyPostgresRepairCatalogGuards} from './pg-repair-catalog-guards';
import {postgresSupplierListStatements,verifyPostgresSupplierListGuards} from './pg-supplier-list-guards';
import {postgresInvoiceMetadataStatements,verifyPostgresInvoiceMetadataGuard} from './pg-invoice-metadata-migration';
import {postgresSerialStatements,verifyPostgresSerialGuards} from './pg-serial-guards';
import {postgresDailyReportStatements,verifyPostgresDailyReportGuards} from './pg-daily-report-guards';
import {postgresGrowthIndexStatements} from './pg-growth-indexes';
import {postgresRecoveryProvenanceStatements} from './pg-recovery-provenance';
import {postgresWorkspaceStatements,verifyPostgresWorkspaceGuards} from './pg-workspace-guards';
import {postgresWarrantyStatements,verifyPostgresWarrantyGuards} from './pg-warranty-guards';
import {createHash} from 'node:crypto';
import {postgresDeviceCatalogGuardStatement,postgresDeviceCatalogGuardChecksum,verifyPostgresDeviceCatalogGuard} from './pg-device-catalog-guards';
import type {PostgresDatabase} from './postgres';
import {installPostgresLedgerGuards,verifyPostgresLedgerGuards} from './postgres-ledger';
import {installPostgresOperationGuards,verifyPostgresOperationGuards} from './postgres-operations';
import { POSTGRES_BASELINE, POSTGRES_BASELINE_IDENTITY, postgresBaselineStatements, postgresFoundationFenceStatements, productionNamespace, productionSchemaCoverage } from './pg-production-schema';
import {installPostgresFinancialEventGuards,verifyPostgresFinancialEventGuards,postgresFinancialEventGuardChecksum} from './postgres-accounting-guards';
import {installPostgresInventoryGuards,verifyPostgresInventoryGuards,postgresInventoryGuardChecksum} from './postgres-inventory';
import {installPostgresCustomerFinanceGuards,postgresCustomerFinanceGuardChecksum} from './postgres-customer-finance-guards';
import {installPostgresCustomerCreditGuards,postgresCustomerCreditGuardChecksum} from './postgres-customer-credit';
import {installPostgresBankGuards,postgresBankGuardChecksum} from './postgres-bank-schema';
import {installPostgresExpenseGuards,postgresExpenseGuardStatements} from './pg-expenses';
import {installPostgresCheckGuards,postgresCheckGuardStatements} from './pg-checks';
import {installPostgresPurchasingGuards,postgresPurchasingGuardStatements} from './pg-purchasing';
import {postgresOperationalProfileStatements,postgresOperationalProfileChecksum} from './pg-operational-profiles';
import {postgresNotificationStatements,postgresNotificationChecksum} from './pg-notifications';
import {postgresDeviceSupportStatements,postgresDeviceSupportChecksum} from './pg-device-support';
import {postgresCustomerMergeStatements,postgresCustomerMergeChecksum} from './pg-customer-merge';
import {postgresChatGuardStatements,postgresChatGuardChecksum,verifyPostgresChatGuards} from './pg-chat-guards';
import {postgresChatNotificationProducerStatements,postgresChatNotificationProducerChecksum,verifyChatNotificationProducerGuards} from './pg-chat-notifications';
import {postgresAppointmentStatements,postgresAppointmentChecksum,verifyPostgresAppointmentGuards} from './pg-appointments';
import {postgresComplaintStatements,postgresComplaintChecksum,verifyPostgresComplaintGuards} from './pg-complaints';
import {postgresRepairIntakeStatements,postgresRepairIntakeChecksum,verifyPostgresRepairIntakeGuards} from './pg-repair-intake';
import {postgresInvoiceSourceIdentityStatements,postgresInvoiceSourceIdentityChecksum,verifyPostgresInvoiceSourceIdentityGuards} from './pg-invoice-source-identity';
import {postgresRepairWorkflowStatements,postgresRepairWorkflowChecksum,verifyPostgresRepairWorkflowGuards} from './pg-repair-workflow-guards';
import {postgresRepairNotesStatements,postgresRepairNotesChecksum,verifyPostgresRepairNotesGuards} from './pg-repair-notes-guards';

import {postgresRepairWorkStatements,postgresRepairWorkChecksum,verifyPostgresRepairWorkGuards} from './pg-repair-work-guards';
import {postgresExperienceStatements,postgresDeliveryEvidenceStatements} from './pg-experience-migration';
import {postgresApplicationParityStatements} from './pg-application-parity-migration';

const sha=(value:string)=>createHash('sha256').update(value).digest('hex');
const historyBody="BEGIN RAISE EXCEPTION 'Applied migration history is immutable' USING ERRCODE='23514'; END";
const names=['canonical_schema_baseline','native_guards_and_unported_write_fences','financial_source_policy_and_review_guards','financial_inventory_banking_purchasing_domains','operational_customer_device_supplier_profiles','operational_device_controls_customer_merge_internal_chat','operational_appointments_complaints_repair_intake'];
names.push('operational_repair_workflow_assignment_notes');
const checksums=[POSTGRES_BASELINE_IDENTITY,sha(postgresFoundationFenceStatements('repaid').join('\n')+'ledger-native-v1;operation-native-v1'),postgresFinancialEventGuardChecksum(),sha(JSON.stringify({nullable_purchase_customer_v1:true,inventory:postgresInventoryGuardChecksum(),finance:postgresCustomerFinanceGuardChecksum(),credit:postgresCustomerCreditGuardChecksum(),bank:postgresBankGuardChecksum(),expense:postgresExpenseGuardStatements('repaid'),cheque:postgresCheckGuardStatements('repaid'),purchasing:postgresPurchasingGuardStatements('repaid')}))];
checksums.push(sha(JSON.stringify({profiles:postgresOperationalProfileChecksum(),notifications:postgresNotificationChecksum()})));
checksums.push(sha(JSON.stringify({devices:postgresDeviceSupportChecksum(),merge:postgresCustomerMergeChecksum(),chat:postgresChatGuardChecksum(),chatNotifications:postgresChatNotificationProducerChecksum()})));
checksums.push(sha(JSON.stringify({appointments:postgresAppointmentChecksum(),complaints:postgresComplaintChecksum(),intake:postgresRepairIntakeChecksum(),invoiceSources:postgresInvoiceSourceIdentityChecksum()})));
checksums.push(sha(JSON.stringify({workflow:postgresRepairWorkflowChecksum(),notes:postgresRepairNotesChecksum()})));
names.push('operational_repair_technical_work_and_time');
checksums.push(postgresRepairWorkChecksum());
names.push('configurable_device_type_registry');
checksums.push(postgresDeviceCatalogGuardChecksum());
names.push('customer_titles_company_chat_and_notification_delivery');
checksums.push(sha(postgresExperienceStatements('repaid').join('\n')));
names.push('application_schema_parity_and_company_chat_assignment_router');
checksums.push(sha(postgresApplicationParityStatements('repaid').join('\n')));
names.push('warranty_commands_claims_and_archival_guards');
checksums.push(sha(postgresWarrantyStatements('repaid').join('\n')));
names.push('personal_workspace_commands_and_ownership_guards');
checksums.push(sha(postgresWorkspaceStatements('repaid').join('\n')));
names.push('notification_delivery_source_timestamp_evidence');
checksums.push(sha(postgresDeliveryEvidenceStatements('repaid').join('\n')));
names.push('preserve_offline_recovery_activation_provenance');
checksums.push(sha(postgresRecoveryProvenanceStatements('repaid').join('\n')));
names.push('repair_manager_assignment_authority_and_eligibility');
checksums.push(sha(postgresRepairRoleStatements('repaid').join('\n')));
names.push('purchase_history_and_durable_proof_access_paths');
checksums.push(sha(postgresGrowthIndexStatements('repaid').join('\n')));
names.push('native_repair_services_tariffs_templates_intake_catalogs');
checksums.push(sha(postgresRepairCatalogStatements('repaid').join('\n')));
names.push('native_supplier_purchase_planning_and_atomic_conversion');
checksums.push(sha(postgresSupplierListStatements('repaid').join('\n')));
names.push('audited_invoice_due_dates_with_final_source_immutability');
checksums.push(sha(postgresInvoiceMetadataStatements('repaid').join('\n')));
names.push('serialized_part_registration_and_physical_sale_provenance');
checksums.push(sha(postgresSerialStatements('repaid').join('\n')));
names.push('author_owned_daily_reports_and_immutable_signature_revisions');
checksums.push(sha(postgresDailyReportStatements('repaid').join('\n')));
names.push('exact_fractional_inventory_minimum_stock');
checksums.push(sha(postgresInventoryThresholdStatements('repaid').join('\n')));
names.push('native_sms_automation_exclusive_dispatch_and_delivery_evidence');
checksums.push(sha(postgresSmsStatements('repaid').join('\n')));
names.push('scoped_custom_reports_and_immutable_saved_definitions');
checksums.push(sha(postgresReportBuilderStatements('repaid').join('\n')));
names.push('native_payroll_evidence_independent_approvals_and_compensating_corrections');
checksums.push(sha(postgresPayrollStatements('repaid').join('\n')));
names.push('scoped_tracking_tokens_customer_delivery_signatures_and_postal_source_commands');
checksums.push(sha(postgresRepairDeliveryStatements('repaid').join('\n')));
names.push('immutable_private_repair_attachments_and_durable_upload_evidence');
checksums.push(sha(postgresRepairAttachmentStatements('repaid').join('\n')));
names.push('repair_cost_lines_exact_physical_issues_and_quote_removal_evidence');
checksums.push(sha(postgresRepairItemStatements('repaid').join('\n')));
names.push('immutable_estimate_quotes_customer_signature_decisions_and_native_source_linkage');
checksums.push(sha(postgresEstimateStatements('repaid').join('\n')));
names.push('managed_repair_referrals_independent_quote_approval_and_completed_work_evidence');
checksums.push(sha(postgresManagedRepairStatements('repaid').join('\n')));
names.push('completed_repair_billing_preserves_customer_approved_costs');
checksums.push(sha(postgresRepairBillingStatements('repaid').join('\n')));
names.push('atomic_multi_device_intake_and_documented_group_cash_evidence');
checksums.push(sha(postgresRepairGroupStatements('repaid').join('\n')));
names.push('native_pos_sale_sources_guest_settlement_and_exact_physical_issues');
checksums.push(sha(postgresSalesStatements('repaid').join('\n')));
names.push('legacy_transfer_consent_current_authority_and_immutable_referral_sources');
checksums.push(sha(postgresRepairTransferStatements('repaid').join('\n')));
names.push('service_credit_original_revenue_independent_approval_and_real_compensating_journals');
checksums.push(sha(postgresServiceCreditStatements('repaid').join('\n')));
names.push('durable_linux_recovery_requests_exclusive_worker_claims_and_uncertain_execution_review');
checksums.push(sha(postgresRecoveryJobStatements('repaid').join('\n')));
names.push('physical_returns_exact_source_quantities_carrying_values_and_controlled_financial_completion');
checksums.push(sha(postgresPhysicalReturnStatements('repaid').join('\n')));
names.push('owned_deployment_activation_provenance_and_concurrent_financial_cutover_admission');
checksums.push(sha(postgresDeploymentStateStatements('repaid').join('\n')));
names.push('independently_approved_financial_setup_with_bound_encrypted_restore_trials');
checksums.push(sha(postgresFinancialSetupStatements('repaid').join('\n')));
names.push('controlled_repair_cancellation_preserves_actual_costs_receipts_work_and_audits');
checksums.push(sha(postgresRepairCancellationStatements('repaid').join('\n')));
names.push('noncash_return_refunds_link_actual_bank_movements_without_duplicate_ledger_recognition');
checksums.push(sha(postgresRefundBankStatements('repaid').join('\n')));
names.push('notification_inbox_retained_read_history');
checksums.push(sha(postgresNotificationInboxStatements('repaid').join('\n')));
names.push('notification_delivery_leases_and_indexed_search');
checksums.push(sha(postgresReliabilityStatements('repaid').join('\n')));
names.push('account_role_memberships');
checksums.push(sha(postgresMultiRoleMigrationIdentity()));
names.push('multi_device_push_unicode_search_and_factor_rotation');
checksums.push(sha(postgresAuditFixStatements('repaid').join('\n')));
names.push('parallel_immutable_financial_books_and_historical_reconciliation');
checksums.push(sha(postgresBooksStatements('repaid').join('\n')));
names.push('authoritative_posting_and_sealed_journal_projection');
checksums.push(sha(postgresBookPostingStatements('repaid').join('\n')));
names.push('documented_inter_branch_repair_referrals');
checksums.push(sha(postgresBranchReferralStatements('repaid').join('\n')));
names.push('live_panel_and_required_managed_quality_control');
checksums.push(sha(postgresLiveStatements('repaid').join('\n')));
names.push('owner_controlled_branch_referral_access');
checksums.push(sha(postgresReferralAccessStatements('repaid').join('\n')));
names.push('repair_assignment_acceptance_timer_activity_and_cancellation_rank');
checksums.push(sha(postgresRepairControlStatements('repaid').join('\n')));
export const POSTGRES_SCHEMA_VERSION=53;
type Applied={version:number;name:string;checksum:string;schema_sha256:string};

export async function postgresSchemaEvidence(db:PostgresDatabase,schema:string){
 productionNamespace(schema);
 const results=[];
 results.push((await db.query(`SELECT c.relname,a.attname,format_type(a.atttypid,a.atttypmod) type,a.attnotnull,a.attidentity,pg_get_expr(d.adbin,d.adrelid) fallback
  FROM pg_attribute a JOIN pg_class c ON c.oid=a.attrelid JOIN pg_namespace n ON n.oid=c.relnamespace LEFT JOIN pg_attrdef d ON d.adrelid=a.attrelid AND d.adnum=a.attnum
  WHERE n.nspname=$1 AND c.relkind IN ('r','p') AND a.attnum>0 AND NOT a.attisdropped ORDER BY c.relname,a.attnum`,[schema])).rows);
 results.push((await db.query(`SELECT t.relname,k.conname,pg_get_constraintdef(k.oid) definition,k.convalidated FROM pg_constraint k JOIN pg_class t ON t.oid=k.conrelid JOIN pg_namespace n ON n.oid=t.relnamespace WHERE n.nspname=$1 ORDER BY t.relname,k.conname`,[schema])).rows);
 results.push((await db.query(`SELECT c.relname,pg_get_indexdef(c.oid) definition FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname=$1 AND c.relkind='i' ORDER BY c.relname`,[schema])).rows);
 results.push((await db.query(`SELECT c.relname,t.tgname,t.tgenabled,pg_get_triggerdef(t.oid) definition FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname=$1 AND NOT t.tgisinternal ORDER BY c.relname,t.tgname`,[schema])).rows);
 results.push((await db.query(`SELECT c.relname,pg_get_viewdef(c.oid,false) definition FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname=$1 AND c.relkind='v' ORDER BY c.relname`,[schema])).rows);
 results.push((await db.query(`SELECT p.proname,pg_get_function_identity_arguments(p.oid) arguments,pg_get_functiondef(p.oid) definition FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname=$1 ORDER BY p.proname,arguments`,[schema])).rows);
 results.push((await db.query(`SELECT c.relname,s.seqtypid::regtype::text type,s.seqstart::text,s.seqincrement::text,s.seqmax::text,s.seqmin::text,s.seqcache::text,s.seqcycle FROM pg_sequence s JOIN pg_class c ON c.oid=s.seqrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname=$1 ORDER BY c.relname`,[schema])).rows);
 return {digest:sha(JSON.stringify(results)),components:results};
}
async function schemaFingerprint(db:PostgresDatabase,schema:string){return (await postgresSchemaEvidence(db,schema)).digest;}
async function history(db:PostgresDatabase,schema:string){
 const q=productionNamespace(schema);
 return (await db.query<Applied>(`SELECT version,name,checksum,schema_sha256 FROM ${q}._repaid_migrations ORDER BY version`)).rows;
}
function checkHistory(rows:Applied[]){
 for(let index=0;index<rows.length;index++)if(rows[index].version!==index+1||rows[index].version>POSTGRES_SCHEMA_VERSION||rows[index].name!==names[index]||rows[index].checksum!==checksums[index])throw Error('PostgreSQL migration history/version/checksum differs from this application');
}

export class PostgresMigrationRequired extends Error {
 readonly code='POSTGRES_MIGRATION_REQUIRED';
 constructor(readonly installedVersion:number,readonly requiredVersion:number){
  super(`PostgreSQL schema is at migration ${installedVersion}. This release requires migration ${requiredVersion}. Run sudo repaid --smart-update on the managed Linux host.`);
 }
}

export async function inspectPostgresMigrationStatus(db:PostgresDatabase,schema:string){
 const rows=await history(db,schema);
 checkHistory(rows);
 return verifiedMigrationStatus(db,schema,rows);
}
async function verifiedMigrationStatus(db:PostgresDatabase,schema:string,rows:Applied[]){
 await verifyHistoryGuard(db,schema);
 const installed=rows.at(-1);
 if(!installed||installed.schema_sha256!==await schemaFingerprint(db,schema))throw Error('PostgreSQL schema drift detected');
 return {
  installed_version:installed.version,
  required_version:POSTGRES_SCHEMA_VERSION,
  pending_migrations:names.slice(installed.version).map((name,index)=>({version:installed.version+index+1,name})),
 };
}
export async function postgresCurrentSchemaCoverage(db:PostgresDatabase,schema:string){
 productionNamespace(schema);const baseline=productionSchemaCoverage(),names=(await db.query(`SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname=$1 AND c.relkind='r' ORDER BY c.relname`,[schema])).rows.map(row=>String(row.relname));
 const fences=(await db.query(`SELECT c.relname FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname=$1 AND t.tgname='repaid_unported_write' AND t.tgenabled IN ('O','A') AND c.relname=ANY($2::text[]) ORDER BY c.relname`,[schema,names])).rows.map(row=>String(row.relname));
 return {...baseline,foundation_fenced_tables:baseline.fenced_tables,fenced_tables:fences,unfenced_tables:names.filter(name=>!fences.includes(name)),application_wide_ready:false};
}
async function verifyHistoryGuard(db:PostgresDatabase,schema:string){
 const functions=await db.query(`SELECT p.prosrc,p.prosecdef,p.proconfig,p.prorettype::regtype::text result FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname=$1 AND p.proname='repaid_migration_history_guard'`,[schema]);
 const trigger=await db.query(`SELECT t.tgenabled,t.tgtype,t.tgnargs,t.tgqual IS NOT NULL conditional FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace JOIN pg_proc p ON p.oid=t.tgfoid JOIN pg_namespace f ON f.oid=p.pronamespace WHERE n.nspname=$1 AND c.relname='_repaid_migrations' AND t.tgname='repaid_migration_immutable' AND p.proname='repaid_migration_history_guard' AND f.nspname=$1`,[schema]);
 const fn=functions.rows[0],tg=trigger.rows[0];
 if(functions.rowCount!==1||!fn||fn.prosrc!==historyBody||fn.prosecdef||fn.result!=='trigger'||JSON.stringify(fn.proconfig)!==JSON.stringify(['search_path=pg_catalog'])||trigger.rowCount!==1||!tg||tg.tgenabled!=='O'||tg.tgtype!==58||tg.tgnargs!==0||tg.conditional)throw Error('PostgreSQL migration history protection is missing or altered');
}
async function bootstrapHistory(db:PostgresDatabase,schema:string){
 const q=productionNamespace(schema);
 const exists=(await db.query('SELECT 1 FROM pg_namespace WHERE nspname=$1',[schema])).rowCount;
 if(!exists)await db.query(`CREATE SCHEMA ${q}`);
 const registry=(await db.query(`SELECT 1 FROM information_schema.tables WHERE table_schema=$1 AND table_name='_repaid_migrations'`,[schema])).rowCount;
 if(!registry){
  const objects=await db.query('SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname=$1 LIMIT 1',[schema]);
  if(objects.rowCount)throw Error('Unmanaged populated PostgreSQL schema requires an explicit reviewed adoption migration');
  await db.query(`CREATE TABLE ${q}._repaid_migrations(version integer PRIMARY KEY CHECK(version>0),name text NOT NULL,checksum text NOT NULL CHECK(checksum~'^[a-f0-9]{64}$'),schema_sha256 text NOT NULL CHECK(schema_sha256~'^[a-f0-9]{64}$'),applied_at timestamptz NOT NULL DEFAULT clock_timestamp(),applied_by text NOT NULL DEFAULT current_user,execution_ms bigint NOT NULL CHECK(execution_ms>=0))`);
  await db.query(`CREATE FUNCTION ${q}.repaid_migration_history_guard() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $fn$${historyBody}$fn$`);
  await db.query(`CREATE TRIGGER repaid_migration_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON ${q}._repaid_migrations FOR EACH STATEMENT EXECUTE FUNCTION ${q}.repaid_migration_history_guard()`);
 }
 await verifyHistoryGuard(db,schema);
}
async function advanceIdentitySequences(db:PostgresDatabase,schema:string){
 const namespace=productionNamespace(schema);
 for(const table of POSTGRES_BASELINE.tables){
  const primary=table.columns.filter(c=>c.primary);
  if(primary.length!==1||primary[0].type!=='bigint')continue;
  const column=primary[0].name,relation=`${namespace}."${table.name}"`,sequence=`${namespace}."${table.name}_${column}_seq"`;
  const current=(await db.query(`SELECT last_value::text,is_called FROM ${sequence}`)).rows[0];
  const maximum=(await db.query(`SELECT MAX("${column}")::text maximum FROM ${relation}`)).rows[0]?.maximum as string|null;
  const last=BigInt(current.last_value),next=last+(current.is_called?BigInt(1):BigInt(0)),required=maximum==null?BigInt(1):BigInt(maximum)+BigInt(1);
  if(required>BigInt('9223372036854775807'))throw Error('Preserved identity exceeds PostgreSQL sequence capacity');
  // ALTER IDENTITY RESTART is transactional; setval() would survive rollback.
  if(required>next)await db.query(`ALTER TABLE ${relation} ALTER COLUMN "${column}" RESTART WITH ${required}`);
 }
}

/** Administrative operation only. No request handler invokes DDL. Advisory lock
 * and existing bounded PostgreSQL transaction own the complete upgrade. */
export async function applyPostgresMigrations(db:PostgresDatabase,schema:string,options:{targetVersion?:number}={}){
 const q=productionNamespace(schema),target=options.targetVersion??POSTGRES_SCHEMA_VERSION;
 if(!Number.isInteger(target)||target<1||target>POSTGRES_SCHEMA_VERSION)throw Error('Unsupported PostgreSQL schema target');
 return db.transaction(async()=>{
  await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,19204320))',[schema]);
  await bootstrapHistory(db,schema);const rows=await history(db,schema);checkHistory(rows);
  if(rows.length>target)throw Error('Migration downgrade is unsupported; retain data and use reviewed forward/compensating changes');
  if(rows.length&&rows.at(-1)!.schema_sha256!==await schemaFingerprint(db,schema))throw Error('PostgreSQL schema drift detected before migration');
  const applied:number[]=[];
  for(let version=rows.length+1;version<=target;version++){
   const started=Date.now();
   if(version===1)for(const statement of postgresBaselineStatements(schema))await db.query(statement);
   if(version===2){
    await advanceIdentitySequences(db,schema);
    await installPostgresLedgerGuards(db,schema);await installPostgresOperationGuards(db,schema);
    for(const statement of postgresFoundationFenceStatements(schema))await db.query(statement);
   }
   if(version===3)await installPostgresFinancialEventGuards(db,schema);
   if(version===4){
    // Supplier invoices have a supplier, not a fabricated customer0. Existing
    // stored sentinels remain untouched; customer invoices retain native checks.
    await db.query(`ALTER TABLE ${q}.invoices ALTER COLUMN customer_id DROP NOT NULL`);
    await db.query(`ALTER TABLE ${q}.payments ALTER COLUMN customer_id DROP NOT NULL`);
    await installPostgresInventoryGuards(db,schema);await installPostgresCustomerFinanceGuards(db,schema);await installPostgresCustomerCreditGuards(db,schema);
    for(const name of ['parts','inventory_locations','inventory_stock','inventory_movements','inventory_transfers'])await db.query(`DROP TRIGGER repaid_unported_write ON ${q}."${name}"`);
    await db.query(`DROP TRIGGER repaid_unported_write ON ${q}.notifications`);
    await db.query(`CREATE TRIGGER repaid_unported_write BEFORE UPDATE OR DELETE OR TRUNCATE ON ${q}.notifications FOR EACH STATEMENT EXECUTE FUNCTION ${q}.repaid_unported_write_fence()`);
    for(const name of ['customer_credit_operations','customer_credit_refunds'])await db.query(`DROP TRIGGER repaid_unported_write ON ${q}."${name}"`);
    for(const name of ['bank_accounts','bank_transactions'])await db.query(`DROP TRIGGER repaid_unported_write ON ${q}."${name}"`);
    await installPostgresBankGuards(db,schema);await installPostgresExpenseGuards(db,schema);await installPostgresCheckGuards(db,schema);await installPostgresPurchasingGuards(db,schema);
   }
   if(version===5)for(const statement of [...postgresOperationalProfileStatements(schema),...postgresNotificationStatements(schema)])await db.query(statement);
   if(version===6)for(const statement of [...postgresDeviceSupportStatements(schema),...postgresCustomerMergeStatements(schema),...postgresChatGuardStatements(schema),...postgresChatNotificationProducerStatements(schema)])await db.query(statement);
   if(version===7)for(const statement of [...postgresRepairIntakeStatements(schema),...postgresAppointmentStatements(schema),...postgresComplaintStatements(schema),...postgresInvoiceSourceIdentityStatements(schema)])await db.query(statement);
   if(version===8)for(const statement of [...postgresRepairWorkflowStatements(schema),...postgresRepairNotesStatements(schema)])await db.query(statement);
   if(version===9)for(const statement of postgresRepairWorkStatements(schema))await db.query(statement);
   if(version===10)await db.query(postgresDeviceCatalogGuardStatement(schema));
   if(version===11)for(const statement of postgresExperienceStatements(schema))await db.query(statement);
   if(version===12)for(const statement of postgresApplicationParityStatements(schema))await db.query(statement);
   if(version===13)for(const statement of postgresWarrantyStatements(schema))await db.query(statement);
   if(version===14)for(const statement of postgresWorkspaceStatements(schema))await db.query(statement);
   if(version===15)for(const statement of postgresDeliveryEvidenceStatements(schema))await db.query(statement);
   if(version===16)for(const statement of postgresRecoveryProvenanceStatements(schema))await db.query(statement);
   if(version===17)for(const statement of postgresRepairRoleStatements(schema))await db.query(statement);
   if(version===18)for(const statement of postgresGrowthIndexStatements(schema))await db.query(statement);
   if(version===19)for(const statement of postgresRepairCatalogStatements(schema))await db.query(statement);
    if(version===20)for(const statement of postgresSupplierListStatements(schema))await db.query(statement);
    if(version===21)for(const statement of postgresInvoiceMetadataStatements(schema))await db.query(statement);
    if(version===22)for(const statement of postgresSerialStatements(schema))await db.query(statement);
    if(version===23)for(const statement of postgresDailyReportStatements(schema))await db.query(statement);
    if(version===24)for(const statement of postgresInventoryThresholdStatements(schema))await db.query(statement);
    if(version===25)for(const statement of postgresSmsStatements(schema))await db.query(statement);
    if(version===26)for(const statement of postgresReportBuilderStatements(schema))await db.query(statement);
    if(version===27)for(const statement of postgresPayrollStatements(schema))await db.query(statement);
    if(version===28)for(const statement of postgresRepairDeliveryStatements(schema))await db.query(statement);
    if(version===29)for(const statement of postgresRepairAttachmentStatements(schema))await db.query(statement);
    if(version===30)for(const statement of postgresRepairItemStatements(schema))await db.query(statement);
    if(version===31)for(const statement of postgresEstimateStatements(schema))await db.query(statement);
    if(version===32)for(const statement of postgresManagedRepairStatements(schema))await db.query(statement);
    if(version===33)for(const statement of postgresRepairBillingStatements(schema))await db.query(statement);
    if(version===34)for(const statement of postgresRepairGroupStatements(schema))await db.query(statement);
    if(version===35)for(const statement of postgresSalesStatements(schema))await db.query(statement);
    if(version===36)for(const statement of postgresRepairTransferStatements(schema))await db.query(statement);
    if(version===37)for(const statement of postgresServiceCreditStatements(schema))await db.query(statement);
    if(version===38)for(const statement of postgresRecoveryJobStatements(schema))await db.query(statement);
    if(version===39)for(const statement of postgresPhysicalReturnStatements(schema))await db.query(statement);
   if(version===40)for(const statement of postgresDeploymentStateStatements(schema))await db.query(statement);
   if(version===41)for(const statement of postgresFinancialSetupStatements(schema))await db.query(statement);
   if(version===42)for(const statement of postgresRepairCancellationStatements(schema))await db.query(statement);
   if(version===43)for(const statement of postgresRefundBankStatements(schema))await db.query(statement);
   if(version===44)for(const statement of postgresNotificationInboxStatements(schema))await db.query(statement);
   if(version===45)for(const statement of postgresReliabilityStatements(schema))await db.query(statement);
   if(version===46)await applyPostgresMultiRoles(db,schema);
   if(version===47)for(const statement of postgresAuditFixStatements(schema))await db.query(statement);
   if(version===48){
    for(const statement of postgresBooksStatements(schema))await db.query(statement);
    if((await db.query(`SELECT 1 FROM ${q}.book_import_differences LIMIT 1`)).rowCount)throw Error('New financial books differ from posted legacy journals');
   }
   if(version===49)for(const statement of postgresBookPostingStatements(schema))await db.query(statement);
   if(version===50)for(const statement of postgresBranchReferralStatements(schema))await db.query(statement);
   if(version===51)for(const statement of postgresLiveStatements(schema))await db.query(statement);
   if(version===52)for(const statement of postgresReferralAccessStatements(schema))await db.query(statement);
   if(version===53)for(const statement of postgresRepairControlStatements(schema))await db.query(statement);
   const digest=await schemaFingerprint(db,schema);
   await db.query(`INSERT INTO ${q}._repaid_migrations(version,name,checksum,schema_sha256,execution_ms) VALUES($1,$2,$3,$4,$5)`,[version,names[version-1],checksums[version-1],digest,Date.now()-started]);applied.push(version);
  }
  if(target>=2){await verifyPostgresLedgerGuards(db,schema);await verifyPostgresOperationGuards(db,schema);}
  if(target>=3)await verifyPostgresFinancialEventGuards(db,schema);
  if(target>=4)await verifyPostgresInventoryGuards(db,schema);
  if(target>=6){await verifyPostgresChatGuards(db,schema);await verifyChatNotificationProducerGuards(db,schema);}
  if(target>=7){await verifyPostgresComplaintGuards(db,schema);await verifyPostgresRepairIntakeGuards(db,schema);await verifyPostgresAppointmentGuards(db,schema);await verifyPostgresInvoiceSourceIdentityGuards(db,schema);}
  if(target>=8){await verifyPostgresRepairWorkflowGuards(db,schema);await verifyPostgresRepairNotesGuards(db,schema);}
  if(target>=9)await verifyPostgresRepairWorkGuards(db,schema);
  if(target>=13)await verifyPostgresWarrantyGuards(db,schema);
  if(target>=14)await verifyPostgresWorkspaceGuards(db,schema);
  if(target>=19)await verifyPostgresRepairCatalogGuards(db,schema);
   if(target>=20)await verifyPostgresSupplierListGuards(db,schema);
   if(target>=21)await verifyPostgresInvoiceMetadataGuard(db,schema);
   if(target>=22)await verifyPostgresSerialGuards(db,schema);
   if(target>=23)await verifyPostgresDailyReportGuards(db,schema);
   if(target>=25)await verifyPostgresSmsGuards(db,schema);
   if(target>=26)await verifyPostgresReportBuilderGuards(db,schema);
   if(target>=27)await verifyPostgresPayrollGuards(db,schema);
   if(target>=28)await verifyPostgresRepairDeliveryGuards(db,schema);
   if(target>=29)await verifyPostgresRepairAttachmentGuards(db,schema);
   if(target>=30)await verifyPostgresRepairItemGuards(db,schema);
   if(target>=31)await verifyPostgresEstimateGuards(db,schema);
   if(target>=32)await verifyPostgresManagedRepairGuards(db,schema);
   if(target>=33)await verifyPostgresRepairBillingGuards(db,schema);
   if(target>=34)await verifyPostgresRepairGroupGuards(db,schema);
   if(target>=35)await verifyPostgresSalesGuards(db,schema);
   if(target>=36)await verifyPostgresRepairTransferGuards(db,schema);
   if(target>=37)await verifyPostgresServiceCreditGuards(db,schema);
   if(target>=38)await verifyPostgresRecoveryJobGuards(db,schema);
   if(target>=39)await verifyPostgresPhysicalReturnGuards(db,schema);
   if(target>=40)await verifyPostgresDeploymentStateGuards(db,schema);
   if(target>=41)await verifyPostgresFinancialSetupGuards(db,schema);
   if(target>=42)await verifyPostgresRepairCancellationGuards(db,schema);
   if(target>=43)await verifyPostgresRefundBankGuards(db,schema);
  if(target>=10)await verifyPostgresDeviceCatalogGuard(db,schema);
  return {schema,version:target,applied,replayed:applied.length===0,application_wide_ready:false,coverage:await postgresCurrentSchemaCoverage(db,schema)};
 });
}

/** No DDL, no fallback and no guessed migration status. A site integration may
 * start only after independently applied current migrations verify. */
export async function verifyPostgresMigrations(db:PostgresDatabase,schema:string){
 productionNamespace(schema);const rows=await history(db,schema);checkHistory(rows);
 if(rows.length!==POSTGRES_SCHEMA_VERSION){
  const status=await verifiedMigrationStatus(db,schema,rows);
  throw new PostgresMigrationRequired(status.installed_version,status.required_version);
 }
 await verifyHistoryGuard(db,schema);
 if(rows.at(-1)!.schema_sha256!==await schemaFingerprint(db,schema))throw Error('PostgreSQL schema drift detected');
 await verifyPostgresLedgerGuards(db,schema);await verifyPostgresOperationGuards(db,schema);
 await verifyPostgresFinancialEventGuards(db,schema);
 await verifyPostgresInventoryGuards(db,schema);
 await verifyPostgresChatGuards(db,schema);await verifyChatNotificationProducerGuards(db,schema);
 await verifyPostgresComplaintGuards(db,schema);await verifyPostgresRepairIntakeGuards(db,schema);await verifyPostgresAppointmentGuards(db,schema);await verifyPostgresInvoiceSourceIdentityGuards(db,schema);
 await verifyPostgresRepairWorkflowGuards(db,schema);await verifyPostgresRepairNotesGuards(db,schema);
 await verifyPostgresRepairWorkGuards(db,schema);
 await verifyPostgresWarrantyGuards(db,schema);
 await verifyPostgresWorkspaceGuards(db,schema);
 await verifyPostgresDeviceCatalogGuard(db,schema);
 await verifyPostgresRepairCatalogGuards(db,schema);
  await verifyPostgresSupplierListGuards(db,schema);
  await verifyPostgresInvoiceMetadataGuard(db,schema);
  await verifyPostgresSerialGuards(db,schema);
  await verifyPostgresDailyReportGuards(db,schema);
 await verifyPostgresSmsGuards(db,schema);
 await verifyPostgresReportBuilderGuards(db,schema);
 await verifyPostgresPayrollGuards(db,schema);
 await verifyPostgresRepairDeliveryGuards(db,schema);
 await verifyPostgresRepairAttachmentGuards(db,schema);
 await verifyPostgresRepairItemGuards(db,schema);
 await verifyPostgresEstimateGuards(db,schema);
 await verifyPostgresManagedRepairGuards(db,schema);
 await verifyPostgresRepairBillingGuards(db,schema);
 await verifyPostgresRepairGroupGuards(db,schema);
 await verifyPostgresSalesGuards(db,schema);
 await verifyPostgresRepairTransferGuards(db,schema);
 await verifyPostgresServiceCreditGuards(db,schema);
 await verifyPostgresRecoveryJobGuards(db,schema);
 await verifyPostgresPhysicalReturnGuards(db,schema);await verifyPostgresDeploymentStateGuards(db,schema);await verifyPostgresFinancialSetupGuards(db,schema);await verifyPostgresRepairCancellationGuards(db,schema);await verifyPostgresRefundBankGuards(db,schema);
 return {verified:true,schema,version:POSTGRES_SCHEMA_VERSION,application_wide_ready:false};
}
