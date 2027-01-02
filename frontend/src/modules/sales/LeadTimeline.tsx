/** Lead drawer timeline: newest first, the latest 2 entries, then "Show more". */
import { useState } from 'react';
import {
  Activity,
  CalendarCheck,
  CalendarClock,
  ChevronDown,
  ChevronUp,
  CircleDot,
  FileText,
  IndianRupee,
  MessageSquareText,
  PlugZap,
  RotateCcw,
  Sparkles,
  Truck,
  UserRoundCheck,
} from 'lucide-react';
import type { AuditLogItem } from '../../types/erp';
import { agoText } from './indiamart';

const INITIAL = 2;

const LABELS: Record<string, { title: string; icon: typeof Activity; tone: string }> = {
  CREATE_LEAD: { title: 'Lead created', icon: Sparkles, tone: 'blue' },
  UPDATE_LEAD: { title: 'Lead details updated', icon: Activity, tone: 'slate' },
  ADD_LEAD_DOCUMENTS: { title: 'Documents added', icon: FileText, tone: 'blue' },
  REMOVE_LEAD_DOCUMENT: { title: 'Document removed', icon: FileText, tone: 'slate' },
  CHANGE_LEAD_STAGE: { title: 'Stage changed', icon: CircleDot, tone: 'blue' },
  SET_DELIVERY_DATE: { title: 'Delivery date', icon: Truck, tone: 'blue' },
  CHANGE_WORK_STEP: { title: 'Order progress', icon: CircleDot, tone: 'green' },
  ADD_LEAD_NOTE: { title: 'Note added', icon: MessageSquareText, tone: 'slate' },
  SCHEDULE_FOLLOWUP: { title: 'Follow-up scheduled', icon: CalendarClock, tone: 'orange' },
  RESCHEDULE_FOLLOWUP: { title: 'Follow-up rescheduled', icon: CalendarClock, tone: 'orange' },
  COMPLETE_FOLLOWUP: { title: 'Follow-up completed', icon: CalendarCheck, tone: 'green' },
  ADD_FOLLOWUP_REMARK: { title: 'Remark added', icon: MessageSquareText, tone: 'slate' },
  KEEP_LEAD_OPEN: { title: 'Kept open after 3 calls', icon: RotateCcw, tone: 'orange' },
  RECORD_PAYMENT_COLLECTION: { title: 'Payment recorded', icon: IndianRupee, tone: 'green' },
  'IndiaMART Enquiry': { title: 'IndiaMART enquiry received', icon: PlugZap, tone: 'blue' },
  'IndiaMART Reassign': { title: 'Reassigned by Owner', icon: UserRoundCheck, tone: 'slate' },
};

function describe(log: AuditLogItem) {
  const known = LABELS[log.action];
  if (known) return known;
  const title = log.action.charAt(0) + log.action.slice(1).toLowerCase().replace(/_/g, ' ');
  return { title, icon: Activity, tone: 'slate' };
}

function when(iso: string) {
  return new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' });
}

const arrow = (s: string) => s.replace(/\s*->\s*/g, ' → ');

export function LeadTimeline({ logs, loading }: { logs: AuditLogItem[]; loading?: boolean }) {
  const [expanded, setExpanded] = useState(false);

  if (loading) return <div className="muted" style={{ fontSize: 12 }}>Loading activity…</div>;
  if (!logs.length) return <div className="lead-tl-empty">No activity yet. Stage changes, notes and follow-ups appear here.</div>;

  const sorted = [...logs].sort((a, b) => b.timestamp.localeCompare(a.timestamp));
  const shown = expanded ? sorted : sorted.slice(0, INITIAL);
  const hidden = sorted.length - INITIAL;

  return (
    <div>
      <ol className="lead-tl">
        {shown.map((log) => {
          const d = describe(log);
          const Icon = d.icon;
          const isFollowup = log.entity_type === 'FollowUp';
          const change = log.previous_state || log.new_state
            ? `${log.previous_state ? `${arrow(log.previous_state)} → ` : ''}${arrow(log.new_state || '')}`
            : '';
          return (
            <li key={log.id} className="lead-tl-item">
              <span className={`lead-tl-dot tone-${d.tone}`} aria-hidden="true"><Icon size={13} /></span>
              <div className="lead-tl-body">
                <div className="lead-tl-title">{d.title}</div>
                {isFollowup && log.entity_label && <div className="lead-tl-detail">{log.entity_label}</div>}
                {change && log.action !== 'CREATE_LEAD' && <div className="lead-tl-detail">{change}</div>}
                {log.reason && <div className="lead-tl-note">{arrow(log.reason)}</div>}
                <div className="lead-tl-meta">
                  by <strong>{log.actor_username || 'system'}</strong>
                  {' · '}
                  <time dateTime={log.timestamp}>{when(log.timestamp)}</time>
                  {' · '}
                  {agoText(log.timestamp)}
                </div>
              </div>
            </li>
          );
        })}
      </ol>
      {hidden > 0 && (
        <button type="button" className="lead-tl-more" aria-expanded={expanded} onClick={() => setExpanded((v) => !v)}>
          {expanded ? <><ChevronUp size={14} /> Show less</> : <><ChevronDown size={14} /> Show more ({hidden})</>}
        </button>
      )}
    </div>
  );
}
