import { DropWfmTechnicianBusinessOverrides1748566800000 } from './041_drop_wfm_technician_business_overrides';
import { CreateWfmOperationalEventualities1748653200042 } from './042_create_wfm_operational_eventualities';
import { AddOrganizationSiteContactFields1748698800043 } from './043_add_organization_site_contact_fields';
import { AddOperationalResourceToUsers1749733200044 } from './044_add_operational_resource_to_users';
import { CreateTasksModule0450000000000 } from './045_create_tasks_module';
import { CreateExecutionOrdersModule0460000000000 } from './046_create_execution_orders_module';
import { CreateInventoryScmModule0470000000000 } from './047_create_inventory_scm_module';
import { HardenInventoryWriteOffStatus0480000000000 } from './048_harden_inventory_write_off_status';
import { RefineInventoryPurchasingWorkspace0490000000000 } from './049_refine_inventory_purchasing_workspace';
import { ExtendGoodsReceiptStatusForPurchasing0500000000000 } from './050_extend_goods_receipt_status_for_purchasing';
import { ExpandInventoryItemMasterCatalog0510000000000 } from './051_expand_inventory_item_master_catalog';
import { CreateInventoryCategories0520000000000 } from './052_create_inventory_categories';
import { AddCategoryCodePrefix0530000000000 } from './053_add_category_code_prefix';
import { RepairCategoryCodePrefixLegible0540000000000 } from './054_repair_category_code_prefix_legible';
import { ShortenCategoryCodePrefix0550000000000 } from './055_shorten_category_code_prefix';
import { ExecutionOrderTraceabilityRefs0560000000000 } from './056_execution_order_traceability_refs';
import { CreateStockIssues0570000000000 } from './057_create_stock_issues';
import { AddCounterPurchaseOrigin0580000000000 } from './058_add_counter_purchase_origin';
import { CreatePurchaseRfq0590000000000 } from './059_create_purchase_rfq';
import { LinkSupplierQuotesToRfq0600000000000 } from './060_link_supplier_quotes_to_rfq';
import { AddPurchaseRfqActorRefs0610000000000 } from './061_add_purchase_rfq_actor_refs';
import { AddRfqInvitationInvitedBy0620000000000 } from './062_add_rfq_invitation_invited_by';
import { DropLegacyAdditionalProducts0630000000000 } from './063_drop_legacy_additional_products';
import { CreateSupplierProfiles0640000000000 } from './064_create_supplier_profiles';
import { AddPartyAddressFields0650000000000 } from './065_add_party_address_fields';
import { AddPartyCityDepartment0660000000000 } from './066_add_party_city_department';
import { AddPurchaseRequestResolution0670000000000 } from './067_add_purchase_request_resolution';
import { AddPurchaseOrderResolution0680000000000 } from './068_add_purchase_order_resolution';
import { CreateSupplierQuoteLines0690000000000 } from './069_create_supplier_quote_lines';
import { AddSupplierQuoteShippingCost0700000000000 } from './070_add_supplier_quote_shipping_cost';
import { CreateStockCounts0710000000000 } from './071_create_stock_counts';
import { ReconcileStockReservations0720000000000 } from './072_reconcile_stock_reservations';
import { AddStockBalanceReservationCheck0730000000000 } from './073_add_stock_balance_reservation_check';
import { RedactLeakedTemporaryPasswords0740000000000 } from './074_redact_leaked_temporary_passwords';
import { EnforceAuditImmutability0750000000000 } from './075_enforce_audit_immutability';
import { AddPasswordResetTokenExpiresAt0760000000000 } from './076_add_password_reset_token_expires_at';
import { RedactResidualAuditPii0770000000000 } from './077_redact_residual_audit_pii';
import { RedactAuditPiiSuffixGap0780000000000 } from './078_redact_audit_pii_suffix_gap';
import { AddInventoryItemAverageCost0800000000000 } from './080_add_inventory_item_average_cost';
import { LinkAssetLifecycleAndLoanIdempotency0810000000000 } from './081_link_asset_lifecycle_and_loan_idempotency';
import { ExtendInventoryWriteOffsPayload0820000000000 } from './082_extend_inventory_write_offs_payload';
import { AlignUsersEntityDdl0830000000000 } from './083_align_users_entity_ddl';
import { UsersSearchTrgmIndexes0840000000000 } from './084_users_search_trgm_indexes';
import { NarrowUsersRoleToTenantDomain0850000000000 } from './085_narrow_users_role_to_tenant_domain';
import { TaxRulesClassificationNullable0860000000000 } from './086_tax_rules_classification_nullable';
import { AddExpedienteDocumentNumberHash0870000000000 } from './087_add_expediente_document_number_hash';
import { BackfillExpedienteDocumentNumberHash0880000000000 } from './088_backfill_expediente_document_number_hash';
import { PaginationOrderingIndexes0890000000000 } from './089_pagination_ordering_indexes';
import { ExecutionOrderContractReliability0900000000000 } from './090_execution_order_contract_reliability';
import { ExecutionOrderScheduleUnique0910000000000 } from './091_execution_order_schedule_unique';
import { SeedExecutionOrderPermissions0920000000000 } from './092_seed_execution_order_permissions';
import { ExtendVisitRequestStatusAndOutboxOccurredAt0930000000000 } from './093_extend_visit_request_status_and_outbox_occurred_at';
import { TemplateVersioningAndClosureGate0940000000000 } from './094_template_versioning_and_closure_gate';
import { CreateExecutionOrderEvidenceUploadIntents0950000000000 } from './095_create_execution_order_evidence_upload_intents';
import { AddExecutionOrderEvidenceCapturedAt0960000000000 } from './096_add_execution_order_evidence_captured_at';
import { ExecutionOrderItemUsageIntegerQuantity0970000000000 } from './097_execution_order_item_usage_integer_quantity';
import { ExecutionOrderServerScope0980000000000 } from './098_execution_order_server_scope';
import { ExtendEvidenceUploadIntentStatus0990000000000 } from './099_extend_evidence_upload_intent_status';
import { LinkExecutionOrderEvidenceIdempotency1000000000000 } from './100_link_execution_order_evidence_idempotency';
import { AlignExecutionOrderEvidenceIntentRetention1010000000000 } from './101_align_execution_order_evidence_intent_retention';
import { AddVisitRequestRetryCount102 } from './102_add_visit_request_retry_count';
import { CreateNonRealizationCauses103 } from './103_create_non_realization_causes';
import { AddNonRealizationFieldsToScheduleEvents104 } from './104_add_non_realization_fields_to_schedule_events';
import { AddVisitRequestAdditionalReason105 } from './105_add_visit_request_additional_reason';
import { AddScheduleEventReviewNotes106 } from './106_add_schedule_event_review_notes';
import { AddScheduleEventStatusExpired107 } from './107_add_schedule_event_status_expired';
import { AddPiiHmacColumns1080000000000 } from './108_add_pii_hmac_columns';
import { DropPiiSha256HashColumns1090000000000 } from './109_drop_pii_sha256_hash_columns';
import { RedactAuditPiiCoordsAndFreeText1100000000000 } from './110_redact_audit_pii_coords_and_free_text';
import { HardenAuditMaintenanceGuard1110000000000 } from './111_harden_audit_maintenance_guard';
import { SeedOperationsTasksPermissions1120000000000 } from './112_seed_operations_tasks_permissions';
import { HardenCommercialConstraints1130000000000 } from './113_harden_commercial_constraints';
import { BackfillTaxRuleApplications1140000000000 } from './114_backfill_tax_rule_applications';
import { SeedDefaultIvaTaxRules1150000000000 } from './115_seed_default_iva_tax_rules';
import { AddCustomerSegmentToExpedienteRecords1160000000000 } from './116_add_customer_segment_to_expediente_records';
import { RepairOrganizationCompanyBusinessHoursSeed1170000000000 } from './117_repair_organization_company_business_hours_seed';
import { SeedDefaultExecutionOrderTemplates1180000000000 } from './118_seed_default_execution_order_templates';
import { SeedMod00AccessV21190000000000 } from './119_seed_mod00_access_v2_convergencia_rbac';
import { RemapMod00AccessV1ToV21200000000000 } from './120_remap_mod00_access_v1_lockout';
import { HardenMod00AccessV1RemapProvenance12100000000000 } from './121_harden_mod00_access_v1_remap_provenance';
import { NormalizeUomToCanonicalCatalog12200000000000 } from './122_normalize_uom_to_canonical_catalog';
import { AddInventoryItemBarcode1230000000000 } from './123_add_inventory_item_barcode';
import { AddSupplierQuoteTaxes1240000000000 } from './124_add_supplier_quote_taxes';
import { AddSupplierQuoteShippingArrangement1250000000000 } from './125_add_supplier_quote_shipping_arrangement';
import { CreateStockIssueLineSerials1260000000000 } from './126_create_stock_issue_line_serials';
import { AddStockMovementTaxes1270000000000 } from './127_add_stock_movement_taxes';
import { HardenPurchaseRequestLineAwards1280000000000 } from './128_harden_purchase_request_line_awards';
import { AddSerializedAssetLot1290000000000 } from './129_add_serialized_asset_lot';
import { ExecutionOrdersListOrdering1300000000000 } from './130_execution_orders_list_ordering';
import { PublishInstalacionEstandarV2131000000000 } from './131_publish_instalacion_estandar_v2';
import { CreateExecutionOrderStatusTransitions1320000000000 } from './132_create_execution_order_status_transitions';
import { AddExecutionOrderTransitionCorrectionOf1330000000000 } from './133_add_execution_order_transition_correction_of';
import { AnonymizeExecutionOrderTransitionRetention1340000000000 } from './134_anonymize_execution_order_transition_retention';
import { ExecutionOrderOriginIdentity1350000000000 } from './135_execution_order_origin_identity';
import { ExecutionOrderAnnulmentFlag1360000000000 } from './136_execution_order_annulment_flag';
import { ExecutionOrderItemUsageRequirementKey1370000000000 } from './137_execution_order_item_usage_requirement_key';
import { ExecutionOrderInventoryRequestRecovery1380000000000 } from './138_execution_order_inventory_request_recovery';
import { InventoryExecutionRequestReceipts1390000000000 } from './139_inventory_execution_request_receipts';
import { ExecutionOrderItemUsageReversals1400000000000 } from './140_execution_order_item_usage_reversals';
import { InventoryExecutionRequestReversalReceipts1410000000000 } from './141_inventory_execution_request_reversal_receipts';
import { ExpandInventoryBaseCostPrecision1420000000000 } from './142_expand_inventory_base_cost_precision';
import { AddSubscriberPartyPiiHmac1430000000000 } from './143_subscriber_party_pii_hmac';
import { VatServicePoint1440000000000 } from './144_vat_service_point';
import { ContractStratumEvidenceUnique1450000000000 } from './145_contract_stratum_evidence_unique';
import { PrivacyModule1460000000000 } from './146_privacy_module';
import { SeedPrivacyPermissions1470000000000 } from './147_seed_privacy_permissions';
import { SubscriberContactNullable1480000000000 } from './148_subscriber_contact_nullable';
import { PrivacyErasureRecord1490000000000 } from './149_privacy_erasure_record';
import { TitularAnonymizationMarker1500000000000 } from './150_titular_anonymization_marker';
import { SeedBlockedDataPermission1510000000000 } from './151_seed_blocked_data_permission';
import { WorkOrderSourceContextTasks1520000000000 } from './152_work_order_source_context_tasks';
import { SubscriberVatResponsibility1530000000000 } from './153_subscriber_vat_responsibility';
import { SubscriberLegalRepresentativeParty1540000000000 } from './154_subscriber_legal_representative_party';
import { FiscalDocumentEncryption1550000000000 } from './155_fiscal_document_encryption';
import { SubscriberExpedienteForeignKey1560000000000 } from './156_subscriber_expediente_fk';
import { SubscriberFiscalCompleteness1570000000000 } from './157_subscriber_fiscal_completeness';
import { CreateCrmLifecycleChanges1580000000000 } from './158_crm_lifecycle_changes';
import { AddSubscriberSupportLookupIndexes1590000000000 } from './159_subscriber_support_lookup_indexes';
import { CreateNetworkCatalog1600000000000 } from './160_network_catalog';
import { CreateNetworkProvisioning1610000000000 } from './161_network_provisioning';
import { SeedNetworkPermissions1620000000000 } from './162_seed_network_permissions';
import { PublishInstalacionV3163000000000 } from './163_publish_instalacion_estandar_v3';
import { EnsureProvisioningRequirement1640000000000 } from './164_ensure_provisioning_requirement';
import { CreateRouterInterfacesAndIpv4Addresses1650000000000 } from './165_router_interfaces_and_ipv4_addresses';
import { PrivacyLegalFormatsAndPurposes1660000000000 } from './166_privacy_legal_formats_and_purposes';
import { CreateCrmBillingCycles1670000000000 } from './167_crm_billing_cycles';
import { CrmContractAliasReadable1680000000000 } from './168_crm_contract_alias_readable';
import { PreventAnonymizedCrmMutations1690000000000 } from './169_prevent_anonymized_crm_mutations';
import { ContractRetentionClock1700000000170 } from './170_contract_retention_clock';
import { ContractTerminalInsertGuard1710000000171 } from './171_contract_terminal_insert_guard';
import { PrivacyDenunciaOperador1720000000172 } from './172_privacy_denuncia_operador';
import { BillingCore1730000000173 } from './173_billing_core';
import { SeedBillingPermissions1740000000174 } from './174_seed_billing_permissions';
import { BillingContractPriceBackfill1750000000175 } from './175_billing_contract_price_backfill';
import { SubscriberDocumentNullWhenAnonymized1760000000176 } from './176_subscriber_document_null_when_anonymized';
import { PrivacyPqrRetentionAndNullStratum1770000000177 } from './177_privacy_pqr_retention_and_null_stratum';
import { PrivacyErasureMonotonicLog1780000000178 } from './178_privacy_erasure_monotonic_log';
import { RetentionExpiryLedger1790000000179 } from './179_retention_expiry_ledger';
import { SubscriberNote1800000000180 } from './180_subscriber_note';
import { SubscriberNoteGuard1810000000181 } from './181_subscriber_note_guard';
import { SeedSubscriberDocumentPermission1820000000182 } from './182_seed_subscriber_document_permission';
import { ContractPermanence1830000000183 } from './183_contract_permanence';
import { OperatorContractProfile1840000000184 } from './184_operator_contract_profile';
import { LegalTextContractTemplate1850000000185 } from './185_legal_text_contract_template';
import { ContractDocumentGenerations1860000000186 } from './186_contract_document_generations';
import { ContractPendingSignatureNotify1870000000187 } from './187_contract_pending_signature_notify';
import { ContractSignatures1880000000188 } from './188_contract_signatures';
import { ContractSignatureCopyEmail1890000000189 } from './189_contract_signature_copy_email';
import { ContractTemplateContentHash1900000000190 } from './190_contract_template_content_hash';
import { InstallationFeeUnified1910000000191 } from './191_installation_fee_unified';
import { ContractAutoCreationFromExpediente1920000000192 } from './192_contract_auto_creation_from_expediente';
import { BillingLineKindInstallation1930000000193 } from './193_billing_line_kind_installation';
import { MigrationImportTables1940000000194 } from './194_migration_import_tables';
import { SubscriberTags1950000000195 } from './195_subscriber_tags';
import { ImportExternalIdsCrmSupport1960000000196 } from './196_import_external_ids_crm_support';
import { BillingImportedDocuments1970000000197 } from './197_billing_imported_documents';
import { SeedMigrationImportPermission1980000000198 } from './198_seed_migration_import_permission';
import { ImportPromotionAndSubscriberDocuments1990000000199 } from './199_import_promotion_and_subscriber_documents';
import { ImportedDebtCollectible2000000000200 } from './200_imported_debt_collectible';
import { CatalogItemVatTreatment2010000000201 } from './201_catalog_item_vat_treatment';
import { BillingAdditionalLines2020000000202 } from './202_billing_additional_lines';
import { BillingCourtesies2030000000203 } from './203_billing_courtesies';
import { SeedBillingCourtesiesPermission2040000000204 } from './204_seed_billing_courtesies_permission';
import { BillingInstallationBreakdowns2050000000205 } from './205_billing_installation_breakdowns';
import { BillingPaymentWithholdings2060000000206 } from './206_billing_payment_withholdings';
import { BillingReceiptsAndAllocationReversalReason2070000000207 } from './207_billing_receipts_and_allocation_reversal_reason';
import { BillingEmailLog2080000000208 } from './208_billing_email_log';
import { BillingReceiptAndUnlinkGuards2090000000209 } from './209_billing_receipt_and_unlink_guards';
import { MigrationMappingKindTitular2100000000210 } from './210_migration_mapping_kind_titular';
import { MigrationUispUsers2110000000211 } from './211_migration_uisp_users';
import { TicketCommentAttachments2120000000212 } from './212_ticket_comment_attachments';
import { AssetLoansSubscriberIndex2130000000213 } from './213_asset_loans_subscriber_index';
import { AddExecutionOrderClosedTimelineEvent2140000000214 } from './214_add_execution_order_closed_timeline_event';
import { RestoreVisitTicketLinks2150000000215 } from './215_restore_visit_ticket_links';
import { ResolveInstallationTicketsWithExecutedOrder2160000000216 } from './216_resolve_installation_tickets_with_executed_order';
import { RewordInstallationTicketDescription2170000000217 } from './217_reword_installation_ticket_description';
import { AddUserMfaLastUsedStep2180000000218 } from './218_add_user_mfa_last_used_step';
import { AddRefreshTokenFamilyStartedAt2190000000219 } from './219_add_refresh_token_family_started_at';
import { TicketHistoryImportAndCustomerComments2200000000220 } from './220_ticket_history_import_and_customer_comments';
import { SubscriberNoteImportColumns2210000000221 } from './221_subscriber_note_import_columns';
import { WorkOrderImportColumns2220000000222 } from './222_work_order_import_columns';
import { PqrCun2230000000223 } from './223_pqr_cun';
import { PqrReceivedAt2240000000224 } from './224_pqr_received_at';
import { AccessPersonalDataPurpose2250000000225 } from './225_access_personal_data_purpose';
import { AccessAdminOnlyPermissions2260000000226 } from './226_access_admin_only_permissions';
import { AccessStandardTemplateRole2270000000227 } from './227_access_standard_template_role';
import { AccessSubscriberKeysSplit2280000000228 } from './228_access_subscriber_keys_split';
import { MigrationUispUsersSinDatosName2290000000229 } from './229_migration_uisp_users_sin_datos_name';
import { AccessOla2KeysSuspensions2300000000230 } from './230_access_ola2_keys_suspensions';
import { AccessInventoryBillingOrgKeys2310000000231 } from './231_access_inventory_billing_org_keys';
import { AccessTasksAssuranceKeys2320000000232 } from './232_access_tasks_assurance_keys';
import { AccessCrmKeys2330000000233 } from './233_access_crm_keys';
import { AccessCommercialKeys2340000000234 } from './234_access_commercial_keys';
import { AccessGovernanceKeys2350000000235 } from './235_access_governance_keys';
import { AccessWfmSearchKeys2360000000236 } from './236_access_wfm_search_keys';
import { BackfillStandardTemplateAssignments2370000000237 } from './237_backfill_standard_template_assignments';
import { BackfillInactiveProfileSuspensions2380000000238 } from './238_backfill_inactive_profile_suspensions';
import { CreateOperationalTaskIdempotencyRecords2390000000239 } from './239_create_operational_task_idempotency_records';
import { SubscriberStratumOptionalNonResidential2400000000240 } from './240_subscriber_stratum_optional_non_residential';
import { AddAssigneesToScheduleRescheduleLogs2410000000241 } from './241_add_assignees_to_schedule_reschedule_logs';
import { SeedExpedienteCloseExceptionPermission2420000000242 } from './242_seed_expediente_close_exception_permission';
import { AddExpedienteNextContactAt2430000000243 } from './243_add_expediente_next_contact_at';
import { AddStockIssueIdempotency2440000000244 } from './244_add_stock_issue_idempotency';
import { SeedInstallationEquipmentCategory2450000000245 } from './245_seed_installation_equipment_category';
import { AddGoodsReceiptIdempotency2460000000246 } from './246_add_goods_receipt_idempotency';
import { AddStockMovementLineCondition2470000000247 } from './247_add_stock_movement_line_condition';
import { AddPurchaseApprovalAndReceiptIssues2480000000248 } from './248_add_purchase_approval_and_receipt_issues';
import { SeedInventoryCostsPermission2490000000249 } from './249_seed_inventory_costs_permission';
import { AddSerializedAssetCondition2500000000250 } from './250_add_serialized_asset_condition';
import { AllowWriteOffWithoutLocation2510000000251 } from './251_allow_write_off_without_location';
import { UniqueActiveSlaPolicyScope2520000000252 } from './252_unique_active_sla_policy_scope';
import { AddWarehouseUserRole2530000000253 } from './253_add_warehouse_user_role';
import { PrivacyReviewTasks2540000000254 } from './254_privacy_review_tasks';
import { MobileUnits2550000000255 } from './255_mobile_units';
import { AddExecutionOrderTransitionNote2560000000256 } from './256_add_execution_order_transition_note';
import { PurgeExecutionOrderTransitionNote2570000000257 } from './257_purge_execution_order_transition_note';
import { ExtendExecutionOrderRetention2580000000258 } from './258_extend_execution_order_retention';
import { DataSource, MigrationInterface, QueryRunner } from 'typeorm';
import { SafeTypeOrmLogger } from '../../safe-typeorm.logger';
import { isMigrationDeferred, type DeferrableMigration } from '../shared/deferred-migration.util';
import { InitialTenantSchema1700000000000 } from './000_initial_tenant_schema';
import { CreateExpedienteRecords1700000000001 } from './001_create_expediente_records';
import { AddExpedienteTechnicalViabilityFields1700000000006 } from './006_add_expediente_technical_viability_fields';
import { AddAcquisitionChannelAndSalesAttributions1700000000007 } from './007_add_acquisition_channel_and_sales_attributions';
import { AddAdditionalProducts1700000000008 } from './008_add_additional_products';
import { AddCurrentResponsibleFieldsAndOperationalHistory1700000000009 } from './009_add_current_responsible_fields_and_operational_history';
import { AddPostalCodeToExpedienteRecords1700000000010 } from './010_add_postal_code_to_expediente_records';
import { AddDocumentSupportsToExpedienteRecords1700000000011 } from './011_add_document_supports_to_expediente_records';
import { AddSubscribersTable1700000000012 } from './012_add_subscribers';
import { ConsolidateExpedientePipeline1700000000013 } from './013_consolidate_expediente_pipeline';
import { AddSubscriberHashColumns1700000000014 } from './014_add_subscriber_hash_columns';
import { AddSubscriberConversionFields1700000000015 } from './015_add_subscriber_conversion_fields';
import { AddSubscriberAlternateContactFields1700000000016 } from './016_add_subscriber_alternate_contact_fields';
import { CreateCommercialModule1700000000017 } from './017_create_commercial_module';
import { MigrateCatalogData1700000000018 } from './018_migrate_catalog_data';
import { SeedCommercialDefaultTaxRules1700000000019 } from './019_seed_commercial_default_tax_rules';
import { AddCommercialRulesFields1700000000020 } from './020_add_commercial_rules_fields';
import { CreateTaxationModule1700000000021 } from './021_create_taxation_module';
import { CreatePartiesModule1700000000022 } from './022_create_parties_module';
import { CreateTaxRuleApplications1700000000023 } from './023_create_tax_rule_applications';
import { BackfillSubscribersPartyId1700000000024 } from './024_backfill_subscribers_party_id';
import { DeprecateLegacyTaxation1700000000025 } from './025_deprecate_legacy_taxation';
import { CreateSubscriberTaxProfiles1700000000026 } from './026_create_subscriber_tax_profiles';
import { AddAdditionalServiceIdsToExpediente1700000000027 } from './027_add_additional_service_ids_to_expediente';
import { CreateCrmQuotesAndContracts1700000000028 } from './028_create_crm_quotes_and_contracts';
import { ExtendContractsForServices1700000000029 } from './029_extend_contracts_for_services';
import { CreateWfmModule1700000000030 } from './030_create_wfm_module';
import { CreateAssuranceModule1700000000031 } from './031_create_assurance_module';
import { AddExpedienteToTicketSubjectType1700000000032 } from './032_add_expediente_to_ticket_subject_type';
import { AddScheduleEventSector1700000000033 } from './033_add_schedule_event_sector';
import { CreateVisitRequests1700000000034 } from './034_create_visit_requests';
import { HardenVisitRequestsIndexes1700000000035 } from './035_harden_visit_requests_indexes';
import { CreateWfmOperatingHoursModule1700000000036 } from './036_create_wfm_operating_hours_module';
import { CreateConfigurationControlPlane1700000000037 } from './037_create_configuration_control_plane';
import { MapWfmOperatingSitesToOrganizationSites1700000000038 } from './038_map_wfm_operating_sites_to_organization_sites';
import { ReplaceWfmOperatingSitesWithOrganizationSites1700000000039 } from './039_replace_wfm_operating_sites_with_organization_sites';
import { Mod00HorarioBaseEmpresaExcepciones1748000000000 } from './040_add_organization_company_hours_and_exceptions';

