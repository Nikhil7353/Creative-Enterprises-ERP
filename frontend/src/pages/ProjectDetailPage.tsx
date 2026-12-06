import React, { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowLeft,
  CalendarClock,
  Check,
  Download,
  Lock,
  Plus,
  RefreshCw,
  Sparkles,
  Unlock,
} from 'lucide-react';
import { api } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import {
  EmptyState,
  ErrorBanner,
  LoadingState,
  Modal,
  PageHeader,
  StatusBadge,
  TimingBadge,
  formatINR,
} from '../components/UI';
import type { MilestoneItem, ProjectSummary, QuotationItem, RequirementItem, UserSummary } from '../types/erp';

interface ProductOpt {
  id: number;
  code: string;
  name: string;
  unit: number;
  unit_code: string;
  default_dimensions: string;
  default_load_capacity: string;
  default_finish: string;
  default_wheel_details: string;
  base_selling_price_inr: string;
}

interface UnitOpt {
  id: number;
  code: string;
  name: string;
}

interface ProjectDetail extends ProjectSummary {
  requirements: RequirementItem[];
  milestones: MilestoneItem[];
  tasks: Array<{ id: number; milestone: number | null; title: string; assignee: number | null; assignee_name: string; due_date: string | null; status: string; notes: string }>;
  notes: Array<{ id: number; author_name: string; note: string; created_at: string }>;
  reschedule_logs: Array<{
    id: number;
    entity_type: string;
    old_date: string | null;
    new_date: string;
    reason: string;
    editor_name: string;
    approved_by_name: string;
    timestamp: string;
  }>;
  delivery_date_requests: Array<{
    id: number;
    old_date: string | null;
    requested_new_date: string;
    reason: string;
    status: string;
    requested_by_name: string;
  }>;
  linked_records: {
    quotations: Array<{ id: number; quote_number: string; version: number; status: string; selling_price_inr: string; promised_delivery_date: string | null }>;
    sales_orders: Array<{ id: number; order_number: string; product_name: string; quantity: string; unit_code: string; status: string; selling_price_inr: string }>;
    work_orders: Array<{ id: number; wo_number: string; sales_order_id: number; order_number: string; planned_qty: string; completed_qty: string; status: string }>;
    qc_records: Array<{ id: number; work_order_id: number; sales_order_id: number; inspected_qty: string; accepted_qty: string; rejected_qty: string; is_reinspection: boolean; inspected_at: string }>;
    shipments: Array<{ id: number; shipment_number: string; sales_order_id: number; shipped_qty: string; status: string }>;
    invoices: Array<{ id: number; invoice_number: string; sales_order_id: number; total_amount_inr: string; open_balance_inr: string; status: string }>;
    purchase_orders: Array<{ id: number; po_number: string; vendor_code: string; vendor_name: string; status: string; promised_date: string | null }>;
  };
}

type ProjectTab = 'requirements' | 'milestones' | 'orders' | 'activity';

const VALID_TABS = new Set<ProjectTab>(['requirements', 'milestones', 'orders', 'activity']);
const PROJECT_STATUSES = ['New', 'In Review', 'Active', 'Blocked', 'Completed', 'Cancelled'] as const;

function resolveMediaHref(raw: string | null): string {
  if (!raw) return '';
  if (raw.startsWith('http://') || raw.startsWith('https://')) {
    try {
      const u = new URL(raw);
      return u.pathname;
    } catch {
      return raw;
    }
  }
  return raw;
}

function MarginSummary({
  mat,
  labor,
  outside,
  selling,
}: {
  mat: string;
  labor: string;
  outside: string;
  selling: string;
}) {
  const estTotal = (Number(mat) || 0) + (Number(labor) || 0) + (Number(outside) || 0);
  const price = Number(selling) || 0;
  const margin = price - estTotal;
  const pct = price > 0 ? (margin / price) * 100 : 0;
  return (
    <div
      style={{
        padding: '10px 12px',
        backgroundColor: margin < 0 ? '#FFF4E8' : '#F8FAFC',
        border: margin < 0 ? '1px solid #FDBA74' : '1px solid #dbe3ee',
        borderRadius: 6,
        display: 'flex',
        justifyContent: 'space-between',
        flexWrap: 'wrap',
        gap: 10,
        fontSize: 12,
      }}
    >
      <span>
        <strong>Est. Total Cost:</strong> <span className="num">{formatINR(estTotal)}</span>
      </span>
      <span style={{ color: margin < 0 ? '#C2410C' : '#15803d', fontWeight: 700 }}>
        Est. Margin: <span className="num">{formatINR(margin)}</span> ({pct.toFixed(1)}%)
      </span>
    </div>
  );
}

const EMPTY_REQ_FORM = {
  product: '',
  title: '',
  scope: '',
  quantity: '1',
  unit: '',
  dimensions: '',
  load_capacity: '',
  finish: '',
  material: '',
  wheel_details: '',
  site_details: '',
  drawing_reference: '',
  priority: 'High',
  assignee: '',
  reviewer: '',
  acceptance_criteria: '',
  due_date: '',
};

const EMPTY_QUOTE_FORM = {
  requirement: '',
  product: '',
  title: '',
  quantity: '1',
  unit: '',
  dimensions: '',
  load_capacity: '',
  finish: '',
  wheel_details: '',
  estimated_material_cost_inr: '0.00',
  estimated_labor_cost_inr: '0.00',
  estimated_outside_processing_cost_inr: '0.00',
  selling_price_inr: '',
  promised_delivery_date: '',
  notes: '',
};

