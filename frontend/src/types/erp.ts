import type { OwnerWaiting } from '../modules/design/types';

export type RoleName =
  | 'Owner'
  | 'Sales'
  | 'Design'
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

export type CompanyType = 'Domestic' | 'Industrial';

export interface CompanyItem {
  id: number;
  code: string;
  name: string;
  company_type: CompanyType;
  industry_segment: string;
  tax_name: string;
  contact_person: string;
  phone: string;
  email: string;
  gstin: string;
  country: string;
  state: string;
  city: string;
  pincode: string;
  address: string;
  billing_address: string;
  shipping_address: string;
  website: string;
  credit_limit_inr: string;
  assigned_to: number | null;
  assigned_to_name: string;
  is_active: boolean;
  contacts_count: number;
  leads_count: number;
  orders_count: number;
  order_value_inr: string;
  received_inr: string;
  due_inr: string;
  created_by_name: string;
  created_at: string | null;
}

export interface SalesContactItem {
  id: number;
  company: number | null;
  company_name: string;
  company_name_text: string;
  company_code: string;
  product_names?: string[];
  company_type: CompanyType;
  first_name: string;
  last_name: string;
  full_name: string;
  designation: string;
  department: string;
  phone: string;
  whatsapp: string;
  email: string;
  date_of_birth: string | null;
  anniversary_date: string | null;
  country: string;
  state: string;
  city: string;
  pincode: string;
  address: string;
  linkedin_url: string;
  twitter_url: string;
  youtube_url: string;
  facebook_url: string;
  instagram_url: string;
  tags: string[];
  alternate_phone_1: string;
  alternate_phone_2: string;
  is_primary: boolean;
  notes: string;
  created_by: number | null;
  created_by_name: string;
  leads_count: number;
  created_at: string;
  updated_at: string;
}

export type LeadStage =
  | 'New'
  | 'Contacted'
  | 'Qualified'
  | 'Proposal Sent'
  | 'Negotiation'
  | 'Won'
  | 'Lost';

export interface LeadDocumentItem {
  id: number;
  name: string;
  size: number;
  created_at: string;
  uploaded_by: string;
}

export interface LeadItem {
  id: number;
  lead_code: string;
  title: string;
  pipeline: string;
  company: number | null;
  company_name: string;
  company_display_name: string;
  company_type: CompanyType;
  contact: number | null;
  contact_name: string;
  contact_display_name: string;
  contact_phone: string;
  contact_email: string;
  additional_contacts: number[];
  additional_contact_names: string[];
  product: number | null;
  product_code: string;
  product_name: string;
  quantity: string;
  product_lines: LeadProductItem[];
  estimated_value_inr: string;
  /** The agreed deal value, or the estimate until there is one. */
  value_inr: string;
  source: string;
  stage: LeadStage;
  priority: 'Low' | 'Medium' | 'High' | 'Urgent';
  next_followup_date: string | null;
  expected_close_date: string | null;
  actual_close_date: string | null;
  documents: LeadDocumentItem[];
  assigned_to: number | null;
  assigned_to_name: string;
  notes: string;
  tags: string[];
  lost_reason: string;
  followups_count: number;
  pending_followups_count: number;
  indiamart?: LeadIndiaMart | null;
  call_attempts?: { count: number; limit: number };
  estimated_delivery_date?: string | null;
  /** Only on won leads. */
  work_progress?: { step: string; index: number; steps: string[]; percent: number; done: boolean; changed_at: string | null } | null;
  deal_value_inr?: string | null;
  advance_percent?: string | null;
  advance_asked_inr?: string | null;
  payment_summary?: LeadPaymentSummary | null;
  stage_changed_at?: string | null;
  created_at: string;
  updated_at: string;
}

export interface LeadProductItem {
  id: number;
  product: number | null;
  product_code: string;
  /** Catalogue name, or the custom item text when product is null. */
  product_name: string;
  /** Made-to-order item typed by the salesperson; empty for catalogue lines. */
  custom_name?: string;
  quantity: string;
  /** Price for this lead only; null means the catalogue price. */
  unit_price_inr?: string | null;
}

