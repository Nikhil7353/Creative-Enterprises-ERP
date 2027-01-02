// Turns stored activity entries (audit log rows) into plain sentences for the Activity page.
import type { AuditLogItem } from '../../types/erp';

/** Activities a salesperson can log by hand from the Activity page. */
export const LOGGED_ACTIVITY_TYPES = [
  'Field Visit',
  'Cold Call',
  'Client Demo',
  'Quotation Discussion',
  'Payment Reminder',
  'WhatsApp Brochure',
  'Trade Show Outreach',
  'Marketing Campaign',
];

const LOGGED_ACTIONS = new Set(LOGGED_ACTIVITY_TYPES.map((t) => t.toUpperCase().replace(/ /g, '_')));

const TYPE_LABELS: Record<string, string> = {
  Lead: 'Lead',
  FollowUp: 'Follow-up',
  SalesTask: 'Task',
  Quotation: 'Quotation',
  QuotationSettings: 'Quotation settings',
  SalesPaymentCollection: 'Payment',
  Payment: 'Payment',
  Product: 'Product',
  ProductCategory: 'Product category',
  Customer: 'Company',
  SalesContact: 'Contact',
  LeadSource: 'Lead source',
  User: 'User',
  IndiaMART: 'IndiaMART',
  SalesActivity: 'Logged activity',
  SalesOrder: 'Sales order',
  BOM: 'Bill of materials',
  DemoConfig: 'Demo settings',
};

export function typeLabel(entityType: string): string {
  return TYPE_LABELS[entityType] || entityType.replace(/([a-z])([A-Z])/g, '$1 $2');
}

/** "{r}" is where the record's name goes. */
const TEMPLATES: Record<string, string> = {
  CREATE_LEAD: 'created lead {r}',
  UPDATE_LEAD: 'edited lead {r}',
  ADD_LEAD_DOCUMENTS: 'added documents to lead {r}',
  REMOVE_LEAD_DOCUMENT: 'removed a document from lead {r}',
  CHANGE_LEAD_STAGE: 'moved lead {r}',
  UPDATE_DEAL_TERMS: 'updated the deal on {r}',
  SET_DELIVERY_DATE: 'set the delivery date on {r}',
  SET_SALES_TARGET: 'set the {r}',
  CHANGE_WORK_STEP: 'moved the order forward on {r}',
  EDIT_PAYMENT_DETAILS: 'updated the payment details of {r}',
  ADD_LEAD_NOTE: 'added a note on {r}',
  KEEP_LEAD_OPEN: 'kept {r} open',
  SCHEDULE_FOLLOWUP: 'scheduled a follow-up: {r}',
  COMPLETE_FOLLOWUP: 'completed the follow-up {r}',
  RESCHEDULE_FOLLOWUP: 'rescheduled the follow-up {r}',
  CANCEL_FOLLOWUP: 'cancelled the follow-up {r}',
  CREATE_TASK: 'created task {r}',
  UPDATE_TASK: 'edited task {r}',
  MOVE_TASK_STATUS: 'moved task {r}',
  CREATE_QUOTATION: 'created quotation {r}',
  UPDATE_QUOTATION: 'edited quotation {r}',
  SUBMIT_QUOTATION: 'sent {r} for approval',
  APPROVE_QUOTATION: 'approved {r}',
  REJECT_QUOTATION: 'sent {r} back for changes',
  CREATE_QUOTATION_REVISION: 'made a new version {r}',
  DELETE_QUOTATION: 'deleted draft quotation {r}',
  ACCEPT_QUOTATION: 'marked {r} as accepted by the customer',
  UPDATE_QUOTATION_SETTINGS: 'changed the quotation settings',
  RECORD_PAYMENT_COLLECTION: 'recorded payment {r}',
  RECORD_PAYMENT: 'recorded payment {r}',
  VERIFY_PAYMENT: 'verified payment {r}',
  CREATE_PRODUCT: 'added product {r}',
  UPDATE_PRODUCT: 'edited product {r}',
  CREATE_PRODUCT_CATEGORY: 'added product category {r}',
  UPDATE_PRODUCT_CATEGORY: 'changed product category {r}',
  CREATE_COMPANY: 'added company {r}',
  CREATE_CUSTOMER: 'added company {r}',
  UPDATE_COMPANY: 'edited company {r}',
  UPDATE_CUSTOMER: 'edited company {r}',
  CREATE_CONTACT: 'added contact {r}',
  UPDATE_CONTACT: 'edited contact {r}',
  CREATE_USER: 'added user {r}',
  UPDATE_USER: 'changed user {r}',
  RESET_PASSWORD: 'reset the password of {r}',
  CHANGE_OWN_PASSWORD: 'changed the password of {r}',
  'INDIAMART ENQUIRY': 'received an IndiaMART enquiry: {r}',
  'INDIAMART REASSIGN': 'reassigned IndiaMART lead {r}',
};