export const TENANT_MIGRATIONS: (new () => MigrationInterface)[] = [
  InitialTenantSchema1700000000000,
  CreateExpedienteRecords1700000000001,
  AddExpedienteTechnicalViabilityFields1700000000006,
  AddAcquisitionChannelAndSalesAttributions1700000000007,
  AddAdditionalProducts1700000000008,
  AddCurrentResponsibleFieldsAndOperationalHistory1700000000009,
  AddPostalCodeToExpedienteRecords1700000000010,
  AddDocumentSupportsToExpedienteRecords1700000000011,
  AddSubscribersTable1700000000012,
  ConsolidateExpedientePipeline1700000000013,
  AddSubscriberHashColumns1700000000014,
  AddSubscriberConversionFields1700000000015,
  AddSubscriberAlternateContactFields1700000000016,
  CreateCommercialModule1700000000017,
  MigrateCatalogData1700000000018,
  SeedCommercialDefaultTaxRules1700000000019,
  AddCommercialRulesFields1700000000020,
  CreateTaxationModule1700000000021,
  CreatePartiesModule1700000000022,
  CreateTaxRuleApplications1700000000023,
  BackfillSubscribersPartyId1700000000024,
  DeprecateLegacyTaxation1700000000025,
  CreateSubscriberTaxProfiles1700000000026,
  AddAdditionalServiceIdsToExpediente1700000000027,
  CreateCrmQuotesAndContracts1700000000028,
  ExtendContractsForServices1700000000029,
  CreateWfmModule1700000000030,
  CreateAssuranceModule1700000000031,
  AddExpedienteToTicketSubjectType1700000000032,
  AddScheduleEventSector1700000000033,
  CreateVisitRequests1700000000034,
  HardenVisitRequestsIndexes1700000000035,
  CreateWfmOperatingHoursModule1700000000036,
  CreateConfigurationControlPlane1700000000037,
  MapWfmOperatingSitesToOrganizationSites1700000000038,
  ReplaceWfmOperatingSitesWithOrganizationSites1700000000039,
  Mod00HorarioBaseEmpresaExcepciones1748000000000,
  DropWfmTechnicianBusinessOverrides1748566800000,
  CreateWfmOperationalEventualities1748653200042,
  AddOrganizationSiteContactFields1748698800043,
  AddOperationalResourceToUsers1749733200044,
  CreateTasksModule0450000000000,
  CreateExecutionOrdersModule0460000000000,
  CreateInventoryScmModule0470000000000,
  HardenInventoryWriteOffStatus0480000000000,
  RefineInventoryPurchasingWorkspace0490000000000,
  ExtendGoodsReceiptStatusForPurchasing0500000000000,
  ExpandInventoryItemMasterCatalog0510000000000,
  CreateInventoryCategories0520000000000,
  AddCategoryCodePrefix0530000000000,
  RepairCategoryCodePrefixLegible0540000000000,
  ShortenCategoryCodePrefix0550000000000,
  ExecutionOrderTraceabilityRefs0560000000000,
  CreateStockIssues0570000000000,
  AddCounterPurchaseOrigin0580000000000,
  CreatePurchaseRfq0590000000000,
  LinkSupplierQuotesToRfq0600000000000,
  AddPurchaseRfqActorRefs0610000000000,
  AddRfqInvitationInvitedBy0620000000000,
  DropLegacyAdditionalProducts0630000000000,
  CreateSupplierProfiles0640000000000,
  AddPartyAddressFields0650000000000,
  AddPartyCityDepartment0660000000000,
  AddPurchaseRequestResolution0670000000000,
  AddPurchaseOrderResolution0680000000000,
  CreateSupplierQuoteLines0690000000000,
  AddSupplierQuoteShippingCost0700000000000,
  CreateStockCounts0710000000000,
  ReconcileStockReservations0720000000000,
  AddStockBalanceReservationCheck0730000000000,
  RedactLeakedTemporaryPasswords0740000000000,
  EnforceAuditImmutability0750000000000,
  AddPasswordResetTokenExpiresAt0760000000000,
  RedactResidualAuditPii0770000000000,
  RedactAuditPiiSuffixGap0780000000000,
  AddInventoryItemAverageCost0800000000000,
  LinkAssetLifecycleAndLoanIdempotency0810000000000,
  ExtendInventoryWriteOffsPayload0820000000000,
  AlignUsersEntityDdl0830000000000,
  UsersSearchTrgmIndexes0840000000000,
  NarrowUsersRoleToTenantDomain0850000000000,
  TaxRulesClassificationNullable0860000000000,
  AddExpedienteDocumentNumberHash0870000000000,
  BackfillExpedienteDocumentNumberHash0880000000000,
  PaginationOrderingIndexes0890000000000,
  ExecutionOrderContractReliability0900000000000,
  ExecutionOrderScheduleUnique0910000000000,
  SeedExecutionOrderPermissions0920000000000,
  ExtendVisitRequestStatusAndOutboxOccurredAt0930000000000,
  TemplateVersioningAndClosureGate0940000000000,
  CreateExecutionOrderEvidenceUploadIntents0950000000000,
  AddExecutionOrderEvidenceCapturedAt0960000000000,
  ExecutionOrderItemUsageIntegerQuantity0970000000000,
  ExecutionOrderServerScope0980000000000,
  ExtendEvidenceUploadIntentStatus0990000000000,
  LinkExecutionOrderEvidenceIdempotency1000000000000,
  AlignExecutionOrderEvidenceIntentRetention1010000000000,
  AddVisitRequestRetryCount102,
  CreateNonRealizationCauses103,
  AddNonRealizationFieldsToScheduleEvents104,
  AddVisitRequestAdditionalReason105,
  AddScheduleEventReviewNotes106,
  AddScheduleEventStatusExpired107,
  AddPiiHmacColumns1080000000000,
  DropPiiSha256HashColumns1090000000000,
  RedactAuditPiiCoordsAndFreeText1100000000000,
  HardenAuditMaintenanceGuard1110000000000,
  SeedOperationsTasksPermissions1120000000000,
  HardenCommercialConstraints1130000000000,
  BackfillTaxRuleApplications1140000000000,
  SeedDefaultIvaTaxRules1150000000000,
  AddCustomerSegmentToExpedienteRecords1160000000000,
  RepairOrganizationCompanyBusinessHoursSeed1170000000000,
  SeedDefaultExecutionOrderTemplates1180000000000,
  SeedMod00AccessV21190000000000,
  RemapMod00AccessV1ToV21200000000000,
  HardenMod00AccessV1RemapProvenance12100000000000,
  NormalizeUomToCanonicalCatalog12200000000000,
  AddInventoryItemBarcode1230000000000,
  AddSupplierQuoteTaxes1240000000000,
  AddSupplierQuoteShippingArrangement1250000000000,
  CreateStockIssueLineSerials1260000000000,
  AddStockMovementTaxes1270000000000,
  HardenPurchaseRequestLineAwards1280000000000,
  AddSerializedAssetLot1290000000000,
  ExecutionOrdersListOrdering1300000000000,
  PublishInstalacionEstandarV2131000000000,
  CreateExecutionOrderStatusTransitions1320000000000,
  AddExecutionOrderTransitionCorrectionOf1330000000000,
  AnonymizeExecutionOrderTransitionRetention1340000000000,
  ExecutionOrderOriginIdentity1350000000000,
  ExecutionOrderAnnulmentFlag1360000000000,
  ExecutionOrderItemUsageRequirementKey1370000000000,
  ExecutionOrderInventoryRequestRecovery1380000000000,
  InventoryExecutionRequestReceipts1390000000000,
  ExecutionOrderItemUsageReversals1400000000000,
  InventoryExecutionRequestReversalReceipts1410000000000,
  ExpandInventoryBaseCostPrecision1420000000000,
  AddSubscriberPartyPiiHmac1430000000000,
  VatServicePoint1440000000000,
  ContractStratumEvidenceUnique1450000000000,
  PrivacyModule1460000000000,
  SeedPrivacyPermissions1470000000000,
  SubscriberContactNullable1480000000000,
  PrivacyErasureRecord1490000000000,
  TitularAnonymizationMarker1500000000000,
  SeedBlockedDataPermission1510000000000,
  WorkOrderSourceContextTasks1520000000000,
  SubscriberVatResponsibility1530000000000,
  SubscriberLegalRepresentativeParty1540000000000,
  FiscalDocumentEncryption1550000000000,
  SubscriberExpedienteForeignKey1560000000000,
  SubscriberFiscalCompleteness1570000000000,
  CreateCrmLifecycleChanges1580000000000,
  AddSubscriberSupportLookupIndexes1590000000000,
  CreateNetworkCatalog1600000000000,
  CreateNetworkProvisioning1610000000000,
  SeedNetworkPermissions1620000000000,
  PublishInstalacionV3163000000000,
  EnsureProvisioningRequirement1640000000000,
  CreateRouterInterfacesAndIpv4Addresses1650000000000,
  PrivacyLegalFormatsAndPurposes1660000000000,
  CreateCrmBillingCycles1670000000000,
  CrmContractAliasReadable1680000000000,
  PreventAnonymizedCrmMutations1690000000000,
  ContractRetentionClock1700000000170,
  ContractTerminalInsertGuard1710000000171,
  PrivacyDenunciaOperador1720000000172,
  BillingCore1730000000173,
  SeedBillingPermissions1740000000174,
  BillingContractPriceBackfill1750000000175,
  SubscriberDocumentNullWhenAnonymized1760000000176,
  PrivacyPqrRetentionAndNullStratum1770000000177,
  PrivacyErasureMonotonicLog1780000000178,
  RetentionExpiryLedger1790000000179,
  SubscriberNote1800000000180,
  SubscriberNoteGuard1810000000181,
  SeedSubscriberDocumentPermission1820000000182,
  ContractPermanence1830000000183,
  OperatorContractProfile1840000000184,
  LegalTextContractTemplate1850000000185,
  ContractDocumentGenerations1860000000186,
  ContractPendingSignatureNotify1870000000187,
  ContractSignatures1880000000188,
  ContractSignatureCopyEmail1890000000189,
  ContractTemplateContentHash1900000000190,
  InstallationFeeUnified1910000000191,
  ContractAutoCreationFromExpediente1920000000192,
  BillingLineKindInstallation1930000000193,
  MigrationImportTables1940000000194,
  SubscriberTags1950000000195,
  ImportExternalIdsCrmSupport1960000000196,
  BillingImportedDocuments1970000000197,
  SeedMigrationImportPermission1980000000198,
  ImportPromotionAndSubscriberDocuments1990000000199,
  ImportedDebtCollectible2000000000200,
  CatalogItemVatTreatment2010000000201,
  BillingAdditionalLines2020000000202,
  BillingCourtesies2030000000203,
  SeedBillingCourtesiesPermission2040000000204,
  BillingInstallationBreakdowns2050000000205,
  BillingPaymentWithholdings2060000000206,
  BillingReceiptsAndAllocationReversalReason2070000000207,
  BillingEmailLog2080000000208,
  BillingReceiptAndUnlinkGuards2090000000209,
  MigrationMappingKindTitular2100000000210,
  MigrationUispUsers2110000000211,
  TicketCommentAttachments2120000000212,
  AssetLoansSubscriberIndex2130000000213,
  AddExecutionOrderClosedTimelineEvent2140000000214,
  RestoreVisitTicketLinks2150000000215,
  ResolveInstallationTicketsWithExecutedOrder2160000000216,
  RewordInstallationTicketDescription2170000000217,
  AddUserMfaLastUsedStep2180000000218,
  AddRefreshTokenFamilyStartedAt2190000000219,
  TicketHistoryImportAndCustomerComments2200000000220,
  SubscriberNoteImportColumns2210000000221,
  WorkOrderImportColumns2220000000222,
  PqrCun2230000000223,
  PqrReceivedAt2240000000224,
  AccessPersonalDataPurpose2250000000225,
  AccessAdminOnlyPermissions2260000000226,
  AccessStandardTemplateRole2270000000227,
  AccessSubscriberKeysSplit2280000000228,
  MigrationUispUsersSinDatosName2290000000229,
  AccessOla2KeysSuspensions2300000000230,
  AccessInventoryBillingOrgKeys2310000000231,
  AccessTasksAssuranceKeys2320000000232,
  AccessCrmKeys2330000000233,
  AccessCommercialKeys2340000000234,
  AccessGovernanceKeys2350000000235,
  AccessWfmSearchKeys2360000000236,
  BackfillStandardTemplateAssignments2370000000237,
  BackfillInactiveProfileSuspensions2380000000238,
  CreateOperationalTaskIdempotencyRecords2390000000239,
  SubscriberStratumOptionalNonResidential2400000000240,
  AddAssigneesToScheduleRescheduleLogs2410000000241,
  SeedExpedienteCloseExceptionPermission2420000000242,
  AddExpedienteNextContactAt2430000000243,
  AddStockIssueIdempotency2440000000244,
  SeedInstallationEquipmentCategory2450000000245,
  AddGoodsReceiptIdempotency2460000000246,
  AddStockMovementLineCondition2470000000247,
  AddPurchaseApprovalAndReceiptIssues2480000000248,
  SeedInventoryCostsPermission2490000000249,
  AddSerializedAssetCondition2500000000250,
  AllowWriteOffWithoutLocation2510000000251,
  UniqueActiveSlaPolicyScope2520000000252,
  AddWarehouseUserRole2530000000253,
  PrivacyReviewTasks2540000000254,
  MobileUnits2550000000255,
  AddExecutionOrderTransitionNote2560000000256,
  PurgeExecutionOrderTransitionNote2570000000257,
  ExtendExecutionOrderRetention2580000000258,
];