export interface FollowUpItem {
  id: number;
  lead: number | null;
  lead_code: string;
  lead_title: string;
  company: number | null;
  company_name: string;
  company_type: CompanyType | '';
  contact: number | null;
  contact_name: string;
  contact_phone: string;
  followup_type: 'Call' | 'Email' | 'WhatsApp' | 'Site Visit' | 'Demo / Meeting' | 'Quotation Followup';
  subject: string;
  due_date: string;
  due_time: string;
  status: 'Pending' | 'Completed' | 'Rescheduled' | 'Cancelled';
  outcome: string;
  completed_at: string | null;
  assigned_to: number | null;
  assigned_to_name: string;
  timing_state: string;
  delta_days: number | null;
  created_at: string;
  updated_at: string;
}

export interface ProductImageItem {
  id: number;
  image: string;
  created_at: string;
}

export interface ProductItem {
  id: number;
  code: string;
  name: string;
  category: string;
  unit: number;
  unit_code: string;
  default_dimensions: string;
  default_load_capacity: string;
  default_finish: string;
  default_wheel_details: string;
  base_selling_price_inr: string;
  description: string;
  images: ProductImageItem[];
  is_active: boolean;
  /** Last 10 price changes, newest first. */
  price_history?: ProductPriceChangeItem[];
  /** How the product is selling: open leads that include it, quotations made for it, last quotation date. */
  usage?: { open_leads: number; quotations: number; last_quoted_on: string | null };
}

export interface ProductPriceChangeItem {
  old_price_inr: string;
  new_price_inr: string;
  changed_by_name: string;
  changed_at: string;
}

export interface ProductCategoryItem {
  id: number;
  name: string;
  is_active: boolean;
  product_count: number;
  created_at: string;
}

export interface UnitItem {
  id: number;
  code: string;
  name: string;
  decimal_places: number;
}

export interface AuditLogItem {
  id: number;
  /** Full name of the person, or "System". */
  actor_name?: string;
  /** Where the entry opens in the app, e.g. /sales/leads?lead=6. Empty when there is nowhere to go. */
  link?: string;
  actor_username: string;
  actor_role: string;
  timestamp: string;
  module: string;
  entity_type: string;
  entity_id: string;
  entity_label: string;
  action: string;
  previous_state: string;
  new_state: string;
  reason: string;
  details_json: Record<string, unknown>;
}

export interface SalesPaymentCollectionItem {
  id: number;
  collection_number: string;
  customer: number;
  customer_name: string;
  customer_type: CompanyType;
  lead: number | null;
  lead_code: string;
  sales_order: number | null;
  order_number: string;
  invoice: number | null;
  invoice_number: string;
  payment_type: 'Booking Advance' | 'Invoice Payment' | 'Milestone Payment';
  amount_inr: string;
  payment_date: string;
  method: 'NEFT' | 'RTGS' | 'UPI' | 'Cheque' | 'Cash';
  /** "UPI (PhonePe)" */
  method_label: string;
  upi_app: string;
  paid_to: string;
  reference_no: string;
  status: 'Collected' | 'Pending Verification' | 'Verified';
  notes: string;
  recorded_by: number | null;
  recorded_by_name: string;
  created_at: string;
}

export interface InvoiceItem {
  id: number;
  invoice_number: string;
  sales_order: number;
  order_number: string;
  project: number;
  project_code: string;
  customer_name: string;
  unit_code: string;
  billed_qty: string;
  subtotal_inr: string;
  gst_rate_pct: string;
  gst_amount_inr: string;
  total_amount_inr: string;
  paid_amount_inr: string;
  open_balance_inr: string;
  status: string;
  issued_date: string;
  due_date: string | null;
  notes: string;
}

export interface FinancePaymentItem {
  id: number;
  invoice: number;
  invoice_number: string;
  amount_inr: string;
  payment_date: string;
  method: string;
  reference_no: string;
  notes: string;
  recorded_by_name: string;
  created_at: string;
}

