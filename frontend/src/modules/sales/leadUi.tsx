import React, { useEffect, useState } from 'react';
import {
  CalendarClock,
  Copy,
  Edit2,
  FileText,
  Mail,
  MessageSquare,
  PhoneCall,
  Tag,
  Target,
  Trash2,
  ReceiptIndianRupee,
} from 'lucide-react';
import { useToast } from '../../context/ToastContext';
import type { LeadItem, LeadStage } from '../../types/erp';

/* ---------- dates ---------- */

/** Today as YYYY-MM-DD in the browser's own time zone (toISOString would give UTC, i.e. yesterday before 5:30 am IST). */
export function localToday(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function parseLocalDate(value: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(value || '');
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : null;
}

function daysFromToday(value: string): number | null {
  const d = parseLocalDate(value);
  if (!d) return null;
  const today = parseLocalDate(localToday())!;
  return Math.round((d.getTime() - today.getTime()) / 86_400_000);
}

/** "24 Dec 2026" */
export function formatDate(value: string | null | undefined): string {
  const d = value ? parseLocalDate(value) : null;
  if (!d) return '';
  return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
}

/** "Wed 23 Dec, 11:00 am" */
export function formatDateTime(date: string, time?: string | null): string {
  const d = parseLocalDate(date);
  if (!d) return date;
  const day = d.toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' });
  if (!time) return day;
  const [h, m] = time.split(':').map(Number);
  if (Number.isNaN(h)) return day;
  const suffix = h >= 12 ? 'pm' : 'am';
  const hour12 = h % 12 === 0 ? 12 : h % 12;
  return `${day}, ${hour12}:${String(m || 0).padStart(2, '0')} ${suffix}`;
}

export type FollowupTone = 'over' | 'today' | 'later' | 'none';

export function followupInfo(date: string | null | undefined): { label: string; tone: FollowupTone; days: number | null } {
  if (!date) return { label: 'Not scheduled', tone: 'none', days: null };
  const days = daysFromToday(date);
  if (days === null) return { label: date, tone: 'later', days: null };
  if (days < 0) return { label: `Overdue ${-days}d`, tone: 'over', days };
  if (days === 0) return { label: 'Today', tone: 'today', days };
  if (days === 1) return { label: 'Tomorrow', tone: 'later', days };
  const d = parseLocalDate(date)!;
  const sameYear = d.getFullYear() === new Date().getFullYear();
  const label = days < 7
    ? d.toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' })
    : d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', ...(sameYear ? {} : { year: 'numeric' }) });
  return { label, tone: 'later', days };
}

/** Open leads only: a Won or Lost lead has no follow-up to chase. */
export function isOpenLead(lead: LeadItem) {
  return lead.stage !== 'Won' && lead.stage !== 'Lost';
}

export function isFollowupOverdue(lead: LeadItem) {
  return isOpenLead(lead) && followupInfo(lead.next_followup_date).tone === 'over';
}

export function FollowupChip({ date, prefix }: { date: string | null | undefined; prefix?: string }) {
  const info = followupInfo(date);
  return (
    <span className={`lead-fu-chip lead-fu-${info.tone}`} title={date ? formatDate(date) : undefined}>
      {prefix ? `${prefix} ` : ''}{info.label}
    </span>
  );
}

/* ---------- small display pieces ---------- */

export const STAGE_TONE: Record<LeadStage, string> = {
  New: 'new',
  Contacted: 'contacted',
  Qualified: 'qualified',
  'Proposal Sent': 'proposal',
  Negotiation: 'negotiation',
  Won: 'won',
  Lost: 'lost',
};

export function PriorityTag({ priority, compact = false }: { priority: LeadItem['priority']; compact?: boolean }) {
  const p = (priority || 'Medium').toLowerCase();
  return (
    <span className={`lead-prio lead-prio-${p}`} title={`${priority} priority`}>
      <span className="lead-prio-dot" aria-hidden="true" />
      {compact ? <span className="sr-only">{priority} priority</span> : priority}
    </span>
  );
}

export function OwnerInitials({ name }: { name: string }) {
  const clean = (name || '').trim();
  if (!clean) return null;
  const parts = clean.split(/\s+/);
  const initials = (parts.length > 1 ? `${parts[0][0]}${parts[1][0]}` : clean.slice(0, 2)).toUpperCase();
  return (
    <span className="lead-owner" title={`Owner: ${clean}`} aria-label={`Owner: ${clean}`}>
      {initials}
    </span>
  );
}

/** True on phones and tablets (touch, no mouse): the only devices that can place a call from a tel: link. */
export function useCanDial() {
  const query = '(hover: none) and (pointer: coarse)';
  const [coarse, setCoarse] = useState(() => typeof window !== 'undefined' && window.matchMedia(query).matches);
  useEffect(() => {
    const mq = window.matchMedia(query);
    const update = () => setCoarse(mq.matches);
    mq.addEventListener('change', update);
    return () => mq.removeEventListener('change', update);
  }, []);
  return coarse;
}

export function useNarrowScreen(maxWidth = 640) {
  const query = `(max-width: ${maxWidth}px)`;
  const [narrow, setNarrow] = useState(() => typeof window !== 'undefined' && window.matchMedia(query).matches);
  useEffect(() => {
    const mq = window.matchMedia(query);
    const update = () => setNarrow(mq.matches);
    mq.addEventListener('change', update);
    return () => mq.removeEventListener('change', update);
  }, [query]);
  return narrow;
}

export function telHref(phone: string) {
  const digits = (phone || '').replace(/[^\d+]/g, '');
  return digits ? `tel:${digits}` : null;
}

/** Copies a phone number and says so in a toast. */
export function useCopyPhone() {
  const { showSuccess, showError } = useToast();
  return async (phone: string) => {
    try {
      await navigator.clipboard.writeText(phone);
      showSuccess(`${phone} copied.`);
    } catch {
      showError('Could not copy the number.');
    }
  };
}

/** On a phone: opens the dialer. On a computer: copies the number. */
export function PhoneLink({ phone }: { phone: string }) {
  const canDial = useCanDial();
  const copyPhone = useCopyPhone();
  const href = telHref(phone);
  if (!phone || !href) return null;
  if (canDial) {
    return (
      <a className="lead-phone" href={href} onClick={(e) => e.stopPropagation()}>
        <PhoneCall size={12} aria-hidden="true" /> {phone}
      </a>
    );
  }
  return (
    <button
      type="button"
      className="lead-phone"
      title="Click to copy this number"
      onClick={(e) => {
        e.stopPropagation();
        void copyPhone(phone);
      }}
    >
      {phone} <Copy size={11} aria-hidden="true" />
    </button>
  );
}

/* ---------- the ⋮ menu ---------- */

export type LeadMenuAction =
  | 'stage' | 'followup' | 'quotation' | 'receipt'
  | 'call' | 'whatsapp' | 'email'
  | 'note' | 'tags'
  | 'edit' | 'clone' | 'delete';

export interface LeadMenuItem {
  key: LeadMenuAction;
  label: string;
  icon: React.ReactNode;
  href?: string | null;
  external?: boolean;
  disabledHint?: string;
  danger?: boolean;
  groupStart?: boolean;
}

export function whatsappHref(phone: string) {
  const digits = (phone || '').replace(/\D/g, '');
  return digits ? `https://wa.me/${digits}` : null;
}

export function WhatsAppGlyph({ size = 16 }: { size?: number }) {
  return (
    <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24">
      <path fill="#25D366" d="M12 2.5a9.3 9.3 0 0 0-7.98 14.08L3 21l4.58-1.02A9.3 9.3 0 1 0 12 2.5Z" />
      <path
        fill="#fff"
        d="M8.18 7.08c-.25 0-.52.02-.76.2-.32.24-.94.91-.94 2.2 0 1.3.96 2.55 1.1 2.73.14.18 1.87 3 4.63 4.08 2.27.9 2.75.72 3.24.67.49-.05 1.58-.65 1.8-1.27.23-.63.23-1.17.16-1.28-.06-.12-.24-.19-.5-.32l-1.72-.85c-.23-.12-.4-.17-.57.1-.17.25-.65.82-.8.99-.14.17-.3.19-.53.07a6.95 6.95 0 0 1-2.05-1.27 7.7 7.7 0 0 1-1.42-1.76c-.15-.25-.02-.38.1-.5.11-.1.25-.29.37-.43.13-.15.17-.25.25-.42.08-.17.04-.32-.02-.45l-.77-1.86c-.2-.49-.4-.6-.7-.63-.13-.01-.28-.02-.42-.02Z"
      />
    </svg>
  );
}

/** canDial: a phone gets "Call" (tel: link); a computer gets "Copy number" (handled as the 'call' action). */
export function leadMenuItems(lead: LeadItem, canDial = true): LeadMenuItem[] {
  const tel = telHref(lead.contact_phone);
  const wa = whatsappHref(lead.contact_phone);
  const mail = lead.contact_email ? `mailto:${lead.contact_email}` : null;
  const phoneItem: LeadMenuItem = canDial || !tel
    ? { key: 'call', label: 'Call', icon: <PhoneCall size={16} />, href: tel, disabledHint: tel ? undefined : 'No phone', groupStart: true }
    : { key: 'call', label: 'Copy number', icon: <Copy size={16} />, disabledHint: lead.contact_phone, groupStart: true };
  return [
    { key: 'stage', label: 'Change stage', icon: <Target size={16} /> },
    { key: 'followup', label: 'Schedule follow-up', icon: <CalendarClock size={16} /> },
    { key: 'quotation', label: 'Create quotation', icon: <FileText size={16} /> },
    { key: 'receipt', label: 'Payment receipt', icon: <ReceiptIndianRupee size={16} /> },
    phoneItem,
    { key: 'whatsapp', label: 'WhatsApp', icon: <WhatsAppGlyph />, href: wa, external: true, disabledHint: wa ? undefined : 'No phone' },
    { key: 'email', label: 'Email', icon: <Mail size={16} />, href: mail, disabledHint: mail ? undefined : 'No email' },
    { key: 'note', label: 'Add note', icon: <MessageSquare size={16} />, groupStart: true },
    { key: 'tags', label: 'Edit tags', icon: <Tag size={16} /> },
    { key: 'edit', label: 'Edit lead', icon: <Edit2 size={16} />, groupStart: true },
    { key: 'clone', label: 'Clone lead', icon: <Copy size={16} /> },
    { key: 'delete', label: 'Delete lead', icon: <Trash2 size={16} />, danger: true, groupStart: true },
  ];
}