const MIGRATION_LOCK_NAMESPACE = 42;
const MIGRATION_LOCK_RESOURCE = 1001;

interface PostgresOptions {
  type: 'postgres';
  host: string;
  port: number;
  username: string;
  password: string;
  database: string;
}

function extractMigrationTimestamp(name: string): number {
  const match = name.match(/(\d+)$/);
  if (!match) {
    throw new Error(`La migración "${name}" no tiene sufijo numérico de timestamp.`);
  }

  return Number(match[1]);
}

/**
 * Extensión local del contrato TypeORM (ADR-066).
 * TypeORM expone `transaction` en MigrationInterface; el runner tenant usa
 * `transactional` (nombre del ADR) para no acoplarse al modo nativo del CLI.
 */
export type TenantMigrationLike = MigrationInterface &
  DeferrableMigration & {
    /** false = DDL fuera de TX (p. ej. CREATE INDEX CONCURRENTLY). Default true. */
    transactional?: boolean;
  };

/** Default true: las migraciones existentes (000–086) siguen el camino atómico. */
export function isTenantMigrationTransactional(migration: TenantMigrationLike): boolean {
  return migration.transactional ?? true;
}

function wrapNonTransactionalFailure(migrationName: string, error: unknown): Error {
  const detail = error instanceof Error ? error.message : String(error);
  const wrapped = new Error(
    `La migración no transaccional "${migrationName}" falló. ` +
      `Verifique manualmente el estado del schema: el DDL pudo haberse aplicado parcialmente. ` +
      `Detalle: ${detail}`,
  );
  if (error instanceof Error) {
    wrapped.cause = error;
  }
  return wrapped;
}

