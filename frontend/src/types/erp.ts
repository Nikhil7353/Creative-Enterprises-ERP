export type RoleName =
  | 'Owner'
  | 'Sales'
  | 'Stores'
  | 'Purchase'
  | 'Production'
  | 'QC'
  | 'Dispatch'
  | 'Finance';

export interface UserSummary {
  id: number;
  username: string;
  first_name: string;
  last_name: string;
  full_name: string;
  email: string;
  roles: RoleName[];
  primary_role: RoleName | string;
}

export interface NotificationItem {
  id: number;
  target_role: string;
  title: string;
  message: string;
  severity: 'info' | 'warning' | 'alert';
  link_path: string;
  entity_type: string;
  entity_id: string;
  is_read: boolean;
  created_at: string;
}

export interface DashboardException {
  id: string;
  category: string;
  category_label: string;
  title: string;
  reference: string;
  severity: 'info' | 'warning' | 'alert';
  timing_badge: string;
  status_labels: string[];
  due_date: string | null;
  due_label: string;
  blocker_text: string;
  priority_rank: number;
  owner: string;
  last_update: string;
  next_action: string;
  link_path: string;
}

export interface DashboardData {
  effective_today: string;
  kpis: {
    active_projects: number;
    material_to_issue_alerts: number;
    purchase_shortages: number;
    pending_qc_qty: string;
    pending_rework_qty?: string;
    open_exceptions: number;
    open_receivables_inr: string;
  };
  counts_by_category: Record<string, number>;
  exceptions: DashboardException[];
}

export interface ProjectSummary {
  id: number;
  project_code: string;
  customer: number;
  customer_name: string;
  title: string;
  description: string;
  received_date: string;
  owner: number;
  owner_name: string;
  committed_delivery_date: string | null;
  delivery_timing_state: string;
  delivery_delta_days: number | null;
  status: string;
  latest_update: string;
  next_action: string;
  progress: {
    completed_count: number;
    total_count: number;
    completed_weight: string;
    total_weight: string;
    progress_pct: number;
  };
  nearest_deadline: {
    kind: string;
    id: number;
    title: string;
    due_date: string;
    timing_state: string;
    delta_days: number | null;
    is_blocked: boolean;
    owner_name: string;
  } | null;
  updated_at: string;
}

export interface RequirementItem {
  id: number;
  project: number;
  req_code: string;
  product: number | null;
  product_name: string;
  title: string;
  scope: string;
  quantity: string;
  unit: number;
  unit_code: string;
  dimensions: string;
  load_capacity: string;
  finish: string;
  material: string;
  wheel_details: string;
  site_details: string;
  drawing_reference: string;
  drawing_file: string | null;
  priority: string;
  assignee: number | null;
  assignee_name: string;
  reviewer: number | null;
  reviewer_name: string;
  acceptance_criteria: string;
  due_date: string | null;
  status: string;
  signed_off_baseline: Record<string, unknown>;
  baseline_version: number;
  approved_by_name: string;
  approved_at: string | null;
  timing_state: string;
  delta_days: number | null;
  revisions: Array<{
    id: number;
    revision_number: number;
    summary: string;
    cost_impact_inr: string;
    schedule_impact_days: number;
    status: string;
    requested_by_name: string;
    approved_by_name: string;
    created_at: string;
  }>;
}

export interface MilestoneItem {
  id: number;
  project: number;
  title: string;
  description: string;
  owner: number;
  owner_name: string;
  weight: string;
  due_date: string;
  status: string;
  is_blocked: boolean;
  blocker_reason: string;
  next_action: string;
  depends_on: number[];
  depends_on_titles: string[];
  sort_order: number;
  timing_state: string;
  delta_days: number | null;
  at_risk: boolean;
  at_risk_reasons: string[];
}

export interface QuotationItem {
  id: number;
  quote_number: string;
  version: number;
  project: number;
  project_code: string;
  requirement: number | null;
  customer: number;
  customer_name: string;
  product: number | null;
  product_name: string;
  title: string;
  quantity: string;
  unit: number;
  unit_code: string;
  dimensions: string;
  load_capacity: string;
  finish: string;
  wheel_details: string;
  estimated_material_cost_inr: string;
  estimated_labor_cost_inr: string;
  estimated_outside_processing_cost_inr: string;
  total_estimated_cost_inr: string;
  selling_price_inr: string;
  promised_delivery_date: string | null;
  status: string;
  notes: string;
  converted_order_id: number | null;
  created_at: string;
}

export interface MaterialPlanRow {
  item_id: number;
  item_code: string;
  item_name: string;
  unit_id: number;
  unit_code: string;
  operation_step: string;
  qty_per_unit: string;
  required_qty: string;
  reserved_qty: string;
  reserved_other_orders: string;
  issued_qty: string;
  consumed_qty: string;
  scrapped_qty: string;
  shop_floor_qty: string;
  remaining_demand_qty: string;
  floor_issue_requirement: string;
  available_qty: string;
  unreserved_stores_qty: string;
  stores_on_hand: string;
  short_qty: string;
}

export interface WorkOrderData {
  id: number;
  wo_number: string;
  sales_order: number;
  order_number: string;
  project: number;
  project_code: string;
  customer_name: string;
  product_title: string;
  unit_code: string;
  bom: number;
  bom_label: string;
  planned_qty: string;
  completed_qty: string;
  status: string;
  hold_reason: string;
  notes: string;
  operations: Array<{
    id: number;
    work_order: number;
    sequence: number;
    name: string;
    assignee: number | null;
    assignee_name: string;
    status: string;
    planned_qty: string;
    completed_qty: string;
    labor_hours: string;
    labor_cost_rate_inr: string;
    is_outside_processing: boolean;
    outside_processing_cost_inr: string;
    hold_reason: string;
  }>;
  floor_balances: Array<{
    item_id: number;
    item_code: string;
    item_name: string;
    unit_id: number;
    unit_code: string;
    default_location_id: number;
    required_qty: string;
    issued_qty: string;
    consumed_qty: string;
    scrapped_qty: string;
    returned_qty: string;
    shop_floor_qty: string;
    remaining_demand_qty: string;
    floor_issue_requirement: string;
    stores_on_hand: string;
    available_in_stores: string;
    purchase_shortage: string;
  }>;
}

export interface MaterialAlertItem {
  id: number;
  alert_type: 'STORES_ISSUE' | 'PURCHASE_SHORTAGE' | 'MIN_STOCK';
  alert_label: string;
  item: number;
  item_code: string;
  item_name: string;
  unit_code: string;
  sales_order: number | null;
  order_number: string;
  work_order: number | null;
  wo_number: string;
  quantity_needed: string;
  owner_role: string;
  next_action: string;
  status: string;
  preferred_vendor_id: number | null;
  preferred_vendor_name: string;
  updated_at: string;
}