export interface SalesPaymentsOverview {
  kpis: {
    total_invoiced_inr: string;
    total_invoice_paid_inr: string;
    order_value_inr: string;
    open_receivables_inr: string;
    sales_collections_inr: string;
    invoices_count: number;
    collections_count: number;
  };
  invoices: InvoiceItem[];
  finance_payments: FinancePaymentItem[];
  collections: SalesPaymentCollectionItem[];
}

export interface DashboardSummaryBucket {
  count: number;
  value_inr: string;
  pct: number;
}

export interface DailyTimelinePoint {
  date: string;
  label: string;
  lead_count: number;
  lead_amount: number;
  won_count: number;
  won_amount: number;
}

export interface SourceWisePoint {
  source: string;
  label: string;
  lead_count: number;
  lead_amount: number;
  won_count: number;
  won_amount: number;
}

export interface SalespersonPerformancePoint {
  user_id: number;
  name: string;
  total_leads: number;
  won_count: number;
  won_amount: number;
  open_amount: number;
  amount_share_pct: number;
  won_count_share_pct: number;
}

export interface DashboardFollowupBrief {
  id: number;
  subject: string;
  company: string;
  lead: number | null;
  due_date: string;
  due_time: string;
  days_late: number;
}

/** What needs doing now, for the dashboard's Today panel (ignores the dashboard filters). */
export interface SalesDashboardToday {
  overdue_followups: number;
  oldest_overdue: DashboardFollowupBrief | null;
  due_today_followups: number;
  next_followup: DashboardFollowupBrief | null;
  open_tasks: number;
  tasks_due_today: number;
  tasks_late: number;
  quotations_waiting: number;
  quotations_waiting_inr: string;
  first_waiting_quotation: { id: number; ref: string; amount_inr: string; by: string } | null;
  quotations_sent_back: number;
  open_quotations: number;
  open_quotations_inr: string;
  payments_waiting: number;
  payments_waiting_inr: string;
}

export interface SalesDashboardData {
  effective_today: string;
  today?: SalesDashboardToday;
  filters?: {
    date_range: string;
    date_from: string | null;
    date_to: string | null;
    source: string;
    company_type: string;
    assigned_to: string;
    company: string;
    stage: string;
  };
  filter_options?: {
    sources: string[];
    stages: string[];
    salespeople: Array<{ id: number; name: string }>;
    companies: Array<{ id: number; name: string; company_type: CompanyType }>;
  };
  summary_strip?: {
    total: DashboardSummaryBucket;
    open: DashboardSummaryBucket;
    lost: DashboardSummaryBucket;
    won: DashboardSummaryBucket;
  };
  series?: {
    daily_timeline: DailyTimelinePoint[];
    source_wise: SourceWisePoint[];
    salesperson_performance: SalespersonPerformancePoint[];
  };
  reports?: {
    followup_by_person: Array<{
      user_id: number;
      name: string;
      total: number;
      open: number;
      completed: number;
      today: number;
      overdue: number;
      upcoming: number;
    }>;
    activity_by_person: Array<{
      user_id: number;
      name: string;
      total_actions: number;
      lead_updates: number;
      followups_done: number;
      field_notes: number;
      payments_logged: number;
    }>;
    open_leads_aging: Array<{
      bucket: string;
      count: number;
      value_inr: string;
    }>;
    lost_reasons: Array<{
      reason: string;
      count: number;
      value_inr: string;
    }>;
    product_wise: Array<{
      product_id: number;
      code: string;
      name: string;
      category: string;
      total: number;
      open: number;
      won: number;
      lost: number;
      won_value_inr: string;
      pipeline_value_inr: string;
    }>;
    city_wise: Array<{
      city: string;
      total: number;
      open: number;
      won: number;
      lost: number;
      won_value_inr: string;
      pipeline_value_inr: string;
    }>;
    segment_wise: Array<{
      segment: string;
      total: number;
      open: number;
      won: number;
      lost: number;
      won_value_inr: string;
      pipeline_value_inr: string;
    }>;
  };
  kpis: {
    total_leads: number;
    open_leads: number;
    won_leads: number;
    pipeline_value_inr: string;
    won_value_inr: string;
    total_companies: number;
    domestic_companies: number;
    industrial_companies: number;
    total_contacts: number;
    pending_followups: number;
    overdue_followups: number;
    due_today_followups: number;
    active_products: number;
    sales_collections_inr: string;
    open_receivables_inr: string;
    my_logs_count: number;
    open_tasks?: number;
  };
  stage_breakdown: Array<{
    stage: LeadStage;
    label: string;
    count: number;
    value_inr: string;
  }>;
  source_breakdown?: Array<{
    source: string;
    label: string;
    count: number;
    value_inr: string;
  }>;
  upcoming_followups: FollowUpItem[];
  hot_leads: LeadItem[];
  recent_logs: AuditLogItem[];
}