/**
 * Aplica una migración tenant pendiente: camino transaccional (default) o
 * DDL fuera de TX + bookkeeping en TX (ADR-066). Exportada para tests unitarios.
 */
export async function applyTenantMigrationStep(
  queryRunner: QueryRunner,
  migration: TenantMigrationLike,
  migrationName: string,
): Promise<void> {
  const transactional = isTenantMigrationTransactional(migration);

  if (transactional) {
    await queryRunner.startTransaction();
    try {
      await migration.up(queryRunner);
      await queryRunner.query(
        `
          INSERT INTO "typeorm_migrations" ("timestamp", "name")
          VALUES ($1, $2)
        `,
        [extractMigrationTimestamp(migrationName), migrationName],
      );
      await queryRunner.commitTransaction();
    } catch (error) {
      await queryRunner.rollbackTransaction();
      throw error;
    }
    return;
  }

  // DDL fuera de transacción; bookkeeping atómico aparte.
  try {
    await migration.up(queryRunner);
  } catch (error) {
    throw wrapNonTransactionalFailure(migrationName, error);
  }

  await queryRunner.startTransaction();
  try {
    await queryRunner.query(
      `
        INSERT INTO "typeorm_migrations" ("timestamp", "name")
        VALUES ($1, $2)
      `,
      [extractMigrationTimestamp(migrationName), migrationName],
    );
    await queryRunner.commitTransaction();
  } catch (error) {
    await queryRunner.rollbackTransaction();
    throw wrapNonTransactionalFailure(migrationName, error);
  }
}

