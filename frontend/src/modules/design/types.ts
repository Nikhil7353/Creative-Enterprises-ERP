export type JobStatus =
  | 'New'
  | 'In Progress'
  | 'Drawing With Owner'
  | 'Drawing With Customer'
  | 'Changes Needed'
  | 'Make BOM'
  | 'BOM With Owner'
  | 'Ready'
  | 'Not Needed';

export interface DesignFile {
  id: number;
  name: string;
  size: number;
  viewable: boolean;
  uploaded_by?: string;
  created_at: string;
}

export interface JobRow {
  id: number;
  job_code: string;
  title: string;
  customer_name: string;
  quantity: string;
  status: JobStatus;
  on_hold: boolean;
  priority: 'Normal' | 'High' | 'Urgent';
  due_date: string | null;
  days_left: number | null;
  designer: number | null;
  designer_name: string;
  salesperson: string;
  lead: number | null;
  lead_code: string;
  order_number: string;
  revision: string;
  revision_status: string;
  created_at: string;
  updated_at: string;
}

export type RevisionStatus = 'Draft' | 'With Owner' | 'Sent Back' | 'With Customer' | 'Customer Changes' | 'Approved';

export interface Revision {
  id: number;
  number: number;
  label: string;
  status: RevisionStatus;
  note: string;
  created_by: string;
  created_at: string;
  submitted_at: string | null;
  owner_by: string;
  owner_at: string | null;
  owner_note: string;
  customer_by: string;
  customer_at: string | null;
  customer_note: string;
  files: DesignFile[];
}

export interface JobDetail extends JobRow {
  dimensions: string;
  load_capacity: string;
  material: string;
  finish: string;
  wheel_details: string;
  brief: string;
  skip_reason: string;
  hold_reason: string;
  references: DesignFile[];
  revisions: Revision[];
  bom_summary: { id: number; version: number; status: BomStatus } | null;
  can: { edit_brief: boolean; draw: boolean; decide: boolean; record_customer: boolean; see_bom: boolean; assign: boolean };
}

export type MaterialForm =
  | 'count' | 'square_pipe' | 'rect_pipe' | 'round_pipe' | 'round_bar' | 'square_bar' | 'flat' | 'angle' | 'sheet' | 'mesh' | 'powder';

export interface Material {
  id: number;
  code: string;
  name: string;
  form: MaterialForm;
  form_label: string;
  grade: string;
  unit_code: string;
  size_a_mm: number;
  size_b_mm: number;
  thickness_mm: number;
  density_kg_m3: number;
  chart_weight: number;
  stock_length_mm: number;
  stock_width_mm: number;
  coat_microns: number;
  wastage_percent: number;
  unit_weight: number | null;
  problem: string;
  is_active: boolean;
  /** Only the Owner gets this. */
  standard_cost_inr?: string;
  free_stock?: string;
  size_locked?: boolean;
}

export interface MaterialsResponse {
  materials: Material[];
  forms: Array<{ value: MaterialForm; label: string }>;
  units: Array<{ code: string; name: string }>;
}

export type BomStatus = 'Draft' | 'With Owner' | 'Approved' | 'Archived';

export interface CalculatedLine {
  item: number;
  problem: string;
  unit_weight: number | null;
  base_qty: string;
  qty_per_unit: string;
  order_qty: string;
  whole_count: number;
  whole_label: string;
  need_qty: string;
  in_stock: string;
  short_qty: string;
  short_whole: number;
  area_m2: number;
  unit_cost?: string;
  cost?: string;
}

export interface Calculated {
  lines: CalculatedLine[];
  totals: {
    weight_kg: number;
    order_weight_kg: number;
    area_m2: number;
    order_area_m2: number;
    short_items: number;
    problems: number;
    cost?: string;
    order_cost?: string;
    no_price?: string[];
  };
}

export interface Bom {
  id: number;
  bom_code: string;
  version: number;
  status: BomStatus;
  notes: string;
  job: number;
  quantity: string;
  sent_back_reason: string;
  submitted_at: string | null;
  created_by: string;
  approved_by: string;
  approved_at: string | null;
  drawing_outdated: boolean;
  drawing_approved: boolean;
  lines: Array<{
    material: Material;
    item: number;
    wastage_percent: number;
    coated: boolean;
    base_qty: number;
    operation_step: string;
    notes: string;
    pieces: Array<{ label: string; length_mm: number; width_mm: number; count: number }>;
  }>;
  calculated: Calculated;
}

export interface JobBom {
  bom: Bom | null;
  versions: Array<{ id: number; version: number; status: BomStatus; approved_at: string | null }>;
}

export interface BomRow {
  id: number;
  bom_code: string;
  version: number;
  status: BomStatus;
  job: number;
  job_code: string;
  title: string;
  customer_name: string;
  quantity: string;
  lines: number;
  created_at: string;
  approved_at: string | null;
}

export interface OwnerWaiting {
  kind: 'drawing' | 'bom';
  id: number;
  job_id: number;
  job_code: string;
  reference: string;
  title: string;
  customer_name: string;
  requested_by: string;
  requested_at: string;
  waiting_hours: number;
}

export interface CustomerWaiting {
  id: number;
  job_id: number;
  job_code: string;
  reference: string;
  title: string;
  customer_name: string;
  salesperson: string;
  since: string | null;
  waiting_hours: number;
}