export function isLoggedActivity(log: AuditLogItem): boolean {
  return Boolean((log.details_json as { logged_activity?: boolean } | null)?.logged_activity)
    || log.entity_type === 'SalesActivity' || LOGGED_ACTIONS.has(log.action);
}

function humanAction(action: string): string {
  const words = action.replace(/_/g, ' ').toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** The sentence after the person's name, split around the record name: [before, after]. */
export function sentenceParts(log: AuditLogItem): { before: string; after: string; showRecord: boolean } {
  const action = log.action.trim();
  let template = TEMPLATES[action.toUpperCase()];
  if (!template && log.entity_type === 'IndiaMART' && action.toUpperCase() === 'UPDATE') template = 'changed the IndiaMART settings';
  if (!template && isLoggedActivity(log)) {
    const kind = humanAction(action).toLowerCase();
    template = log.entity_type === 'Lead' ? `logged a ${kind} on {r}` : `logged a ${kind}: {r}`;
  }
  if (!template) {
    const type = typeLabel(log.entity_type).toLowerCase();
    if (/^CREATE_/i.test(action)) template = `created ${type} {r}`;
    else if (/^UPDATE_/i.test(action)) template = `edited ${type} {r}`;
    else template = `${humanAction(action).toLowerCase()} · {r}`;
  }
  const [before, after = ''] = template.split('{r}');
  return { before, after, showRecord: template.includes('{r}') };
}

/** Indian money format and readable dates inside stored text. */
export function prettyText(value: string | null | undefined): string {
  if (!value) return '';
  const year = new Date().getFullYear();
  const rupees = (raw: string) => {
    const n = Number(raw.replace(/,/g, ''));
    if (!Number.isFinite(n)) return raw;
    return `₹${n.toLocaleString('en-IN', { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 })}`;
  };
  return value
    .replace(/\s*->\s*/g, ' → ')
    .replace(/INR\s?([\d,]+(?:\.\d+)?)/g, (_, n: string) => rupees(n))
    .replace(/₹\s?([\d,]+(?:\.\d+)?)/g, (_, n: string) => rupees(n))
    .replace(/(\d+)\.00%/g, '$1%')
    .replace(/(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2}))?/g, (_m, y: string, mo: string, d: string, h?: string, mi?: string) => {
      const date = new Date(Number(y), Number(mo) - 1, Number(d), Number(h || 0), Number(mi || 0));
      const day = date.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', ...(Number(y) !== year ? { year: 'numeric' } : {}) });
      return h ? `${day}, ${date.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' }).toLowerCase()}` : day;
    });
}

/** The before → after change, or null when there is nothing useful to show. */
export function changeOf(log: AuditLogItem): { from: string; to: string } | null {
  if (isLoggedActivity(log)) return null;
  const from = prettyText(log.previous_state).trim();
  const to = prettyText(log.new_state).trim();
  if (!to && !from) {
    // Some settings screens store a short list of what changed instead of before/after.
    const changes = (log.details_json as { changes?: unknown } | null)?.changes;
    return Array.isArray(changes) && changes.length ? { from: '', to: changes.map(String).join(', ') } : null;
  }
  if (from && from === to) return null;
  return { from, to };
}

/** What the salesperson typed when logging an activity by hand. */
export function loggedSummary(log: AuditLogItem): string {
  if (!isLoggedActivity(log)) return '';
  const details = (log.details_json || {}) as { subject?: string };
  return details.subject || log.new_state || '';
}

export function timeOfDay(iso: string): string {
  return new Date(iso).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' }).toLowerCase();
}

export function dayKey(iso: string): string {
  const d = new Date(iso);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function dayHeading(key: string, today: string): string {
  const [y, m, d] = key.split('-').map(Number);
  const date = new Date(y, m - 1, d);
  const [ty, tm, td] = today.split('-').map(Number);
  const diff = Math.round((new Date(ty, tm - 1, td).getTime() - date.getTime()) / 86_400_000);
  if (diff === 0) return 'Today';
  if (diff === 1) return 'Yesterday';
  return date.toLocaleDateString('en-IN', {
    weekday: 'short', day: 'numeric', month: 'short', ...(y !== ty ? { year: 'numeric' } : {}),
  });
}

/** Same person doing the same thing to the same record within 15 minutes counts as one line. */
export function collapseRepeats(logs: AuditLogItem[]): AuditLogItem[][] {
  const groups: AuditLogItem[][] = [];
  for (const log of logs) {
    const group = groups[groups.length - 1];
    const last = group?.[group.length - 1];
    const same = last
      && last.actor_username === log.actor_username
      && last.entity_type === log.entity_type
      && last.entity_id === log.entity_id
      && last.action === log.action
      && !isLoggedActivity(log)
      && dayKey(last.timestamp) === dayKey(log.timestamp)
      && Math.abs(Date.parse(last.timestamp) - Date.parse(log.timestamp)) <= 15 * 60_000;
    if (same) group.push(log);
    else groups.push([log]);
  }
  return groups;
}