export async function ensureTenantMigrationsTable(queryRunner: QueryRunner): Promise<void> {
  await queryRunner.query(`
    CREATE TABLE IF NOT EXISTS "typeorm_migrations" (
      "id" SERIAL NOT NULL,
      "timestamp" BIGINT NOT NULL,
      "name" character varying NOT NULL,
      CONSTRAINT "PK_typeorm_migrations_id" PRIMARY KEY ("id")
    )
  `);
}

async function getAppliedTenantMigrationNames(queryRunner: QueryRunner): Promise<Set<string>> {
  const rows = (await queryRunner.query(`
    SELECT "name"
    FROM "typeorm_migrations"
    ORDER BY "id" ASC
  `)) as Array<{ name: string }>;

  return new Set(rows.map((row) => row.name));
}

/**
 * Aplica las migraciones tenant pendientes en orden, saltando las diferidas.
 *
 * `env` permite inyectar un entorno distinto al del proceso (p. ej. el
 * provisioning de un tenant nuevo debe forzar el contract cuando la flota ya lo
 * aplicó — ver N-1). Quien no lo pase usa `process.env`.
 */
export async function applyTenantMigrationsInOrder(
  dataSource: DataSource,
  env: NodeJS.ProcessEnv = process.env,
): Promise<void> {
  const queryRunner = dataSource.createQueryRunner();

  try {
    await ensureTenantMigrationsTable(queryRunner);
    const appliedNames = await getAppliedTenantMigrationNames(queryRunner);

    for (const MigrationClass of TENANT_MIGRATIONS) {
      const migration = new MigrationClass() as TenantMigrationLike;
      const migrationName = migration.name ?? MigrationClass.name;

      if (appliedNames.has(migrationName)) {
        continue;
      }

      if (isMigrationDeferred(migration, env)) {
        // Se salta sin registrar: la próxima corrida la volverá a considerar.
        // En silencio a propósito — esto corre una vez por schema, y avisar 55
        // veces enterraría el resto del log. El resumen lo emite el CLI
        // (`cli/tenant-migrate.ts`) una sola vez al terminar.
        continue;
      }

      await applyTenantMigrationStep(queryRunner, migration, migrationName);
      appliedNames.add(migrationName);
    }
  } finally {
    await queryRunner.release();
  }
}