export type TaskStatus = 'Backlog' | 'To Do' | 'In Progress' | 'In Review' | 'Done';
export type TaskType = 'Task' | 'Campaign' | 'Proposal' | 'Site Visit' | 'Client Issue' | 'Follow-up';
export type TaskPriority = 'Low' | 'Medium' | 'High' | 'Critical';

export interface TaskChecklistItem {
  id: string;
  text: string;
  done: boolean;
}

export interface SalesTaskCommentItem {
  id: number;
  task: number;
  author: number | null;
  author_name: string;
  body: string;
  created_at: string;
}

export interface SalesTaskItem {
  id: number;
  task_key: string;
  title: string;
  description: string;
  task_type: TaskType;
  status: TaskStatus;
  priority: TaskPriority;
  labels: string;
  story_points: number;
  due_date: string | null;
  lead: number | null;
  lead_code: string;
  lead_title: string;
  company: number | null;
  company_name: string;
  company_type: CompanyType | '';
  assignee: number | null;
  assignee_name: string;
  reporter: number | null;
  reporter_name: string;
  checklist: TaskChecklistItem[];
  comments: SalesTaskCommentItem[];
  timing_state: string;
  delta_days: number | null;
  completed_at: string | null;
  created_at: string;
  updated_at: string;
}

// ---- Quotations & Owner approvals ----

export type QuoteStatus = 'Draft' | 'Submitted' | 'Approved' | 'Accepted' | 'Superseded' | 'Rejected';

export interface QuotationItem {
  id: number;
  quote_number: string;
  version: number;
  lead: number | null;
  lead_code: string;
  project: number;
  project_code: string;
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
  enquiry_ref: string;
  enquiry_date: string | null;
  delivery_term: string;
  despatch_mode: string;
  vendor_code: string;
  payment_mode: string;
  payment_term: string;
  quote_validity: string;
  destination: string;
  ship_to: string;
  extra_lines: Array<{ description: string; amount: string }>;
  status: QuoteStatus;
  notes: string;
  approved_by: number | null;
  approved_by_name: string;
  approved_at: string | null;
  submitted_at: string | null;
  rejection_reason: string;
  rejected_by: number | null;
  rejected_by_name: string;
  rejected_at: string | null;
  converted_order_id: number | null;
  created_at: string;
  created_by: number | null;
  created_by_name: string;
}

export interface PendingApproval {
  kind: 'quotation';
  id: number;
  reference: string;
  title: string;
  counterparty: string;
  amount_inr: string;
  requested_by: string;
  requested_at: string;
  waiting_hours: number;
  quotation: QuotationItem;
}

export interface ApprovalDecision {
  kind: 'quotation';
  id: number;
  reference: string;
  title: string;
  counterparty: string;
  amount_inr: string;
  decision: 'Approved' | 'Sent back';
  decided_by: string;
  decided_at: string;
  note: string;
}

export interface ApprovalsResponse {
  counts: { quotations: number; design: number; total: number };
  pending: PendingApproval[];
  /** Drawings and BOMs from the Design department. */
  design: OwnerWaiting[];
  recent: ApprovalDecision[];
}