export function ProjectDetailPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { user, hasRole } = useAuth();
  const { showSuccess, showError } = useToast();

  const initialTabParam = (searchParams.get('tab') || 'requirements') as ProjectTab;
  const [tab, setTab] = useState<ProjectTab>(VALID_TABS.has(initialTabParam) ? initialTabParam : 'requirements');

  const [project, setProject] = useState<ProjectDetail | null>(null);
  const [quotations, setQuotations] = useState<QuotationItem[]>([]);
  const [products, setProducts] = useState<ProductOpt[]>([]);
  const [units, setUnits] = useState<UnitOpt[]>([]);
  const [users, setUsers] = useState<UserSummary[]>([]);
  const [auditLogs, setAuditLogs] = useState<
    Array<{ id: number; timestamp: string; actor_username: string; actor_role: string; action: string; previous_state: string; new_state: string; reason: string }>
  >([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  // Modals & forms
  const [reqModal, setReqModal] = useState(false);
  const [msModal, setMsModal] = useState(false);
  const [quoteModal, setQuoteModal] = useState(false);
  const [blockModal, setBlockModal] = useState<MilestoneItem | null>(null);
  const [rescheduleTarget, setRescheduleTarget] = useState<{
    kind: 'milestone' | 'requirement';
    id: number;
    title: string;
    currentDate: string | null;
  } | null>(null);
  const [delChangeModal, setDelChangeModal] = useState(false);
  const [revModal, setRevModal] = useState<RequirementItem | null>(null);
  const [ownerModal, setOwnerModal] = useState(false);
  const [statusModal, setStatusModal] = useState(false);
  const [newOwnerId, setNewOwnerId] = useState('');
  const [statusForm, setStatusForm] = useState({ status: 'Active', reason: '', next_action: '' });
  const [taskModal, setTaskModal] = useState(false);
  const [taskForm, setTaskForm] = useState({ title: '', milestone: '', assignee: '', due_date: '', notes: '' });
  const [quoteRevModal, setQuoteRevModal] = useState<QuotationItem | null>(null);
  const [quoteRevForm, setQuoteRevForm] = useState({
    quantity: '',
    estimated_material_cost_inr: '',
    estimated_labor_cost_inr: '',
    estimated_outside_processing_cost_inr: '',
    selling_price_inr: '',
    promised_delivery_date: '',
    notes: '',
  });

  const [reqForm, setReqForm] = useState(EMPTY_REQ_FORM);
  const [drawingFile, setDrawingFile] = useState<File | null>(null);

  const [msForm, setMsForm] = useState({
    title: '',
    weight: '25',
    due_date: '',
    owner: '',
    next_action: '',
    depends_on: [] as number[],
  });

  const [quoteForm, setQuoteForm] = useState(EMPTY_QUOTE_FORM);

  const [blockReason, setBlockReason] = useState('');
  const [blockNext, setBlockNext] = useState('');
  const [rescheduleDate, setRescheduleDate] = useState('');
  const [rescheduleReason, setRescheduleReason] = useState('');
  const [delDate, setDelDate] = useState('');
  const [delReason, setDelReason] = useState('');
  const [noteInput, setNoteInput] = useState('');
  const [revForm, setRevForm] = useState({
    summary: '',
    quantity: '',
    dimensions: '',
    load_capacity: '',
    finish: '',
    cost_impact_inr: '0.00',
    schedule_impact_days: '0',
  });
  const [savingAction, setSavingAction] = useState(false);

  const selectTab = (next: ProjectTab) => {
    setTab(next);
    setSearchParams({ tab: next });
  };

  useEffect(() => {
    const t = searchParams.get('tab') as ProjectTab | null;
    if (t && VALID_TABS.has(t)) {
      setTab(t);
    }
  }, [searchParams]);

  const loadData = useCallback(async () => {
    if (!id) return;
    setError('');
    try {
      const [prj, qtnList, prdList, unitList, usrList, logs] = await Promise.all([
        api.get<ProjectDetail>(`/projects/list/${id}/`),
        api.get<QuotationItem[]>(`/sales/quotations/?project=${id}`),
        api.get<ProductOpt[]>('/masters/products/'),
        api.get<UnitOpt[]>('/masters/units/'),
        api.get<UserSummary[]>('/users/'),
        api.get<Array<{ id: number; timestamp: string; actor_username: string; actor_role: string; action: string; previous_state: string; new_state: string; reason: string }>>(`/audit-logs/?project_id_ref=${id}`),
      ]);
      setProject(prj);
      setQuotations(qtnList);
      setProducts(prdList);
      setUnits(unitList);
      setUsers(usrList);
      setAuditLogs(logs);

      const nosUnit = unitList.find((u) => u.code === 'nos') || unitList[0];
      if (!msForm.owner && usrList.length > 0) {
        const prodUsr = usrList.find((u) => u.primary_role === 'Production') || usrList[0];
        setMsForm((f) => ({ ...f, owner: String(prodUsr.id) }));
      }
      if (usrList.length > 0) {
        const ownerUsr = usrList.find((u) => u.primary_role === 'Owner') || usrList[0];
        const salesUsr = usrList.find((u) => u.primary_role === 'Sales') || usrList[0];
        setReqForm((f) => ({
          ...f,
          unit: f.unit || (nosUnit ? String(nosUnit.id) : ''),
          assignee: f.assignee || String(salesUsr.id),
          reviewer: f.reviewer || String(ownerUsr.id),
        }));
        setTaskForm((f) => ({ ...f, assignee: f.assignee || String(usrList[0].id) }));
      }
      setNewOwnerId(String(prj.owner));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load project.');
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    loadData();
    const onRefresh = () => loadData();
    window.addEventListener('ce-erp-refresh', onRefresh);
    return () => window.removeEventListener('ce-erp-refresh', onRefresh);
  }, [loadData]);

  function openNewRequirementModal() {
    const nosUnit = units.find((u) => u.code === 'nos') || units[0];
    const ownerUsr = users.find((u) => u.primary_role === 'Owner') || users[0];
    const salesUsr = users.find((u) => u.primary_role === 'Sales') || users[0];
    setDrawingFile(null);
    setReqForm({
      ...EMPTY_REQ_FORM,
      unit: nosUnit ? String(nosUnit.id) : '',
      assignee: salesUsr ? String(salesUsr.id) : '',
      reviewer: ownerUsr ? String(ownerUsr.id) : '',
    });
    setReqModal(true);
  }

  function fillRequirementDemoSample() {
    const wmt = products.find((p) => p.code === 'PRD-WMT-20') || products[0];
    const nosUnit = units.find((u) => u.code === 'nos') || units[0];
    setReqForm((f) => ({
      ...f,
      product: wmt ? String(wmt.id) : '',
      title: '20 Custom Heavy-Duty Wire-Mesh Trolleys',
      scope: 'Fabricate and supply 20 heavy-duty 4-sided collapsible wire-mesh warehouse trolleys.',
      quantity: '20',
      unit: wmt ? String(wmt.unit) : (nosUnit ? String(nosUnit.id) : f.unit),
      dimensions: wmt?.default_dimensions || '1200 x 800 x 1500 mm',
      load_capacity: wmt?.default_load_capacity || '500 kg UDL',
      finish: wmt?.default_finish || 'Epoxy Powder Coated RAL 5010 (Gentian Blue)',
      material: 'MS CRCA 25x25x1.6mm Tube + 50x50x3mm Welded Mesh',
      wheel_details: wmt?.default_wheel_details || '2x 150mm PU Swivel + 2x 150mm PU Brake Castors',
      site_details: 'Sahyadri Logistics Chakan Hub, Dock 3-8',
      drawing_reference: 'DRG-CE-WMT-2026-01',
      acceptance_criteria: '500 kg static load check, zero weld burr, smooth brake lock engagement.',
    }));
  }

  function applyRequirementToQuoteForm(req: RequirementItem, base: typeof EMPTY_QUOTE_FORM) {
    return {
      ...base,
      requirement: String(req.id),
      product: req.product ? String(req.product) : base.product,
      title: req.title,
      quantity: req.quantity,
      unit: String(req.unit),
      dimensions: req.dimensions,
      load_capacity: req.load_capacity,
      finish: req.finish,
      wheel_details: req.wheel_details,
    };
  }

  function openNewQuotationModal(req?: RequirementItem) {
    const nosUnit = units.find((u) => u.code === 'nos') || units[0];
    const defaultReq =
      req ||
      project?.requirements.find((r) => r.status === 'Approved') ||
      project?.requirements[0];
    const base = {
      ...EMPTY_QUOTE_FORM,
      unit: nosUnit ? String(nosUnit.id) : '',
      promised_delivery_date: project?.committed_delivery_date || '',
    };
    setQuoteForm(defaultReq ? applyRequirementToQuoteForm(defaultReq, base) : { ...base, title: project?.title || '' });
    setQuoteModal(true);
  }

  function fillQuotationDemoPricing() {
    const wmt = products.find((p) => p.code === 'PRD-WMT-20') || products[0];
    const nosUnit = units.find((u) => u.code === 'nos') || units[0];
    setQuoteForm((f) => ({
      ...f,
      product: f.product || (wmt ? String(wmt.id) : ''),
      unit: f.unit || (wmt ? String(wmt.unit) : nosUnit ? String(nosUnit.id) : ''),
      title: f.title || '20 Custom Wire-Mesh Warehouse Trolleys',
      quantity: f.quantity === '1' || !f.quantity ? '20' : f.quantity,
      dimensions: f.dimensions || '1200 x 800 x 1500 mm',
      load_capacity: f.load_capacity || '500 kg UDL',
      finish: f.finish || 'Epoxy Powder Coated RAL 5010',
      wheel_details: f.wheel_details || '2x 150mm PU Swivel + 2x 150mm PU Brake Castors',
      estimated_material_cost_inr: '94360.00',
      estimated_labor_cost_inr: '14400.00',
      estimated_outside_processing_cost_inr: '4000.00',
      selling_price_inr: '290000.00',
      notes: 'Includes Pune MIDC road delivery.',
    }));
  }

  async function submitRequirement(e: React.FormEvent) {
    e.preventDefault();
    if (!project) return;
    setSavingAction(true);
    try {
      const fd = new FormData();
      fd.append('project', String(project.id));
      if (reqForm.product) fd.append('product', reqForm.product);
      fd.append('title', reqForm.title);
      fd.append('scope', reqForm.scope);
      fd.append('quantity', reqForm.quantity);
      fd.append('unit', reqForm.unit);
      fd.append('dimensions', reqForm.dimensions);
      fd.append('load_capacity', reqForm.load_capacity);
      fd.append('finish', reqForm.finish);
      fd.append('material', reqForm.material);
      fd.append('wheel_details', reqForm.wheel_details);
      fd.append('site_details', reqForm.site_details);
      fd.append('drawing_reference', reqForm.drawing_reference);
      fd.append('priority', reqForm.priority);
      if (reqForm.assignee) fd.append('assignee', reqForm.assignee);
      if (reqForm.reviewer) fd.append('reviewer', reqForm.reviewer);
      fd.append('acceptance_criteria', reqForm.acceptance_criteria);
      if (reqForm.due_date) fd.append('due_date', reqForm.due_date);
      if (drawingFile) fd.append('drawing_file', drawingFile);
      await api.post('/projects/requirements/', fd);
      showSuccess('Requirement captured and project owner notified.');
      setReqModal(false);
      setDrawingFile(null);
      loadData();
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Failed to create requirement');
    } finally {
      setSavingAction(false);
    }
  }

  async function handleReqAction(reqId: number, action: 'submit_for_review' | 'approve') {
    try {
      await api.post(`/projects/requirements/${reqId}/${action}/`, {});
      showSuccess(action === 'approve' ? 'Requirement approved and signed-off baseline stored.' : 'Submitted for review.');
      loadData();
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Action failed');
    }
  }

  async function submitRevision(e: React.FormEvent) {
    e.preventDefault();
    if (!revModal) return;
    setSavingAction(true);
    try {
      const changes: Record<string, string> = {};
      if (revForm.quantity.trim()) changes.quantity = revForm.quantity.trim();
      if (revForm.dimensions.trim()) changes.dimensions = revForm.dimensions.trim();
      if (revForm.load_capacity.trim()) changes.load_capacity = revForm.load_capacity.trim();
      if (revForm.finish.trim()) changes.finish = revForm.finish.trim();
      await api.post(`/projects/requirements/${revModal.id}/log_revision/`, {
        summary: revForm.summary,
        changes_json: changes,
        cost_impact_inr: revForm.cost_impact_inr,
        schedule_impact_days: Number(revForm.schedule_impact_days || 0),
      });
      showSuccess('Scope revision logged for approval.');
      setRevModal(null);
      loadData();
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Failed to log revision');
    } finally {
      setSavingAction(false);
    }
  }

  async function approveRevision(reqId: number, revId: number) {
    try {
      await api.post(`/projects/requirements/${reqId}/approve_revision/`, { revision_id: revId });
      showSuccess('Revision approved and baseline updated.');
      loadData();
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Failed to approve revision');
    }
  }

  async function createMilestone(e: React.FormEvent) {
    e.preventDefault();
    if (!project) return;
    setSavingAction(true);
    try {
      await api.post('/projects/milestones/', {
        project: project.id,
        title: msForm.title,
        weight: msForm.weight,
        due_date: msForm.due_date,
        owner: Number(msForm.owner),
        next_action: msForm.next_action,
        depends_on: msForm.depends_on,
      });
      showSuccess('Weighted milestone added.');
      setMsModal(false);
      setMsForm({ ...msForm, title: '', next_action: '', depends_on: [] });
      loadData();
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Failed to add milestone');
    } finally {
      setSavingAction(false);
    }
  }

  async function completeMilestone(msId: number) {
    try {
      await api.post(`/projects/milestones/${msId}/complete/`, {});
      showSuccess('Milestone marked complete — progress updated and pending reminders stopped.');
      loadData();
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Cannot complete milestone');
    }
  }

  async function submitBlockToggle(e: React.FormEvent) {
    e.preventDefault();
    if (!blockModal) return;
    setSavingAction(true);
    try {
      const targetBlock = !blockModal.is_blocked;
      await api.post(`/projects/milestones/${blockModal.id}/toggle_block/`, {
        is_blocked: targetBlock,
        blocker_reason: targetBlock ? blockReason : '',
        next_action: blockNext,
      });
      showSuccess(targetBlock ? 'Milestone flagged Blocked.' : 'Milestone blocker resolved.');
      setBlockModal(null);
      loadData();
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Failed to update blocker');
    } finally {
      setSavingAction(false);
    }
  }

  async function submitReschedule(e: React.FormEvent) {
    e.preventDefault();
    if (!rescheduleTarget) return;
    setSavingAction(true);
    try {
      const url =
        rescheduleTarget.kind === 'milestone'
          ? `/projects/milestones/${rescheduleTarget.id}/reschedule/`
          : `/projects/requirements/${rescheduleTarget.id}/reschedule/`;
      await api.post(url, {
        new_date: rescheduleDate,
        reason: rescheduleReason,
      });
      showSuccess(
        rescheduleTarget.kind === 'milestone'
          ? 'Milestone rescheduled and superseded reminders cleared.'
          : 'Requirement due date rescheduled and superseded reminders cleared.'
      );
      setRescheduleTarget(null);
      loadData();
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Failed to reschedule');
    } finally {
      setSavingAction(false);
    }
  }

  async function submitDeliveryDateRequest(e: React.FormEvent) {
    e.preventDefault();
    if (!project) return;
    setSavingAction(true);
    try {
      await api.post(`/projects/list/${project.id}/request_delivery_change/`, {
        new_date: delDate,
        reason: delReason,
      });
      showSuccess('Committed delivery date change submitted for Owner approval.');
      setDelChangeModal(false);
      loadData();
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Failed to request delivery date change');
    } finally {
      setSavingAction(false);
    }
  }

  async function decideDeliveryChange(reqId: number, decision: 'Approved' | 'Rejected') {
    if (!project) return;
    try {
      await api.post(`/projects/list/${project.id}/approve_delivery_change/`, {
        request_id: reqId,
        decision,
      });
      showSuccess(`Delivery date change ${decision.toLowerCase()}.`);
      loadData();
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Approval action failed');
    }
  }

  async function createQuotation(e: React.FormEvent) {
    e.preventDefault();
    if (!project) return;
    setSavingAction(true);
    try {
      await api.post('/sales/quotations/', {
        project: project.id,
        requirement: quoteForm.requirement ? Number(quoteForm.requirement) : null,
        customer: project.customer,
        product: quoteForm.product ? Number(quoteForm.product) : null,
        title: quoteForm.title,
        quantity: quoteForm.quantity,
        unit: Number(quoteForm.unit),
        dimensions: quoteForm.dimensions,
        load_capacity: quoteForm.load_capacity,
        finish: quoteForm.finish,
        wheel_details: quoteForm.wheel_details,
        estimated_material_cost_inr: quoteForm.estimated_material_cost_inr,
        estimated_labor_cost_inr: quoteForm.estimated_labor_cost_inr,
        estimated_outside_processing_cost_inr: quoteForm.estimated_outside_processing_cost_inr,
        selling_price_inr: quoteForm.selling_price_inr,
        promised_delivery_date: quoteForm.promised_delivery_date || null,
        notes: quoteForm.notes,
      });
      showSuccess('Quotation draft created.');
      setQuoteModal(false);
      selectTab('orders');
      loadData();
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Failed to create quotation');
    } finally {
      setSavingAction(false);
    }
  }

  async function quoteAction(qId: number, action: 'submit' | 'approve' | 'accept' | 'create_revision' | 'convert_to_order') {
    try {
      const res = await api.post<{ id?: number; order_number?: string }>(`/sales/quotations/${qId}/${action}/`, {});
      if (action === 'convert_to_order' && res.id) {
        showSuccess(`Converted to Sales Order ${res.order_number} with agreed specs & cost snapshot!`);
        navigate(`/orders/${res.id}`);
        return;
      }
      showSuccess(`Quotation updated (${action.replace('_', ' ')}).`);
      loadData();
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Quotation action failed');
    }
  }

  async function addNote(e: React.FormEvent) {
    e.preventDefault();
    if (!project || !noteInput.trim()) return;
    try {
      await api.post(`/projects/list/${project.id}/add_note/`, { note: noteInput.trim() });
      setNoteInput('');
      showSuccess('Progress note posted.');
      loadData();
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Failed to add note');
    }
  }

  async function saveOwnerReassignment(e: React.FormEvent) {
    e.preventDefault();
    if (!project || !newOwnerId) return;
    setSavingAction(true);
    try {
      await api.patch(`/projects/list/${project.id}/`, { owner: Number(newOwnerId) });
      showSuccess('Project owner updated.');
      setOwnerModal(false);
      loadData();
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Failed to reassign owner');
    } finally {
      setSavingAction(false);
    }
  }

  async function saveProjectStatus(e: React.FormEvent) {
    e.preventDefault();
    if (!project) return;
    setSavingAction(true);
    try {
      await api.post(`/projects/list/${project.id}/update_status/`, {
        status: statusForm.status,
        reason: statusForm.reason,
        next_action: statusForm.next_action,
      });
      showSuccess(`Project status updated to ${statusForm.status}.`);
      setStatusModal(false);
      loadData();
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Failed to update project status');
    } finally {
      setSavingAction(false);
    }
  }

  async function createTask(e: React.FormEvent) {
    e.preventDefault();
    if (!project) return;
    setSavingAction(true);
    try {
      await api.post('/projects/tasks/', {
        project: project.id,
        milestone: taskForm.milestone ? Number(taskForm.milestone) : null,
        title: taskForm.title,
        assignee: taskForm.assignee ? Number(taskForm.assignee) : null,
        due_date: taskForm.due_date || null,
        notes: taskForm.notes,
      });
      showSuccess('Project task added.');
      setTaskModal(false);
      setTaskForm({ ...taskForm, title: '', notes: '' });
      loadData();
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Failed to add task');
    } finally {
      setSavingAction(false);
    }
  }

  async function completeTask(taskId: number) {
    try {
      await api.patch(`/projects/tasks/${taskId}/`, { status: 'Completed' });
      showSuccess('Task marked complete.');
      loadData();
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Failed to update task');
    }
  }

  async function submitQuoteRevision(e: React.FormEvent) {
    e.preventDefault();
    if (!quoteRevModal) return;
    setSavingAction(true);
    try {
      await api.post(`/sales/quotations/${quoteRevModal.id}/create_revision/`, {
        quantity: quoteRevForm.quantity,
        estimated_material_cost_inr: quoteRevForm.estimated_material_cost_inr,
        estimated_labor_cost_inr: quoteRevForm.estimated_labor_cost_inr,
        estimated_outside_processing_cost_inr: quoteRevForm.estimated_outside_processing_cost_inr,
        selling_price_inr: quoteRevForm.selling_price_inr,
        promised_delivery_date: quoteRevForm.promised_delivery_date || null,
        notes: quoteRevForm.notes,
      });
      showSuccess('Quotation revision created.');
      setQuoteRevModal(null);
      loadData();
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Failed to create quotation revision');
    } finally {
      setSavingAction(false);
    }
  }

  if (loading && !project) return <LoadingState label="Loading project workspace..." />;
  if (error && !project) return <ErrorBanner message={error} onRetry={loadData} />;
  if (!project) return null;

  const canManageProject = hasRole('Sales');
  const canManageExecution = hasRole('Sales', 'Production');

  return (
    <div>
      <div style={{ marginBottom: 10 }}>
        <Link to="/projects" style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 13 }}>
          <ArrowLeft size={14} /> Back to All Projects
        </Link>
      </div>

      <PageHeader
        title={`${project.project_code} — ${project.title}`}
        subtitle={`${project.customer_name} · Owner: ${project.owner_name} · Received: ${project.received_date}`}
        actions={
          <>
            <StatusBadge status={project.status} />
            {project.linked_records.sales_orders[0] && (
              <Link
                to={`/orders/${project.linked_records.sales_orders[0].id}?tab=materials`}
                className="btn btn-secondary btn-sm"
              >
                Open {project.linked_records.sales_orders[0].order_number} Materials
              </Link>
            )}
            {canManageProject && (
              <>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => {
                    setStatusForm({ status: project.status, reason: '', next_action: project.next_action || '' });
                    setStatusModal(true);
                  }}
                >
                  Update Status
                </button>
                <button type="button" className="btn btn-secondary btn-sm" onClick={() => setOwnerModal(true)}>
                  Change Owner
                </button>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => {
                    setDelDate(project.committed_delivery_date || '');
                    setDelReason('');
                    setDelChangeModal(true);
                  }}
                >
                  Change Delivery Date
                </button>
              </>
            )}
          </>
        }
      />

      {project.description && (
        <div className="card" style={{ marginBottom: 14 }}>
          <div className="card-body" style={{ padding: '10px 16px', fontSize: 13, color: '#334155' }}>
            <strong>Customer Notes:</strong> {project.description}
          </div>
        </div>
      )}

      {/* Project Summary Strip */}
      <div className="kpi-grid">
        <div className="kpi-card">
          <div className="kpi-label">Work Progress</div>
          <div className="kpi-value num">
            {project.progress.progress_pct}%{' '}
            <span style={{ fontSize: 13, fontWeight: 500, color: '#475569' }}>
              ({project.progress.completed_count}/{project.progress.total_count} stages)
            </span>
          </div>
          <div style={{ height: 6, background: '#e2e8f0', borderRadius: 999, marginTop: 8, overflow: 'hidden' }}>
            <div
              style={{
                width: `${project.progress.progress_pct}%`,
                height: '100%',
                background:
                  project.status === 'Blocked'
                    ? '#C2410C'
                    : project.progress.progress_pct >= 100
                      ? '#15803d'
                      : '#1D4ED8',
              }}
            />
          </div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">Committed Customer Delivery</div>
          <div className="kpi-value num" style={{ fontSize: 18 }}>
            {project.committed_delivery_date || 'Not set'}
          </div>
          {project.committed_delivery_date && (
            <div style={{ marginTop: 4 }}>
              <TimingBadge timingState={project.delivery_timing_state} deltaDays={project.delivery_delta_days} />
            </div>
          )}
        </div>
        <div className={`kpi-card ${project.nearest_deadline?.is_blocked ? 'kpi-alert' : ''}`}>
          <div className="kpi-label">Next Deadline</div>
          {project.nearest_deadline ? (
            <>
              <div style={{ fontWeight: 700, fontSize: 15, marginTop: 4 }}>
                {project.nearest_deadline.title} ({project.nearest_deadline.due_date})
              </div>
              <div style={{ marginTop: 4 }}>
                <TimingBadge
                  timingState={project.nearest_deadline.timing_state}
                  deltaDays={project.nearest_deadline.delta_days}
                  isBlocked={project.nearest_deadline.is_blocked}
                />
              </div>
              {project.nearest_deadline.owner_name && (
                <div style={{ fontSize: 11, color: '#64748b', marginTop: 4 }}>
                  Owner: {project.nearest_deadline.owner_name}
                </div>
              )}
            </>
          ) : (
            <div style={{ marginTop: 6, color: '#64748b' }}>All open deadlines cleared</div>
          )}
        </div>
        <div className="kpi-card">
          <div className="kpi-label">Next Action</div>
          <div style={{ fontWeight: 600, fontSize: 13, marginTop: 6 }}>{project.next_action || '—'}</div>
          <div style={{ fontSize: 12, color: '#64748b', marginTop: 4 }}>{project.latest_update}</div>
        </div>
      </div>

      {/* Pending Delivery Date Change Approvals */}
      {project.delivery_date_requests.filter((d) => d.status === 'Pending').map((d) => (
        <div key={d.id} className="exception-box" style={{ marginBottom: 14, display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
          <div>
            <strong>Pending Committed Delivery Change:</strong> {d.old_date || 'Unset'} → {d.requested_new_date} · Reason: {d.reason} (by {d.requested_by_name})
          </div>
          {hasRole('Owner') && (
            <div className="row-actions">
              <button type="button" className="btn btn-primary btn-sm" onClick={() => decideDeliveryChange(d.id, 'Approved')}>
                Approve Delivery Date
              </button>
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => decideDeliveryChange(d.id, 'Rejected')}>
                Reject
              </button>
            </div>
          )}
        </div>
      ))}

      {/* Project Horizontal Tabs */}
      <div className="erp-tabs" role="tablist">
        <button type="button" className={`erp-tab ${tab === 'requirements' ? 'active' : ''}`} onClick={() => selectTab('requirements')}>
          Requirements ({project.requirements.length})
        </button>
        <button type="button" className={`erp-tab ${tab === 'milestones' ? 'active' : ''}`} onClick={() => selectTab('milestones')}>
          Work Stages ({project.milestones.length})
        </button>
        <button type="button" className={`erp-tab ${tab === 'orders' ? 'active' : ''}`} onClick={() => selectTab('orders')}>
          Quotes &amp; Linked Orders ({quotations.length} Quotes / {project.linked_records.sales_orders.length} Orders)
        </button>
        <button type="button" className={`erp-tab ${tab === 'activity' ? 'active' : ''}`} onClick={() => selectTab('activity')}>
          Activity Log ({auditLogs.length})
        </button>
      </div>

      {/* TAB 1: REQUIREMENTS */}
      {tab === 'requirements' && (
        <div className="card">
          <div className="card-header">
            <div>
              <h2 className="card-title">Customer Requirements &amp; Approved Specs</h2>
              <div style={{ fontSize: 12, color: '#475569' }}>New → In Review → Approved (saves an approved copy; later changes are tracked as revisions)</div>
            </div>
            {canManageProject && (
              <button type="button" className="btn btn-primary btn-sm" onClick={openNewRequirementModal}>
                <Plus size={15} /> Add Requirement
              </button>
            )}
          </div>
          <div className="card-body">
            {project.requirements.length === 0 ? (
              <EmptyState
                title="No requirements recorded yet"
                description="Capture dimensions, load capacity, finish, wheel details and acceptance criteria for this enquiry."
                action={
                  canManageProject && (
                    <button type="button" className="btn btn-primary" onClick={openNewRequirementModal}>
                      Capture Custom Requirement
                    </button>
                  )
                }
              />
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                {project.requirements.map((r) => {
                  const canApproveThisReq = r.status !== 'Approved' && (hasRole('Owner') || (user !== null && r.reviewer === user.id));
                  const drawingHref = resolveMediaHref(r.drawing_file);
                  return (
                    <div key={r.id} className="card" style={{ padding: 16, backgroundColor: r.status === 'Approved' ? '#fafcff' : '#ffffff' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 10 }}>
                        <div>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                            <strong>{r.req_code}</strong>
                            <span style={{ fontWeight: 700, fontSize: 15 }}>{r.title}</span>
                            <StatusBadge status={r.status} />
                            <span className="badge badge-slate">{r.priority} Priority</span>
                            {r.baseline_version > 0 && <span className="badge badge-blue">Approved Copy v{r.baseline_version}</span>}
                            {r.status !== 'Approved' && r.due_date && (
                              <TimingBadge timingState={r.timing_state} deltaDays={r.delta_days} />
                            )}
                          </div>
                          <div style={{ fontSize: 13, color: '#334155', marginTop: 6 }}>{r.scope}</div>
                          {r.approved_by_name && r.approved_at && (
                            <div style={{ fontSize: 11, color: '#15803d', marginTop: 4 }}>
                              Signed off by {r.approved_by_name} on {new Date(r.approved_at).toLocaleDateString('en-IN')}
                            </div>
                          )}
                        </div>
                        <div className="row-actions">
                          {r.status === 'New' && canManageProject && (
                            <button type="button" className="btn btn-secondary btn-sm" onClick={() => handleReqAction(r.id, 'submit_for_review')}>
                              Submit for Review
                            </button>
                          )}
                          {canApproveThisReq && (
                            <button type="button" className="btn btn-primary btn-sm" onClick={() => handleReqAction(r.id, 'approve')}>
                              <Check size={14} /> Approve Specs
                            </button>
                          )}
                          {r.status !== 'Approved' && canManageProject && (
                            <button
                              type="button"
                              className="btn btn-secondary btn-sm"
                              onClick={() => {
                                setRescheduleTarget({ kind: 'requirement', id: r.id, title: `${r.req_code} — ${r.title}`, currentDate: r.due_date });
                                setRescheduleDate(r.due_date || '');
                                setRescheduleReason('');
                              }}
                            >
                              <CalendarClock size={13} /> Reschedule
                            </button>
                          )}
                          {r.status === 'Approved' && canManageProject && (
                            <>
                              <button
                                type="button"
                                className="btn btn-secondary btn-sm"
                                onClick={() => {
                                  setRevModal(r);
                                  setRevForm({
                                    summary: '',
                                    quantity: r.quantity,
                                    dimensions: r.dimensions || '',
                                    load_capacity: r.load_capacity || '',
                                    finish: r.finish || '',
                                    cost_impact_inr: '0.00',
                                    schedule_impact_days: '0',
                                  });
                                }}
                              >
                                Log Revision
                              </button>
                              <button
                                type="button"
                                className="btn btn-primary btn-sm"
                                onClick={() => openNewQuotationModal(r)}
                              >
                                Create Quotation
                              </button>
                            </>
                          )}
                        </div>
                      </div>

                      <div className="form-grid" style={{ marginTop: 12, paddingTop: 12, borderTop: '1px solid #edf2f7', fontSize: 12 }}>
                        <div><strong>Qty:</strong> {r.quantity} {r.unit_code}</div>
                        <div><strong>Dimensions:</strong> {r.dimensions || '—'}</div>
                        <div><strong>Load Capacity:</strong> {r.load_capacity || '—'}</div>
                        <div><strong>Finish:</strong> {r.finish || '—'}</div>
                        <div><strong>Material:</strong> {r.material || '—'}</div>
                        <div><strong>Wheels:</strong> {r.wheel_details || '—'}</div>
                        <div>
                          <strong>Drawing:</strong> {r.drawing_reference || '—'}
                          {drawingHref && (
                            <>
                              {' '}
                              <a href={drawingHref} target="_blank" rel="noreferrer" style={{ inlineSize: 'auto', fontWeight: 600 }}>
                                <Download size={12} style={{ verticalAlign: 'middle' }} /> File
                              </a>
                            </>
                          )}
                        </div>
                        <div><strong>Inspection Check:</strong> {r.acceptance_criteria || '—'}</div>
                        <div><strong>Handled By:</strong> {r.assignee_name || '—'}</div>
                        <div><strong>Approved By:</strong> {r.reviewer_name || '—'}</div>
                        <div><strong>Site Details:</strong> {r.site_details || '—'}</div>
                        <div><strong>Due Date:</strong> {r.due_date || '—'}</div>
                      </div>

                      {r.baseline_version > 0 && r.signed_off_baseline && Object.keys(r.signed_off_baseline).length > 0 && (
                        <details style={{ marginTop: 10, fontSize: 12, color: '#475569' }}>
                          <summary style={{ cursor: 'pointer', fontWeight: 600, color: '#1D4ED8' }}>
                            View Approved Spec Copy (v{r.baseline_version})
                          </summary>
                          <div className="form-grid" style={{ marginTop: 8, padding: 10, background: '#f8fafc', borderRadius: 6, border: '1px solid #dbe3ee' }}>
                            {Object.entries(r.signed_off_baseline).map(([k, v]) => (
                              <div key={k}>
                                <strong>{k.replace(/_/g, ' ')}:</strong> {String(v || '—')}
                              </div>
                            ))}
                          </div>
                        </details>
                      )}

                      {r.revisions.length > 0 && (
                        <div style={{ marginTop: 10, paddingTop: 10, borderTop: '1px dashed #cbd5e1' }}>
                          <strong style={{ fontSize: 12 }}>Revision History:</strong>
                          {r.revisions.map((rev) => (
                            <div key={rev.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 12, marginTop: 4, flexWrap: 'wrap', gap: 6 }}>
                              <span>
                                Rev {rev.revision_number}: {rev.summary} (Cost: {formatINR(rev.cost_impact_inr)}, Schedule: {rev.schedule_impact_days}d)
                                {rev.requested_by_name && <span className="muted"> · by {rev.requested_by_name}</span>}
                              </span>
                              <div className="row-actions">
                                <StatusBadge status={rev.status} />
                                {rev.status === 'Pending' && hasRole('Owner') && (
                                  <button type="button" className="btn btn-primary btn-sm" onClick={() => approveRevision(r.id, rev.id)}>
                                    Approve Rev
                                  </button>
                                )}
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 2: MILESTONES */}
      {tab === 'milestones' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div className="card">
            <div className="card-header">
              <div>
                <h2 className="card-title">Work Stages, Dependencies &amp; Deadlines</h2>
                <div style={{ fontSize: 12, color: '#475569' }}>
                  Progress updates from completed stage weights. Blocked items show clearly alongside overdue dates.
                </div>
              </div>
              {canManageExecution && (
                <button type="button" className="btn btn-primary btn-sm" onClick={() => setMsModal(true)}>
                  <Plus size={15} /> Add Work Stage
                </button>
              )}
            </div>
            {project.milestones.length === 0 ? (
              <div className="card-body">
                <EmptyState title="No milestones added" description="Add weighted milestones (e.g. Fabrication, Coating, Dispatch) with dependencies." />
              </div>
            ) : (
              <div className="table-wrap">
                <table className="erp-table">
                  <thead>
                    <tr>
                      <th>Work Stage</th>
                      <th>Weight</th>
                      <th>Due Date</th>
                      <th>Due Status</th>
                      <th>Status</th>
                      <th>Owner</th>
                      <th>Blocker / Next Step</th>
                      {canManageExecution && <th>Actions</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {project.milestones.map((m) => (
                      <tr key={m.id} className={m.is_blocked || m.at_risk || m.timing_state === 'Overdue' ? 'row-exception' : undefined}>
                        <td>
                          <div style={{ fontWeight: 600 }}>{m.title}</div>
                          {m.description && <div style={{ fontSize: 11, color: '#475569', marginTop: 2 }}>{m.description}</div>}
                          {m.depends_on_titles.length > 0 && (
                            <div style={{ fontSize: 11, color: '#64748b' }}>Waiting on: {m.depends_on_titles.join(', ')}</div>
                          )}
                          {m.at_risk && (
                            <div style={{ fontSize: 11, color: '#C2410C', fontWeight: 600, marginTop: 2, display: 'flex', alignItems: 'center', gap: 4 }}>
                              <AlertTriangle size={12} /> {m.at_risk_reasons.join('; ')}
                            </div>
                          )}
                        </td>
                        <td className="num">{m.weight}</td>
                        <td className="num">{m.due_date}</td>
                        <td>
                          <TimingBadge timingState={m.timing_state} deltaDays={m.delta_days} isBlocked={m.is_blocked} atRisk={m.at_risk} />
                        </td>
                        <td><StatusBadge status={m.status} /></td>
                        <td>{m.owner_name}</td>
                        <td style={{ maxWidth: 230 }}>
                          {m.is_blocked && <div style={{ fontSize: 12, color: '#C2410C', fontWeight: 600 }}>{m.blocker_reason}</div>}
                          <div style={{ fontSize: 12 }}>{m.next_action || '—'}</div>
                        </td>
                        {canManageExecution && (
                          <td>
                            {m.status !== 'Completed' && m.status !== 'Cancelled' && (
                              <div className="row-actions">
                                <button
                                  type="button"
                                  className="btn btn-primary btn-sm"
                                  disabled={m.is_blocked}
                                  onClick={() => completeMilestone(m.id)}
                                  title={m.is_blocked ? 'Resolve blocker before completing' : 'Mark milestone complete'}
                                >
                                  <Check size={13} /> Complete
                                </button>
                                <button
                                  type="button"
                                  className={`btn btn-sm ${m.is_blocked ? 'btn-warning' : 'btn-secondary'}`}
                                  onClick={() => {
                                    setBlockModal(m);
                                    setBlockReason(m.blocker_reason || '');
                                    setBlockNext(m.next_action || '');
                                  }}
                                >
                                  {m.is_blocked ? <Unlock size={13} /> : <Lock size={13} />}
                                  {m.is_blocked ? 'Resolve Blocker' : 'Flag Blocked'}
                                </button>
                                <button
                                  type="button"
                                  className="btn btn-secondary btn-sm"
                                  onClick={() => {
                                    setRescheduleTarget({ kind: 'milestone', id: m.id, title: m.title, currentDate: m.due_date });
                                    setRescheduleDate(m.due_date);
                                    setRescheduleReason('');
                                  }}
                                >
                                  Reschedule
                                </button>
                              </div>
                            )}
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Project Tasks */}
          <div className="card">
            <div className="card-header">
              <h3 className="card-title">To-Do Checklist ({project.tasks.length})</h3>
              {canManageExecution && (
                <button type="button" className="btn btn-secondary btn-sm" onClick={() => setTaskModal(true)}>
                  <Plus size={14} /> Add To-Do
                </button>
              )}
            </div>
            {project.tasks.length === 0 ? (
              <div className="card-body"><div className="muted" style={{ fontSize: 13 }}>No granular tasks added yet.</div></div>
            ) : (
              <div className="table-wrap">
                <table className="erp-table">
                  <thead>
                    <tr>
                      <th>Task</th>
                      <th>Assignee</th>
                      <th>Due Date</th>
                      <th>Status</th>
                      {canManageExecution && <th></th>}
                    </tr>
                  </thead>
                  <tbody>
                    {project.tasks.map((t) => (
                      <tr key={t.id}>
                        <td>
                          <div style={{ fontWeight: 600 }}>{t.title}</div>
                          {t.notes && <div style={{ fontSize: 11, color: '#64748b' }}>{t.notes}</div>}
                        </td>
                        <td>{t.assignee_name || 'Unassigned'}</td>
                        <td className="num">{t.due_date || '—'}</td>
                        <td><StatusBadge status={t.status} /></td>
                        {canManageExecution && (
                          <td>
                            {t.status !== 'Completed' && (
                              <button type="button" className="btn btn-primary btn-sm" onClick={() => completeTask(t.id)}>
                                Complete
                              </button>
                            )}
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Progress Notes & Reschedule Logs */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: 16 }}>
            <div className="card">
              <div className="card-header"><h3 className="card-title">Project Progress Notes</h3></div>
              <div className="card-body">
                {canManageExecution && (
                  <form onSubmit={addNote} style={{ display: 'flex', gap: 8, marginBottom: 12 }}>
                    <input
                      className="input"
                      placeholder="Post a progress note..."
                      value={noteInput}
                      onChange={(e) => setNoteInput(e.target.value)}
                    />
                    <button type="submit" className="btn btn-primary btn-sm">Post</button>
                  </form>
                )}
                {project.notes.length === 0 ? (
                  <div className="muted" style={{ fontSize: 13 }}>No progress notes posted yet.</div>
                ) : (
                  project.notes.map((n) => (
                    <div key={n.id} style={{ padding: '8px 0', borderBottom: '1px solid #f1f5f9', fontSize: 13 }}>
                      <div><strong>{n.author_name}</strong> <span className="muted" style={{ fontSize: 11 }}>{new Date(n.created_at).toLocaleString('en-IN')}</span></div>
                      <div>{n.note}</div>
                    </div>
                  ))
                )}
              </div>
            </div>

            <div className="card">
              <div className="card-header"><h3 className="card-title">Date Change History</h3></div>
              <div className="card-body">
                {project.reschedule_logs.length === 0 ? (
                  <div className="muted" style={{ fontSize: 13 }}>No date changes recorded.</div>
                ) : (
                  project.reschedule_logs.map((rl) => (
                    <div key={rl.id} style={{ padding: '8px 0', borderBottom: '1px solid #f1f5f9', fontSize: 12 }}>
                      <div>
                        <strong>{rl.entity_type}:</strong> {rl.old_date || '—'} → {rl.new_date} · <em>{rl.reason}</em>
                      </div>
                      <div className="muted" style={{ fontSize: 11, marginTop: 2 }}>
                        Edited by {rl.editor_name}
                        {rl.approved_by_name ? ` · Approved by ${rl.approved_by_name}` : ''}
                        {rl.timestamp ? ` · ${new Date(rl.timestamp).toLocaleString('en-IN')}` : ''}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: LINKED ORDERS & QUOTES */}
      {tab === 'orders' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div className="card">
            <div className="card-header">
              <h2 className="card-title">Customer Quotations &amp; Revisions</h2>
              {canManageProject && (
                <button type="button" className="btn btn-primary btn-sm" onClick={() => openNewQuotationModal()}>
                  <Plus size={15} /> New Quotation
                </button>
              )}
            </div>
            {quotations.length === 0 ? (
              <div className="card-body">
                <EmptyState title="No quotations yet" description="Create a quotation with estimated material, labor, outside job-work and selling price." />
              </div>
            ) : (
              <div className="table-wrap">
                <table className="erp-table">
                  <thead>
                    <tr>
                      <th>Quote #</th>
                      <th>Qty &amp; Item</th>
                      <th>Est. Material</th>
                      <th>Est. Labor</th>
                      <th>Outside Job-Work</th>
                      <th>Selling Price</th>
                      <th>Promised Delivery</th>
                      <th>Status</th>
                      <th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {quotations.map((q) => (
                      <tr key={q.id}>
                        <td style={{ fontWeight: 700 }}>{q.quote_number} v{q.version}</td>
                        <td>
                          <div style={{ fontWeight: 600 }}>{q.title}</div>
                          <div style={{ fontSize: 12, color: '#64748b' }}>
                            {q.quantity} {q.unit_code}{q.dimensions ? ` · ${q.dimensions}` : ''}
                          </div>
                        </td>
                        <td className="num">{formatINR(q.estimated_material_cost_inr)}</td>
                        <td className="num">{formatINR(q.estimated_labor_cost_inr)}</td>
                        <td className="num">{formatINR(q.estimated_outside_processing_cost_inr)}</td>
                        <td className="num" style={{ fontWeight: 700 }}>{formatINR(q.selling_price_inr)}</td>
                        <td className="num">{q.promised_delivery_date || '—'}</td>
                        <td><StatusBadge status={q.status} /></td>
                        <td>
                          <div className="row-actions">
                            {q.status === 'Draft' && canManageProject && (
                              <button type="button" className="btn btn-secondary btn-sm" onClick={() => quoteAction(q.id, 'submit')}>Submit</button>
                            )}
                            {(q.status === 'Draft' || q.status === 'Submitted') && hasRole('Owner') && (
                              <button type="button" className="btn btn-primary btn-sm" onClick={() => quoteAction(q.id, 'approve')}>Approve</button>
                            )}
                            {q.status === 'Approved' && canManageProject && (
                              <button type="button" className="btn btn-primary btn-sm" onClick={() => quoteAction(q.id, 'accept')}>Mark Accepted</button>
                            )}
                            {q.status === 'Accepted' && !q.converted_order_id && canManageProject && (
                              <button type="button" className="btn btn-primary btn-sm" onClick={() => quoteAction(q.id, 'convert_to_order')}>
                                Convert to Sales Order
                              </button>
                            )}
                            {q.converted_order_id && (
                              <Link to={`/orders/${q.converted_order_id}`} className="btn btn-secondary btn-sm">Open Sales Order</Link>
                            )}
                            {q.status !== 'Superseded' && !q.converted_order_id && canManageProject && (
                              <button
                                type="button"
                                className="btn btn-secondary btn-sm"
                                onClick={() => {
                                  setQuoteRevModal(q);
                                  setQuoteRevForm({
                                    quantity: q.quantity,
                                    estimated_material_cost_inr: q.estimated_material_cost_inr,
                                    estimated_labor_cost_inr: q.estimated_labor_cost_inr,
                                    estimated_outside_processing_cost_inr: q.estimated_outside_processing_cost_inr,
                                    selling_price_inr: q.selling_price_inr,
                                    promised_delivery_date: q.promised_delivery_date || '',
                                    notes: q.notes || '',
                                  });
                                }}
                              >
                                <RefreshCw size={13} /> Revise
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <div className="card">
            <div className="card-header"><h2 className="card-title">Related Orders, Production, QC, Dispatch &amp; Bills</h2></div>
            <div className="card-body">
              <div className="form-grid">
                <div>
                  <strong style={{ fontSize: 13 }}>Sales Orders ({project.linked_records.sales_orders.length})</strong>
                  {project.linked_records.sales_orders.length === 0 ? (
                    <div className="muted" style={{ fontSize: 12, marginTop: 6 }}>None yet</div>
                  ) : (
                    project.linked_records.sales_orders.map((o) => (
                      <div key={o.id} style={{ marginTop: 6, padding: 10, border: '1px solid #dbe3ee', borderRadius: 6 }}>
                        <Link to={`/orders/${o.id}`} style={{ fontWeight: 700 }}>{o.order_number}</Link> — {o.quantity} {o.unit_code}
                        <div style={{ marginTop: 4 }}><StatusBadge status={o.status} /></div>
                      </div>
                    ))
                  )}
                </div>
                <div>
                  <strong style={{ fontSize: 13 }}>Work Orders ({project.linked_records.work_orders.length})</strong>
                  {project.linked_records.work_orders.length === 0 ? (
                    <div className="muted" style={{ fontSize: 12, marginTop: 6 }}>None yet</div>
                  ) : (
                    project.linked_records.work_orders.map((w) => (
                      <div key={w.id} style={{ marginTop: 6, padding: 10, border: '1px solid #dbe3ee', borderRadius: 6 }}>
                        <Link to={`/orders/${w.sales_order_id}?tab=production`} style={{ fontWeight: 700 }}>{w.wo_number}</Link> ({w.completed_qty}/{w.planned_qty})
                        <div style={{ marginTop: 4 }}><StatusBadge status={w.status} /></div>
                      </div>
                    ))
                  )}
                </div>
                <div>
                  <strong style={{ fontSize: 13 }}>QC Records ({project.linked_records.qc_records.length})</strong>
                  {project.linked_records.qc_records.length === 0 ? (
                    <div className="muted" style={{ fontSize: 12, marginTop: 6 }}>None yet</div>
                  ) : (
                    project.linked_records.qc_records.map((qc) => (
                      <div key={qc.id} style={{ marginTop: 6, padding: 10, border: '1px solid #dbe3ee', borderRadius: 6 }}>
                        <Link to={`/orders/${qc.sales_order_id}?tab=qc`} style={{ fontWeight: 700 }}>
                          QC #{qc.id}{qc.is_reinspection ? ' (Reinspection)' : ''}
                        </Link>
                        <div style={{ fontSize: 12, color: '#475569', marginTop: 3 }}>
                          Acc: {qc.accepted_qty} · Rej: {qc.rejected_qty}
                        </div>
                      </div>
                    ))
                  )}
                </div>
                <div>
                  <strong style={{ fontSize: 13 }}>Shipments ({project.linked_records.shipments.length})</strong>
                  {project.linked_records.shipments.length === 0 ? (
                    <div className="muted" style={{ fontSize: 12, marginTop: 6 }}>None yet</div>
                  ) : (
                    project.linked_records.shipments.map((s) => (
                      <div key={s.id} style={{ marginTop: 6, padding: 10, border: '1px solid #dbe3ee', borderRadius: 6 }}>
                        <Link to={`/orders/${s.sales_order_id}?tab=dispatch`} style={{ fontWeight: 700 }}>{s.shipment_number}</Link> — {s.shipped_qty} units
                        <div style={{ marginTop: 4 }}><StatusBadge status={s.status} /></div>
                      </div>
                    ))
                  )}
                </div>
                <div>
                  <strong style={{ fontSize: 13 }}>Demo Invoices ({project.linked_records.invoices.length})</strong>
                  {project.linked_records.invoices.length === 0 ? (
                    <div className="muted" style={{ fontSize: 12, marginTop: 6 }}>None yet</div>
                  ) : (
                    project.linked_records.invoices.map((inv) => (
                      <div key={inv.id} style={{ marginTop: 6, padding: 10, border: '1px solid #dbe3ee', borderRadius: 6 }}>
                        <Link to={`/orders/${inv.sales_order_id}?tab=finance`} style={{ fontWeight: 700 }}>{inv.invoice_number}</Link> — {formatINR(inv.total_amount_inr)}
                        <div style={{ fontSize: 12, color: '#475569' }}>Open: {formatINR(inv.open_balance_inr)}</div>
                      </div>
                    ))
                  )}
                </div>
                <div>
                  <strong style={{ fontSize: 13 }}>Purchase Orders ({project.linked_records.purchase_orders?.length || 0})</strong>
                  {(project.linked_records.purchase_orders || []).length === 0 ? (
                    <div className="muted" style={{ fontSize: 12, marginTop: 6 }}>None linked</div>
                  ) : (
                    (project.linked_records.purchase_orders || []).map((po) => (
                      <div key={po.id} style={{ marginTop: 6, padding: 10, border: '1px solid #dbe3ee', borderRadius: 6 }}>
                        <Link to="/purchasing" style={{ fontWeight: 700 }}>{po.po_number}</Link> — {po.vendor_code} {po.vendor_name}
                        <div style={{ marginTop: 4 }}><StatusBadge status={po.status} /></div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 4: ACTIVITY */}
      {tab === 'activity' && (
        <div className="card">
          <div className="card-header"><h2 className="card-title">Project Activity &amp; Change Log</h2></div>
          {auditLogs.length === 0 ? (
            <div className="card-body"><div className="muted" style={{ fontSize: 13 }}>No activity logged yet.</div></div>
          ) : (
            <div className="table-wrap">
              <table className="erp-table">
                <thead>
                  <tr><th>Time (IST)</th><th>Updated By</th><th>Action</th><th>Change</th><th>Note / Reason</th></tr>
                </thead>
                <tbody>
                  {auditLogs.map((a) => (
                    <tr key={a.id}>
                      <td className="num">{new Date(a.timestamp).toLocaleString('en-IN')}</td>
                      <td>{a.actor_username} ({a.actor_role})</td>
                      <td style={{ fontWeight: 600 }}>{a.action}</td>
                      <td>{a.previous_state ? `${a.previous_state} -> ` : ''}{a.new_state}</td>
                      <td>{a.reason || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* MODAL: Add Requirement */}
      <Modal open={reqModal} onClose={() => setReqModal(false)} title="Capture Project Requirement">
        <form onSubmit={submitRequirement} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <span style={{ fontSize: 12, color: '#64748b' }}>Pick a reusable product spec or enter custom dimensions, capacity and finish.</span>
            <button type="button" className="btn btn-secondary btn-sm" onClick={fillRequirementDemoSample}>
              <Sparkles size={13} /> Load Trolley Demo Sample
            </button>
          </div>
          <div className="form-grid">
            <div className="field">
              <label>Reusable Product Spec (Optional)</label>
              <select
                className="select"
                value={reqForm.product}
                onChange={(e) => {
                  const prd = products.find((p) => String(p.id) === e.target.value);
                  setReqForm((f) => ({
                    ...f,
                    product: e.target.value,
                    title: !f.title.trim() && prd ? prd.name : f.title,
                    unit: prd ? String(prd.unit) : f.unit,
                    dimensions: prd?.default_dimensions || f.dimensions,
                    load_capacity: prd?.default_load_capacity || f.load_capacity,
                    finish: prd?.default_finish || f.finish,
                    wheel_details: prd?.default_wheel_details || f.wheel_details,
                  }));
                }}
              >
                <option value="">Custom Product</option>
                {products.map((p) => (
                  <option key={p.id} value={p.id}>{p.code} — {p.name}</option>
                ))}
              </select>
            </div>
            <div className="field">
              <label>Quantity</label>
              <input className="input" type="number" step="0.001" min="0.001" value={reqForm.quantity} onChange={(e) => setReqForm({ ...reqForm, quantity: e.target.value })} required />
            </div>
            <div className="field">
              <label>Unit</label>
              <select className="select" value={reqForm.unit} onChange={(e) => setReqForm({ ...reqForm, unit: e.target.value })} required>
                {units.map((u) => (
                  <option key={u.id} value={u.id}>{u.code} — {u.name}</option>
                ))}
              </select>
            </div>
          </div>
          <div className="field">
            <label>Requirement Title</label>
            <input className="input" value={reqForm.title} onChange={(e) => setReqForm({ ...reqForm, title: e.target.value })} placeholder="e.g. 20 Custom Heavy-Duty Wire-Mesh Trolleys" required />
          </div>
          <div className="field">
            <label>Work Details</label>
            <textarea className="textarea" value={reqForm.scope} onChange={(e) => setReqForm({ ...reqForm, scope: e.target.value })} placeholder="Describe what needs to be fabricated, tolerances or site installation needs..." required />
          </div>
          <div className="form-grid">
            <div className="field"><label>Dimensions</label><input className="input" value={reqForm.dimensions} onChange={(e) => setReqForm({ ...reqForm, dimensions: e.target.value })} placeholder="e.g. 1200 x 800 x 1500 mm" /></div>
            <div className="field"><label>Load Capacity</label><input className="input" value={reqForm.load_capacity} onChange={(e) => setReqForm({ ...reqForm, load_capacity: e.target.value })} placeholder="e.g. 500 kg UDL" /></div>
            <div className="field"><label>Finish</label><input className="input" value={reqForm.finish} onChange={(e) => setReqForm({ ...reqForm, finish: e.target.value })} placeholder="e.g. Powder Coated RAL 5010" /></div>
            <div className="field"><label>Material</label><input className="input" value={reqForm.material} onChange={(e) => setReqForm({ ...reqForm, material: e.target.value })} placeholder="e.g. MS CRCA 25x25x1.6mm Tube + Mesh" /></div>
            <div className="field"><label>Wheel Details</label><input className="input" value={reqForm.wheel_details} onChange={(e) => setReqForm({ ...reqForm, wheel_details: e.target.value })} placeholder="e.g. 150mm PU Swivel + Brake Castors" /></div>
            <div className="field"><label>Due Date</label><input type="date" className="input" value={reqForm.due_date} onChange={(e) => setReqForm({ ...reqForm, due_date: e.target.value })} /></div>
            <div className="field">
              <label>Priority</label>
              <select className="select" value={reqForm.priority} onChange={(e) => setReqForm({ ...reqForm, priority: e.target.value })}>
                <option value="Low">Low</option>
                <option value="Medium">Medium</option>
                <option value="High">High</option>
                <option value="Urgent">Urgent</option>
              </select>
            </div>
            <div className="field">
              <label>Handled By</label>
              <select className="select" value={reqForm.assignee} onChange={(e) => setReqForm({ ...reqForm, assignee: e.target.value })}>
                <option value="">Unassigned</option>
                {users.map((u) => <option key={u.id} value={u.id}>{u.full_name} ({u.primary_role})</option>)}
              </select>
            </div>
            <div className="field">
              <label>Approved By</label>
              <select className="select" value={reqForm.reviewer} onChange={(e) => setReqForm({ ...reqForm, reviewer: e.target.value })}>
                <option value="">Project Owner</option>
                {users.map((u) => <option key={u.id} value={u.id}>{u.full_name} ({u.primary_role})</option>)}
              </select>
            </div>
            <div className="field"><label>Site Details</label><input className="input" value={reqForm.site_details} onChange={(e) => setReqForm({ ...reqForm, site_details: e.target.value })} placeholder="Optional delivery bay / site info" /></div>
          </div>
          <div className="form-grid">
            <div className="field"><label>Drawing Reference</label><input className="input" value={reqForm.drawing_reference} onChange={(e) => setReqForm({ ...reqForm, drawing_reference: e.target.value })} placeholder="e.g. DRG-CE-WMT-2026-01" /></div>
            <div className="field"><label>Upload Drawing (Optional)</label><input type="file" className="input" onChange={(e) => setDrawingFile(e.target.files?.[0] || null)} /></div>
          </div>
          <div className="field"><label>Quality / Inspection Check</label><input className="input" value={reqForm.acceptance_criteria} onChange={(e) => setReqForm({ ...reqForm, acceptance_criteria: e.target.value })} placeholder="e.g. Load check, zero weld burr, brake engagement" /></div>
          <div className="row-actions" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn btn-secondary" onClick={() => setReqModal(false)} disabled={savingAction}>Cancel</button>
            <button type="submit" className="btn btn-primary" disabled={savingAction}>{savingAction ? 'Saving...' : 'Save Requirement'}</button>
          </div>
        </form>
      </Modal>

      {/* MODAL: Create Quotation */}
      <Modal open={quoteModal} onClose={() => setQuoteModal(false)} title="Create Project Quotation">
        <form onSubmit={createQuotation} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <span style={{ fontSize: 12, color: '#64748b' }}>Link an approved requirement or enter custom quote estimates.</span>
            <button type="button" className="btn btn-secondary btn-sm" onClick={fillQuotationDemoPricing}>
              <Sparkles size={13} /> Load Trolley Demo Pricing
            </button>
          </div>

          <div className="form-grid">
            <div className="field">
              <label>Linked Requirement (Optional)</label>
              <select
                className="select"
                value={quoteForm.requirement}
                onChange={(e) => {
                  const req = project.requirements.find((r) => String(r.id) === e.target.value);
                  if (req) {
                    setQuoteForm((f) => applyRequirementToQuoteForm(req, f));
                  } else {
                    setQuoteForm((f) => ({ ...f, requirement: '' }));
                  }
                }}
              >
                <option value="">General Project Quote</option>
                {project.requirements.map((r) => (
                  <option key={r.id} value={r.id}>{r.req_code} — {r.title} ({r.status})</option>
                ))}
              </select>
            </div>
            <div className="field">
              <label>Product Spec (Optional)</label>
              <select
                className="select"
                value={quoteForm.product}
                onChange={(e) => {
                  const prd = products.find((p) => String(p.id) === e.target.value);
                  setQuoteForm((f) => ({
                    ...f,
                    product: e.target.value,
                    unit: prd ? String(prd.unit) : f.unit,
                    dimensions: prd?.default_dimensions || f.dimensions,
                    load_capacity: prd?.default_load_capacity || f.load_capacity,
                    finish: prd?.default_finish || f.finish,
                    wheel_details: prd?.default_wheel_details || f.wheel_details,
                  }));
                }}
              >
                <option value="">Custom Fabricated</option>
                {products.map((p) => (
                  <option key={p.id} value={p.id}>{p.code} — {p.name}</option>
                ))}
              </select>
            </div>
          </div>

          <div className="field"><label>Title</label><input className="input" value={quoteForm.title} onChange={(e) => setQuoteForm({ ...quoteForm, title: e.target.value })} required /></div>
          <div className="form-grid">
            <div className="field"><label>Quantity</label><input type="number" step="0.001" min="0.001" className="input" value={quoteForm.quantity} onChange={(e) => setQuoteForm({ ...quoteForm, quantity: e.target.value })} required /></div>
            <div className="field">
              <label>Unit</label>
              <select className="select" value={quoteForm.unit} onChange={(e) => setQuoteForm({ ...quoteForm, unit: e.target.value })} required>
                {units.map((u) => (
                  <option key={u.id} value={u.id}>{u.code} — {u.name}</option>
                ))}
              </select>
            </div>
            <div className="field"><label>Promised Delivery Date</label><input type="date" className="input" value={quoteForm.promised_delivery_date} onChange={(e) => setQuoteForm({ ...quoteForm, promised_delivery_date: e.target.value })} /></div>
          </div>
          <div className="form-grid">
            <div className="field"><label>Dimensions</label><input className="input" value={quoteForm.dimensions} onChange={(e) => setQuoteForm({ ...quoteForm, dimensions: e.target.value })} /></div>
            <div className="field"><label>Load Capacity</label><input className="input" value={quoteForm.load_capacity} onChange={(e) => setQuoteForm({ ...quoteForm, load_capacity: e.target.value })} /></div>
            <div className="field"><label>Finish</label><input className="input" value={quoteForm.finish} onChange={(e) => setQuoteForm({ ...quoteForm, finish: e.target.value })} /></div>
            <div className="field"><label>Wheel Details</label><input className="input" value={quoteForm.wheel_details} onChange={(e) => setQuoteForm({ ...quoteForm, wheel_details: e.target.value })} /></div>
          </div>
          <div className="form-grid">
            <div className="field"><label>Est. Material Cost (INR)</label><input type="number" step="0.01" min="0" className="input" value={quoteForm.estimated_material_cost_inr} onChange={(e) => setQuoteForm({ ...quoteForm, estimated_material_cost_inr: e.target.value })} required /></div>
            <div className="field"><label>Est. Labor Cost (INR)</label><input type="number" step="0.01" min="0" className="input" value={quoteForm.estimated_labor_cost_inr} onChange={(e) => setQuoteForm({ ...quoteForm, estimated_labor_cost_inr: e.target.value })} required /></div>
            <div className="field"><label>Est. Outside Job-Work (INR)</label><input type="number" step="0.01" min="0" className="input" value={quoteForm.estimated_outside_processing_cost_inr} onChange={(e) => setQuoteForm({ ...quoteForm, estimated_outside_processing_cost_inr: e.target.value })} required /></div>
            <div className="field"><label>Selling Price Before GST (INR)</label><input type="number" step="0.01" min="0.01" className="input" value={quoteForm.selling_price_inr} onChange={(e) => setQuoteForm({ ...quoteForm, selling_price_inr: e.target.value })} placeholder="e.g. 290000.00" required /></div>
          </div>
          <MarginSummary
            mat={quoteForm.estimated_material_cost_inr}
            labor={quoteForm.estimated_labor_cost_inr}
            outside={quoteForm.estimated_outside_processing_cost_inr}
            selling={quoteForm.selling_price_inr}
          />
          <div className="field"><label>Quote Notes / Terms</label><input className="input" value={quoteForm.notes} onChange={(e) => setQuoteForm({ ...quoteForm, notes: e.target.value })} placeholder="Delivery, tax & warranty terms" /></div>
          <div className="row-actions" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn btn-secondary" onClick={() => setQuoteModal(false)} disabled={savingAction}>Cancel</button>
            <button type="submit" className="btn btn-primary" disabled={savingAction}>{savingAction ? 'Creating...' : 'Create Quotation'}</button>
          </div>
        </form>
      </Modal>

      {/* MODAL: Add Milestone */}
      <Modal open={msModal} onClose={() => setMsModal(false)} title="Add Weighted Milestone">
        <form onSubmit={createMilestone} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div className="field"><label>Milestone Title</label><input className="input" value={msForm.title} onChange={(e) => setMsForm({ ...msForm, title: e.target.value })} required /></div>
          <div className="form-grid">
            <div className="field"><label>Weight</label><input type="number" step="0.01" className="input" value={msForm.weight} onChange={(e) => setMsForm({ ...msForm, weight: e.target.value })} required /></div>
            <div className="field"><label>Due Date</label><input type="date" className="input" value={msForm.due_date} onChange={(e) => setMsForm({ ...msForm, due_date: e.target.value })} required /></div>
            <div className="field">
              <label>Accountable Owner</label>
              <select className="select" value={msForm.owner} onChange={(e) => setMsForm({ ...msForm, owner: e.target.value })}>
                {users.map((u) => <option key={u.id} value={u.id}>{u.full_name} ({u.primary_role})</option>)}
              </select>
            </div>
          </div>
          <div className="field"><label>Next Action</label><input className="input" value={msForm.next_action} onChange={(e) => setMsForm({ ...msForm, next_action: e.target.value })} /></div>
          {project.milestones.length > 0 && (
            <div className="field">
              <label>Prerequisite Milestones (Dependencies)</label>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
                {project.milestones.map((pm) => (
                  <label key={pm.id} style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 12, fontWeight: 500 }}>
                    <input
                      type="checkbox"
                      checked={msForm.depends_on.includes(pm.id)}
                      onChange={(e) => {
                        const checked = e.target.checked;
                        setMsForm((f) => ({
                          ...f,
                          depends_on: checked ? [...f.depends_on, pm.id] : f.depends_on.filter((x) => x !== pm.id),
                        }));
                      }}
                    />
                    {pm.title}
                  </label>
                ))}
              </div>
            </div>
          )}
          <div className="row-actions" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn btn-secondary" onClick={() => setMsModal(false)} disabled={savingAction}>Cancel</button>
            <button type="submit" className="btn btn-primary" disabled={savingAction}>{savingAction ? 'Adding...' : 'Add Milestone'}</button>
          </div>
        </form>
      </Modal>

      {/* MODAL: Flag / Resolve Blocker */}
      <Modal open={Boolean(blockModal)} onClose={() => setBlockModal(null)} title={blockModal?.is_blocked ? `Resolve Blocker: ${blockModal?.title}` : `Flag Milestone Blocked: ${blockModal?.title}`}>
        <form onSubmit={submitBlockToggle} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {!blockModal?.is_blocked && (
            <div className="field">
              <label>Blocker Reason</label>
              <input className="input" value={blockReason} onChange={(e) => setBlockReason(e.target.value)} required />
            </div>
          )}
          <div className="field">
            <label>Next Action</label>
            <input className="input" value={blockNext} onChange={(e) => setBlockNext(e.target.value)} />
          </div>
          <div className="row-actions" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn btn-secondary" onClick={() => setBlockModal(null)} disabled={savingAction}>Cancel</button>
            <button type="submit" className="btn btn-primary" disabled={savingAction}>{blockModal?.is_blocked ? 'Clear Blocker' : 'Confirm Blocked'}</button>
          </div>
        </form>
      </Modal>

      {/* MODAL: Reschedule Milestone or Requirement */}
      <Modal
        open={Boolean(rescheduleTarget)}
        onClose={() => setRescheduleTarget(null)}
        title={`Reschedule ${rescheduleTarget?.kind === 'requirement' ? 'Requirement' : 'Milestone'}: ${rescheduleTarget?.title || ''}`}
      >
        <form onSubmit={submitReschedule} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {rescheduleTarget?.currentDate && (
            <div style={{ fontSize: 12, color: '#475569' }}>
              Current due date: <strong className="num">{rescheduleTarget.currentDate}</strong>
            </div>
          )}
          <div className="field"><label>New Due Date</label><input type="date" className="input" value={rescheduleDate} onChange={(e) => setRescheduleDate(e.target.value)} required /></div>
          <div className="field"><label>Reason for Reschedule (Logged in Audit)</label><textarea className="textarea" value={rescheduleReason} onChange={(e) => setRescheduleReason(e.target.value)} required /></div>
          <div className="row-actions" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn btn-secondary" onClick={() => setRescheduleTarget(null)} disabled={savingAction}>Cancel</button>
            <button type="submit" className="btn btn-primary" disabled={savingAction}>Save Reschedule</button>
          </div>
        </form>
      </Modal>

      {/* MODAL: Request Committed Delivery Change */}
      <Modal open={delChangeModal} onClose={() => setDelChangeModal(false)} title="Request Committed Delivery Date Change">
        <form onSubmit={submitDeliveryDateRequest} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div style={{ fontSize: 12, color: '#475569' }}>
            Current committed delivery: <strong className="num">{project.committed_delivery_date || 'Not committed'}</strong>
          </div>
          <div className="field"><label>Requested New Delivery Date</label><input type="date" className="input" value={delDate} onChange={(e) => setDelDate(e.target.value)} required /></div>
          <div className="field"><label>Reason (Requires Owner Approval)</label><textarea className="textarea" value={delReason} onChange={(e) => setDelReason(e.target.value)} required /></div>
          <div className="row-actions" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn btn-secondary" onClick={() => setDelChangeModal(false)} disabled={savingAction}>Cancel</button>
            <button type="submit" className="btn btn-primary" disabled={savingAction}>Submit Request</button>
          </div>
        </form>
      </Modal>

      {/* MODAL: Log Scope Revision */}
      <Modal open={Boolean(revModal)} onClose={() => setRevModal(null)} title={`Log Revision on ${revModal?.req_code}`}>
        <form onSubmit={submitRevision} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div className="field"><label>Change Summary</label><input className="input" value={revForm.summary} onChange={(e) => setRevForm({ ...revForm, summary: e.target.value })} required /></div>
          <div className="form-grid">
            <div className="field"><label>Updated Quantity</label><input type="number" step="0.001" className="input" value={revForm.quantity} onChange={(e) => setRevForm({ ...revForm, quantity: e.target.value })} /></div>
            <div className="field"><label>Updated Dimensions</label><input className="input" value={revForm.dimensions} onChange={(e) => setRevForm({ ...revForm, dimensions: e.target.value })} /></div>
            <div className="field"><label>Updated Load Capacity</label><input className="input" value={revForm.load_capacity} onChange={(e) => setRevForm({ ...revForm, load_capacity: e.target.value })} /></div>
            <div className="field"><label>Updated Finish</label><input className="input" value={revForm.finish} onChange={(e) => setRevForm({ ...revForm, finish: e.target.value })} /></div>
            <div className="field"><label>Cost Impact (INR)</label><input type="number" step="0.01" className="input" value={revForm.cost_impact_inr} onChange={(e) => setRevForm({ ...revForm, cost_impact_inr: e.target.value })} /></div>
            <div className="field"><label>Schedule Impact (Days)</label><input type="number" className="input" value={revForm.schedule_impact_days} onChange={(e) => setRevForm({ ...revForm, schedule_impact_days: e.target.value })} /></div>
          </div>
          <div className="row-actions" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn btn-secondary" onClick={() => setRevModal(null)} disabled={savingAction}>Cancel</button>
            <button type="submit" className="btn btn-primary" disabled={savingAction}>Submit Revision</button>
          </div>
        </form>
      </Modal>

      {/* MODAL: Reassign Project Owner */}
      <Modal open={ownerModal} onClose={() => setOwnerModal(false)} title={`Reassign Owner — ${project.project_code}`}>
        <form onSubmit={saveOwnerReassignment} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div className="field">
            <label>Project Owner</label>
            <select className="select" value={newOwnerId} onChange={(e) => setNewOwnerId(e.target.value)} required>
              {users.map((u) => <option key={u.id} value={u.id}>{u.full_name} ({u.primary_role})</option>)}
            </select>
          </div>
          <div className="row-actions" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn btn-secondary" onClick={() => setOwnerModal(false)} disabled={savingAction}>Cancel</button>
            <button type="submit" className="btn btn-primary" disabled={savingAction}>Save Owner</button>
          </div>
        </form>
      </Modal>

      {/* MODAL: Update Project Status */}
      <Modal open={statusModal} onClose={() => setStatusModal(false)} title={`Update Status — ${project.project_code}`}>
        <form onSubmit={saveProjectStatus} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div className="field">
            <label>Project Status</label>
            <select className="select" value={statusForm.status} onChange={(e) => setStatusForm({ ...statusForm, status: e.target.value })} required>
              {PROJECT_STATUSES.map((s) => (
                <option key={s} value={s}>{s}</option>
              ))}
            </select>
          </div>
          <div className="field">
            <label>Next Action</label>
            <input className="input" value={statusForm.next_action} onChange={(e) => setStatusForm({ ...statusForm, next_action: e.target.value })} />
          </div>
          <div className="field">
            <label>Update Note / Reason</label>
            <input className="input" value={statusForm.reason} onChange={(e) => setStatusForm({ ...statusForm, reason: e.target.value })} placeholder="Reason for status update..." />
          </div>
          <div className="row-actions" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn btn-secondary" onClick={() => setStatusModal(false)} disabled={savingAction}>Cancel</button>
            <button type="submit" className="btn btn-primary" disabled={savingAction}>Save Status</button>
          </div>
        </form>
      </Modal>

      {/* MODAL: Add Task */}
      <Modal open={taskModal} onClose={() => setTaskModal(false)} title={`Add Execution Task — ${project.project_code}`}>
        <form onSubmit={createTask} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div className="field"><label>Task Title</label><input className="input" value={taskForm.title} onChange={(e) => setTaskForm({ ...taskForm, title: e.target.value })} required /></div>
          <div className="form-grid">
            <div className="field">
              <label>Milestone (Optional)</label>
              <select className="select" value={taskForm.milestone} onChange={(e) => setTaskForm({ ...taskForm, milestone: e.target.value })}>
                <option value="">General Project Task</option>
                {project.milestones.map((m) => <option key={m.id} value={m.id}>{m.title}</option>)}
              </select>
            </div>
            <div className="field">
              <label>Assignee</label>
              <select className="select" value={taskForm.assignee} onChange={(e) => setTaskForm({ ...taskForm, assignee: e.target.value })}>
                {users.map((u) => <option key={u.id} value={u.id}>{u.full_name} ({u.primary_role})</option>)}
              </select>
            </div>
            <div className="field"><label>Due Date</label><input type="date" className="input" value={taskForm.due_date} onChange={(e) => setTaskForm({ ...taskForm, due_date: e.target.value })} /></div>
          </div>
          <div className="field"><label>Notes (Optional)</label><input className="input" value={taskForm.notes} onChange={(e) => setTaskForm({ ...taskForm, notes: e.target.value })} /></div>
          <div className="row-actions" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn btn-secondary" onClick={() => setTaskModal(false)} disabled={savingAction}>Cancel</button>
            <button type="submit" className="btn btn-primary" disabled={savingAction}>Create Task</button>
          </div>
        </form>
      </Modal>

      {/* MODAL: Revise Quotation */}
      <Modal open={Boolean(quoteRevModal)} onClose={() => setQuoteRevModal(null)} title={`Create Revision — ${quoteRevModal?.quote_number}`}>
        <form onSubmit={submitQuoteRevision} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div className="form-grid">
            <div className="field"><label>Quantity</label><input type="number" step="0.001" className="input" value={quoteRevForm.quantity} onChange={(e) => setQuoteRevForm({ ...quoteRevForm, quantity: e.target.value })} required /></div>
            <div className="field"><label>Promised Delivery Date</label><input type="date" className="input" value={quoteRevForm.promised_delivery_date} onChange={(e) => setQuoteRevForm({ ...quoteRevForm, promised_delivery_date: e.target.value })} /></div>
          </div>
          <div className="form-grid">
            <div className="field"><label>Est. Material (INR)</label><input type="number" step="0.01" className="input" value={quoteRevForm.estimated_material_cost_inr} onChange={(e) => setQuoteRevForm({ ...quoteRevForm, estimated_material_cost_inr: e.target.value })} required /></div>
            <div className="field"><label>Est. Labor (INR)</label><input type="number" step="0.01" className="input" value={quoteRevForm.estimated_labor_cost_inr} onChange={(e) => setQuoteRevForm({ ...quoteRevForm, estimated_labor_cost_inr: e.target.value })} required /></div>
            <div className="field"><label>Est. Outside Processing (INR)</label><input type="number" step="0.01" className="input" value={quoteRevForm.estimated_outside_processing_cost_inr} onChange={(e) => setQuoteRevForm({ ...quoteRevForm, estimated_outside_processing_cost_inr: e.target.value })} required /></div>
            <div className="field"><label>Selling Price Ex-GST (INR)</label><input type="number" step="0.01" className="input" value={quoteRevForm.selling_price_inr} onChange={(e) => setQuoteRevForm({ ...quoteRevForm, selling_price_inr: e.target.value })} required /></div>
          </div>
          <MarginSummary
            mat={quoteRevForm.estimated_material_cost_inr}
            labor={quoteRevForm.estimated_labor_cost_inr}
            outside={quoteRevForm.estimated_outside_processing_cost_inr}
            selling={quoteRevForm.selling_price_inr}
          />
          <div className="field"><label>Revision Notes</label><input className="input" value={quoteRevForm.notes} onChange={(e) => setQuoteRevForm({ ...quoteRevForm, notes: e.target.value })} /></div>
          <div className="row-actions" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn btn-secondary" onClick={() => setQuoteRevModal(null)} disabled={savingAction}>Cancel</button>
            <button type="submit" className="btn btn-primary" disabled={savingAction}>Create Revised Quote</button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