export interface TenantMigrationResult {
  schemaName: string;
  ok: boolean;
  elapsedMs: number;
  error?: string;
}

export async function runTenantMigrations(
  dataSource: DataSource,
): Promise<TenantMigrationResult[]> {
  const results: TenantMigrationResult[] = [];
  await acquireGlobalLock(dataSource);
  try {
    const tenants = await getActiveTenants(dataSource);
    const totalTenants = tenants.length;
    console.log(`[MIGRATOR] Starting migrations for ${totalTenants} tenant(s)`);
    for (const tenant of tenants) {
      console.log(`[MIGRATOR] Migrating ${tenant.schema_name}`);
      const startTime = Date.now();
      try {
        await runMigrationsForTenant(dataSource, tenant.schema_name);
        const elapsed = Date.now() - startTime;
        console.log(`[MIGRATOR] Done ${tenant.schema_name} in ${elapsed}ms`);
        results.push({ schemaName: tenant.schema_name, ok: true, elapsedMs: elapsed });
      } catch (err) {
        const elapsed = Date.now() - startTime;
        const detail = err instanceof Error ? err.message : String(err);
        console.error(`[MIGRATOR] Failed ${tenant.schema_name}`, err);
        results.push({
          schemaName: tenant.schema_name,
          ok: false,
          elapsedMs: elapsed,
          error: detail,
        });
      }
    }

    const failed = results.filter((r) => !r.ok);
    if (failed.length > 0) {
      const failedNames = failed.map((f) => f.schemaName).join(', ');
      console.error(
        `[MIGRATOR] ${failed.length} of ${totalTenants} tenant(s) failed migration: ${failedNames}`,
      );
      throw new Error(
        `Tenant migration failed for ${failed.length} schema(s): ${failedNames}. ` +
          `Los ${results.length - failed.length} restantes se completaron correctamente.`,
      );
    }
  } finally {
    await releaseGlobalLock(dataSource);
  }

  return results;
}

