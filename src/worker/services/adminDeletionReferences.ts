// All foreign-key references in baseline + additive migrations through 0064.
// Test enforces that new referencing tables/columns cannot silently cascade history.
// Only user login sessions, role/scope assignments and target permission overrides may cascade.
export const DELETION_REFERENCES: Record<"employee" | "user", Record<string, string[]>> = {
  "employee": {
    "forecourt_staff_contacts": [
      "staff_id"
    ],
    "hr_attendance_records": [
      "staff_id"
    ],
    "hr_leave_requests": [
      "staff_id"
    ],
    "hr_nozzle_assignments": [
      "staff_id"
    ],
    "hr_roster_assignments": [
      "staff_id"
    ],
    "hr_uniform_issues": [
      "staff_id"
    ],
    "payroll_provider_claims": ["staff_id"],
    "payroll_records": [
      "staff_id"
    ]
  },
  "user": {
    "outlet_shift_modes": ["updated_by"],
    "admin_operation_archives": ["actor_id"],
    "admin_operation_restores": ["actor_id"],
    "cng_admin_corrections": ["actor_id"],
    "audit_logs": [
      "user_id"
    ],
    "bank_deposits": [
      "verified_by_user_id",
      "recorded_by_user_id"
    ],
    "cash_handover_logs": [
      "received_by_user_id",
      "handed_over_by_user_id"
    ],
    "cng_outlet_configurations": [
      "updated_by"
    ],
    "cng_pressure_readings": [
      "recorded_by_user_id"
    ],
    "cng_shift_logs": [
      "recorded_by_user_id"
    ],
    "cng_shift_workstreams": [
      "updated_by"
    ],
    "coco_compliance_records": [
      "updated_by",
      "created_by"
    ],
    "credit_parties": [
      "created_by"
    ],
    "deferred_shift_finance": [
      "financial_closed_by_user_id",
      "operational_closed_by_user_id"
    ],
    "deferred_shift_receipts": [
      "receipt_closed_by_user_id"
    ],
    "dg_daily_logs": [
      "updated_by_user_id",
      "recorded_by_user_id"
    ],
    "dispensers": [
      "created_by"
    ],
    "documents": [
      "uploaded_by_user_id"
    ],
    "equipment_assets": [
      "created_by"
    ],
    "equipment_breakdown_events": [
      "actor_user_id"
    ],
    "equipment_breakdown_tickets": [
      "created_by",
      "cancelled_by_user_id",
      "signed_off_by_user_id",
      "resolved_by_user_id",
      "assigned_by_user_id"
    ],
    "forecourt_build_requests": [
      "created_by"
    ],
    "forecourt_bulk_duty_requests": [
      "created_by"
    ],
    "forecourt_canvas_layouts": [
      "updated_by"
    ],
    "forecourt_layouts": [
      "updated_by"
    ],
    "forecourt_staff_contacts": [
      "updated_by"
    ],
    "independent_fuel_receipts": [
      "created_by",
      "reviewed_by"
    ],
    "fuel_receipts": [
      "recorded_by_user_id"
    ],
    "global_tank_calibration_template_points": [
      "created_by"
    ],
    "global_tank_calibration_templates": [
      "approved_by",
      "created_by"
    ],
    "global_tank_capacity_defaults": [
      "updated_by"
    ],
    "historical_receipt_corrections": [
      "approved_by_user_id",
      "authorized_by_user_id"
    ],
    "hr_attendance_records": [
      "created_by"
    ],
    "hr_designations": [
      "created_by"
    ],
    "hr_leave_requests": [
      "cancelled_by_user_id",
      "decision_by_user_id",
      "requested_by_user_id"
    ],
    "hr_manpower_sanctions": [
      "created_by"
    ],
    "hr_nozzle_assignments": [
      "created_by"
    ],
    "hr_outlet_geofence_policies": [
      "created_by"
    ],
    "hr_roster_assignments": [
      "created_by"
    ],
    "hr_staff": [
      "created_by"
    ],
    "hr_uniform_issues": [
      "closed_by",
      "issued_by"
    ],
    "hr_uniform_items": [
      "created_by"
    ],
    "hr_uniform_stock_transactions": [
      "created_by"
    ],
    "hr_uniform_variants": [
      "created_by"
    ],
    "lube_shift_sales": [
      "recorded_by_user_id"
    ],
    "lube_sku_prices": [
      "created_by"
    ],
    "lube_skus": [
      "created_by"
    ],
    "lube_stock_transactions": [
      "created_by"
    ],
    "municipal_tax_dues": [
      "created_by",
      "paid_by_user_id"
    ],
    "nfr_leases": [
      "created_by",
      "terminated_by_user_id"
    ],
    "nfr_rent_dues": [
      "created_by"
    ],
    "nfr_rent_payments": [
      "recorded_by_user_id"
    ],
    "nfr_spaces": [
      "created_by"
    ],
    "nfr_vendors": [
      "created_by"
    ],
    "nozzle_meter_readings": [
      "recorded_by_user_id"
    ],
    "nozzle_unavailability_records": [
      "recorded_by"
    ],
    "nozzles": [
      "created_by"
    ],
    "operational_shifts": [
      "closed_by_user_id",
      "opened_by_user_id"
    ],
    "org_departments": [
      "created_by"
    ],
    "org_officer_postings": [
      "created_by"
    ],
    "org_officers": [
      "created_by"
    ],
    "outlet_product_prices": [
      "created_by"
    ],
    "outlet_products": [
      "created_by"
    ],
    "outlet_service_provider_assignments": [
      "created_by"
    ],
    "outlet_user_assignments": [
      "user_id",
      "created_by"
    ],
    "payroll_provider_claims": ["last_actor_id", "created_by"],
    "payroll_provider_claim_events": ["actor_id"],
    "payroll_provider_claim_payments": ["recorded_by"],
    "payroll_events": [
      "actor_id"
    ],
    "payroll_payments": [
      "recorded_by"
    ],
    "payroll_records": [
      "last_actor_id",
      "created_by"
    ],
    "payroll_wage_rates": [
      "decided_by",
      "created_by"
    ],
    "pending_underground_tanks": [
      "created_by"
    ],
    "public_fuel_settings": [
      "updated_by"
    ],
    "quality_tolerance_settings": [
      "created_by"
    ],
    "retail_outlets": [
      "archived_by",
      "directory_hidden_by"
    ],
    "service_providers": [
      "created_by"
    ],
    "shift_collections": [
      "recorded_by_user_id"
    ],
    "shift_templates": [
      "created_by"
    ],
    "tank_calibration_charts": [
      "updated_by",
      "created_by",
      "approved_by"
    ],
    "tank_calibration_points": [
      "created_by"
    ],
    "tank_stock_readings": [
      "recorded_by_user_id"
    ],
    "tanks": [
      "created_by"
    ],
    "user_permission_overrides": [
      "assigned_by_user_id"
    ],
    "utility_electricity_accounts": [
      "created_by"
    ],
    "utility_electricity_bills": [
      "created_by",
      "paid_by_user_id"
    ],
    "utility_sub_meter_readings": [
      "recorded_by_user_id"
    ],
    "utility_sub_meters": [
      "created_by"
    ],
    "global_hr_designations": [
      "created_by"
    ],
    "global_shift_templates": [
      "created_by"
    ],
    "idempotency_keys": [
      "actor_id"
    ],
    "user_scope_assignments": [
      "created_by"
    ]
  }
};
