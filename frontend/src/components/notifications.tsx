// Shared pieces for the bell dropdown and the Notifications page.
import React from 'react';
import {
  ArrowRight, Bell, CalendarClock, FileText, IndianRupee, Info, ListChecks, Package, PlugZap, ShieldCheck, Target, UserRound,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import type { NotificationItem } from '../types/erp';
import { Modal } from './ui';

export const SEVERITY_LABEL: Record<string, string> = { info: 'Info', warning: 'Needs action', alert: 'Urgent' };

export function notificationTime(iso: string) {
  const mins = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60_000));
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins} min ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.floor(hours / 24);
  return days === 1 ? 'yesterday' : `${days} days ago`;
}

/** Where a notification takes you; leads open straight on the lead. */
export function notificationTarget(n: NotificationItem) {
  if (n.entity_type === 'Lead' && n.entity_id && n.link_path.startsWith('/sales/leads')) {
    return `/sales/leads?lead=${encodeURIComponent(n.entity_id)}`;
  }
  return n.link_path;
}

export function notificationActionLabel(n: NotificationItem) {
  if (n.entity_type === 'Lead' && n.link_path.startsWith('/sales/leads')) return 'Open lead';
  if (n.link_path.startsWith('/admin/approvals')) return 'Open approvals';
  if (n.link_path.startsWith('/admin/indiamart')) return 'Open IndiaMART';
  if (n.link_path.startsWith('/sales/quotations')) return 'Open quotation';
  return 'Open';
}

export const NOTIFICATION_KINDS = ['Quotation', 'Lead', 'Follow-up', 'Task', 'Payment', 'IndiaMART', 'Product', 'Approval', 'Account', 'Update'] as const;
export type NotificationKind = typeof NOTIFICATION_KINDS[number];

const KIND_ICON: Record<NotificationKind, LucideIcon> = {
  Quotation: FileText,
  Lead: Target,
  'Follow-up': CalendarClock,
  Task: ListChecks,
  Payment: IndianRupee,
  IndiaMART: PlugZap,
  Product: Package,
  Approval: ShieldCheck,
  Account: UserRound,
  Update: Bell,
};

/** What a notification is about, from what it is linked to. */
export function notificationKind(n: NotificationItem): NotificationKind {
  const t = n.entity_type;
  const p = n.link_path || '';
  if (t === 'Quotation' || p.startsWith('/sales/quotations')) return 'Quotation';
  if (p.startsWith('/admin/indiamart') || /indiamart/i.test(n.title)) return 'IndiaMART';
  if (t === 'FollowUp' || p.startsWith('/sales/followups')) return 'Follow-up';
  if (t === 'SalesTask' || t === 'Task' || p.startsWith('/sales/tasks')) return 'Task';
  if (t === 'SalesPaymentCollection' || p.startsWith('/admin/receivables') || p.startsWith('/sales/payments')) return 'Payment';
  if (t === 'Lead' || p.startsWith('/sales/leads')) return 'Lead';
  if (t === 'Product' || t === 'ProductCategory' || p.startsWith('/sales/products')) return 'Product';
  if (p.startsWith('/admin/approvals')) return 'Approval';
  if (t === 'User') return 'Account';
  return 'Update';
}

function localDay(iso: string) {
  const d = new Date(iso);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** "Today", "Yesterday" or "Mon, 21 Dec" for grouping rows under a heading. */
export function notificationDay(iso: string, short = false): string {
  const day = localDay(iso);
  const now = new Date();
  const today = localDay(now.toISOString());
  const y = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  const yesterday = localDay(y.toISOString());
  if (day === today) return 'Today';
  if (day === yesterday) return 'Yesterday';
  if (short) return 'Earlier';
  return new Date(iso).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', year: day.slice(0, 4) === today.slice(0, 4) ? undefined : 'numeric' });
}

/** Splits rows into [heading, rows] groups, keeping their order. */
export function groupByDay(rows: NotificationItem[], short = false): Array<[string, NotificationItem[]]> {
  const groups: Array<[string, NotificationItem[]]> = [];
  for (const n of rows) {
    const heading = notificationDay(n.created_at, short);
    const last = groups[groups.length - 1];
    if (last && last[0] === heading) last[1].push(n);
    else groups.push([heading, [n]]);
  }
  return groups;
}

/** One notification: the row opens what it is about; the (i) button shows the full message. */
export function NotificationRow({
  n,
  onOpen,
  onDetails,
}: {
  n: NotificationItem;
  onOpen: (n: NotificationItem) => void;
  onDetails: (n: NotificationItem) => void;
}) {
  const kind = notificationKind(n);
  const Icon = KIND_ICON[kind];
  return (
    <li className={`notif-row notif-sev-row-${n.severity}${n.is_read ? '' : ' is-unread'}`}>
      <button type="button" className="notif-row-main" onClick={() => onOpen(n)}>
        <span className="notif-row-icon" aria-hidden="true"><Icon size={16} /></span>
        <span className="notif-row-body">
          <span className="notif-row-title">
            {!n.is_read && <span className="notif-row-dot" aria-hidden="true" />}
            {!n.is_read && <span className="sr-only">Unread: </span>}
            {n.title}
          </span>
          <span className="notif-row-message">{n.message}</span>
          <span className="notif-row-meta">
            {kind}
            {n.severity !== 'info' && <> · <span className={`notif-row-sev notif-row-sev-${n.severity}`}>{SEVERITY_LABEL[n.severity]}</span></>}
            {' · '}{notificationTime(n.created_at)}
          </span>
        </span>
      </button>
      <button type="button" className="notif-row-more" aria-label={`Details: ${n.title}`} title="Details" onClick={() => onDetails(n)}>
        <Info size={15} aria-hidden="true" />
      </button>
    </li>
  );
}

/** The full message in a popup, with a button to open what it is about. */
export function NotificationDetail({
  n,
  onClose,
  onGo,
}: {
  n: NotificationItem | null;
  onClose: () => void;
  onGo: (n: NotificationItem) => void;
}) {
  return (
    <Modal open={Boolean(n)} onClose={onClose} title="Notification">
      {n && (
        <div className="notif-detail">
          <div className="notif-detail-meta">
            <span className={`notif-sev notif-sev-${n.severity}`}>{SEVERITY_LABEL[n.severity] || 'Info'}</span>
            <span>{notificationKind(n)}</span>
            <span>{new Date(n.created_at).toLocaleString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' })}</span>
            <span className="muted">· {notificationTime(n.created_at)}</span>
          </div>
          <h3 className="notif-detail-title">{n.title}</h3>
          <p className="notif-detail-message">{n.message}</p>
          {n.target_role && (
            <dl className="notif-detail-facts">
              <div><dt>Sent to</dt><dd>{n.target_role} team</dd></div>
            </dl>
          )}
          <div className="row-actions" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn btn-secondary" onClick={onClose}>Close</button>
            {n.link_path && (
              <button type="button" className="btn btn-primary" onClick={() => onGo(n)}>
                {notificationActionLabel(n)} <ArrowRight size={15} />
              </button>
            )}
          </div>
        </div>
      )}
    </Modal>
  );
}