/**
 * Lock global de migración. Exportado para que la ruta de revert
 * (`./revert`) tome exactamente el mismo lock que la ruta de up: un proceso
 * migrando y otro revirtiendo al mismo tiempo es el escenario que queremos
 * imposibilitar.
 */
export async function acquireGlobalLock(dataSource: DataSource): Promise<void> {
  await dataSource.query(`SELECT pg_advisory_lock($1, $2)`, [
    MIGRATION_LOCK_NAMESPACE,
    MIGRATION_LOCK_RESOURCE,
  ]);
  console.log('[MIGRATOR] Global lock acquired');
}

export async function releaseGlobalLock(dataSource: DataSource): Promise<void> {
  await dataSource.query(`SELECT pg_advisory_unlock($1, $2)`, [
    MIGRATION_LOCK_NAMESPACE,
    MIGRATION_LOCK_RESOURCE,
  ]);
  console.log('[MIGRATOR] Global lock released');
}

async function getActiveTenants(dataSource: DataSource): Promise<Array<{ schema_name: string }>> {
  return dataSource.query(`SELECT schema_name FROM public.tenants WHERE status = 'ACTIVE'`);
}

/**
 * Construye el DataSource apuntado al schema de un tenant.
 *
 * Extraído de `runMigrationsForTenant` sin cambiar ninguna opción para que la
 * ruta de revert (`./revert`) abra la conexión exactamente igual que la de up
 * — en particular el `search_path` por conexión, del que dependen todas las
 * migraciones tenant al no calificar schema en sus sentencias.
 *
 * `connectionName` se parametriza solo para evitar colisión de nombres cuando
 * up y revert coexisten en el mismo proceso (tests).
 */