export interface StaffUser {
  id: number;
  username: string;
  first_name: string;
  last_name: string;
  full_name: string;
  email: string;
  roles: RoleName[];
  primary_role: RoleName | string;
  is_active: boolean;
  last_login: string | null;
  date_joined: string;
}

export interface RoleInfo {
  name: RoleName;
  description: string;
  active_users: number;
}

export interface OwnerException {
  id: string;
  category: string;
  category_label: string;
  title: string;
  reference: string;
  severity: string;
  timing_badge: string;
  status_labels: string[];
  due_date: string | null;
  due_label: string;
  blocker_text: string;
  priority_rank: number;
  owner: string;
  last_update: string;
  next_action: string;
}

export interface OwnerDashboardData {
  effective_today: string;
  kpis: {
    active_projects: number;
    material_to_issue_alerts: number;
    purchase_shortages: number;
    pending_qc_qty: string;
    pending_rework_qty: string;
    open_exceptions: number;
    open_receivables_inr: string;
  };
  counts_by_category: Record<string, number>;
  exceptions: OwnerException[];
}

export interface LeadIndiaMart {
  query_id: string;
  query_type: string;
  received_at: string;
  due_at: string;
  contacted: boolean;
  product_name: string;
  message: string;
  sender_city: string;
  sender_state: string;
  enquiry_count: number;
  is_test: boolean;
}

export interface IndiaMartSettingsData {
  is_enabled: boolean;
  test_mode: boolean;
  has_key: boolean;
  key_hint: string;
  sync_interval_minutes: number;
  alert_after_hours: number;
  assignment_pool: number[];
  assignment_mode: 'week' | 'lead';
  week_start_day: number;
  week_person: number | null;
  week_plan: Array<{ start: string; end: string; name: string }>;
  pool_options: Array<{ id: number; name: string; username: string }>;
  next_assignee_name: string;
  last_synced_at: string | null;
  last_sync_ok: boolean;
  last_sync_message: string;
  next_sync_at: string | null;
  test_enquiries: number;
}

export type IndiaMartStatus = 'waiting' | 'overdue' | 'contacted';

export interface IndiaMartEnquiryRow {
  id: number;
  query_id: string;
  query_type: string;
  query_type_label: string;
  query_time: string | null;
  received_at: string;
  due_at: string;
  sender_name: string;
  sender_mobile: string;
  sender_email: string;
  sender_company: string;
  sender_city: string;
  sender_state: string;
  product_name: string;
  message: string;
  receiver_mobile: string;
  lead_id: number | null;
  lead_code: string;
  lead_stage: string;
  assigned_to: number | null;
  assigned_to_name: string;
  reason: string;
  reason_label: string;
  status: IndiaMartStatus;
  first_contacted_at: string | null;
  response_minutes: number | null;
  is_test: boolean;
}

export interface IndiaMartSummary {
  today: number;
  this_month: number;
  waiting: number;
  overdue: number;
  contacted_this_month: number;
  avg_response_minutes: number | null;
  alert_after_hours: number;
  by_person: Array<{
    id: number | null;
    name: string;
    assigned: number;
    contacted: number;
    overdue: number;
    avg_response_minutes: number | null;
  }>;
}

export interface IndiaMartSyncResult {
  fetched: number;
  created: number;
  joined: number;
  skipped: number;
  unassigned: number;
  ok: boolean;
  message: string;
  settings: IndiaMartSettingsData;
}

export interface LeadPaymentSummary {
  deal_value_inr: string | null;
  advance_percent: string | null;
  advance_asked_inr: string | null;
  received_inr: string;
  verified_inr: string;
  pending_verification_inr: string;
  remaining_inr: string | null;
  advance_due_inr: string | null;
  paid_percent: number | null;
  payments: Array<{ id: number; number: string; amount_inr: string; date: string; method: string; paid_to: string; reference_no: string; status: string }>;
}