export function createTenantDataSource(
  baseDataSource: DataSource,
  schemaName: string,
  connectionName = `tenant-${schemaName}`,
): DataSource {
  const baseOpts = baseDataSource.options as PostgresOptions;

  return new DataSource({
    type: 'postgres',
    host: baseOpts.host,
    port: baseOpts.port,
    username: baseOpts.username,
    password: baseOpts.password,
    database: baseOpts.database,
    schema: schemaName,
    name: connectionName,
    migrationsTableName: 'typeorm_migrations',
    migrations: TENANT_MIGRATIONS,
    synchronize: false,
    logging: ['error'],
    logger: new SafeTypeOrmLogger(),
    // Fuerza search_path para que las migraciones usen el schema correcto
    // sin necesidad de calificar cada tabla con schema explícito
    extra: { options: `-c search_path="${schemaName}"` },
  });
}

async function runMigrationsForTenant(
  baseDataSource: DataSource,
  schemaName: string,
): Promise<void> {
  let tenantDs: DataSource | null = null;
  try {
    tenantDs = createTenantDataSource(baseDataSource, schemaName);
    await tenantDs.initialize();
    await applyTenantMigrationsInOrder(tenantDs);
  } finally {
    if (tenantDs?.isInitialized) {
      await tenantDs.destroy();
    }
  }
}
