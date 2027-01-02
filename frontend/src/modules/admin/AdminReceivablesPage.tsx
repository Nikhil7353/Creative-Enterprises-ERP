import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { BadgeCheck, Search } from 'lucide-react';
import { api } from '../../api/client';
import { useToast } from '../../context/ToastContext';
import { AdminHead, DataTable, ErrorBanner, LoadingState, MetricStrip, Modal, Money, SegTabs, exactINR, formatINRShort } from '../../components/ui';

interface ReceivablePayment {
  id: number;
  number: string;
  amount_inr: string;
  payment_date: string;
  method: string;
  paid_to: string;
  reference_no: string;
  payment_type: string;
  status: string;
  customer_name: string;
  lead_id: number | null;
  lead_code: string;
  lead_title: string;
  recorded_by_name: string;
  notes: string;
}

interface ReceivableDeal {
  lead_id: number;
  lead_code: string;
  lead_title: string;
  stage: string;
  company_name: string;
  salesperson: string;
  deal_value_inr: string | null;
  advance_percent: string | null;
  advance_asked_inr: string | null;
  received_inr: string;
  verified_inr: string;
  remaining_inr: string | null;
  advance_due_inr: string | null;
  paid_percent: number | null;
  age_days: number | null;
  age_bucket: string;
  last_payment_date: string | null;
  unverified_count: number;
}

interface ReceivablesData {
  summary: {
    deal_value_inr: string;
    received_inr: string;
    unlinked_inr: string;
    verified_inr: string;
    remaining_inr: string;
    advance_due_inr: string;
    advance_due_count: number;
    pending_count: number;
    pending_inr: string;
    aging: Array<{ bucket: string; amount_inr: string }>;
  };
  deals: ReceivableDeal[];
  pending: ReceivablePayment[];
  recently_verified: ReceivablePayment[];
}

type Tab = 'verify' | 'deals' | 'verified';

const inr = (v: string | number | null | undefined) =>
  new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(Number(v || 0));

const bucketTone = (b: string) => (b.startsWith('60') ? 'late' : b.startsWith('31') ? 'warn' : 'ok');
const ageTone = (b: string) => (b.startsWith('No') ? 'none' : bucketTone(b));

export function AdminReceivablesPage() {
  const navigate = useNavigate();
  const { showSuccess, showError } = useToast();
  const [data, setData] = useState<ReceivablesData | null>(null);
  const [error, setError] = useState('');
  const [tab, setTab] = useState<Tab>('verify');
  const [search, setSearch] = useState('');
  const [verifying, setVerifying] = useState<ReceivablePayment | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    setError('');
    api.get<ReceivablesData>('/admin/receivables/')
      .then((d) => {
        setData(d);
        setTab((t) => (t === 'verify' && d.pending.length === 0 ? 'deals' : t));
      })
      .catch((err) => setError(err instanceof Error ? err.message : 'Unable to load receivables.'));
  }, []);

  useEffect(() => {
    load();
    window.addEventListener('ce-erp-refresh', load);
    return () => window.removeEventListener('ce-erp-refresh', load);
  }, [load]);

  async function verify() {
    if (!verifying) return;
    setBusy(true);
    try {
      await api.post(`/admin/receivables/payments/${verifying.id}/verify/`, { note: note.trim() });
      showSuccess(`${verifying.number} · ${inr(verifying.amount_inr)} verified. ${verifying.recorded_by_name || 'The salesperson'} has been notified.`);
      setVerifying(null);
      setNote('');
      load();
      window.dispatchEvent(new Event('ce-erp-approvals-changed'));
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Could not verify the payment.');
    } finally {
      setBusy(false);
    }
  }

  const q = search.trim().toLowerCase();
  const match = (...vals: string[]) => !q || vals.some((v) => (v || '').toLowerCase().includes(q));
  const deals = useMemo(() => (data?.deals || []).filter((d) => match(d.lead_code, d.lead_title, d.company_name, d.salesperson)), [data, q]);
  const pending = useMemo(() => (data?.pending || []).filter((p) => match(p.number, p.customer_name, p.lead_code, p.reference_no, p.paid_to, p.recorded_by_name)), [data, q]);
  const verified = useMemo(() => (data?.recently_verified || []).filter((p) => match(p.number, p.customer_name, p.lead_code, p.reference_no, p.paid_to)), [data, q]);
  const outstanding = deals.filter((d) => Number(d.remaining_inr || 0) > 0).length;

  if (!data && !error) return <LoadingState label="Loading receivables…" />;
  const s = data?.summary;
  const agingTotal = (s?.aging || []).reduce((t, a) => t + Number(a.amount_inr || 0), 0);

  const paymentColumns = (withAction: boolean) => [
    {
      key: 'when', header: 'Paid on', width: '12%',
      render: (p: ReceivablePayment) => <div><div className="im-cell-main num">{p.payment_date}</div><div className="im-cell-sub">{p.number}</div></div>,
    },
    {
      key: 'who', header: 'Customer / lead', width: '28%',
      render: (p: ReceivablePayment) => (
        <div style={{ minWidth: 0 }}>
          <div className="im-cell-main im-clamp">{p.customer_name}</div>
          <div className="im-cell-sub im-clamp">{p.lead_code ? `${p.lead_code} · ${p.lead_title}` : p.payment_type}</div>
        </div>
      ),
    },
    {
      key: 'how', header: 'Mode & account', width: '20%',
      render: (p: ReceivablePayment) => <div><div className="im-cell-main">{p.method}</div>{p.paid_to && <div className="im-cell-sub">to <strong>{p.paid_to}</strong></div>}<div className="im-cell-sub num">{p.reference_no || 'No reference'}</div></div>,
    },
    { key: 'by', header: 'Recorded by', width: '14%', render: (p: ReceivablePayment) => <span className="im-cell-sub">{p.recorded_by_name || '—'}</span> },
    { key: 'amt', header: 'Amount', width: '12%', align: 'right' as const, render: (p: ReceivablePayment) => <Money value={p.amount_inr} className="recv-amt" /> },
    {
      key: 'act', header: '', width: '14%', align: 'right' as const,
      render: (p: ReceivablePayment) => withAction ? (
        <button type="button" className="btn btn-success btn-sm" onClick={(e) => { e.stopPropagation(); setVerifying(p); setNote(''); }}>
          <BadgeCheck size={14} /> Verify
        </button>
      ) : <span className="deal-status ok">Verified</span>,
    },
  ];

  return (
    <div className="ad-page">
      <AdminHead
        title="Receivables"
        subtitle="What each deal is worth, what has come in, what is still due, and payments waiting for your check"
      />
      {error && <ErrorBanner message={error} onRetry={load} />}

      {s && (
        <MetricStrip
          label="Receivables summary"
          items={[
            { label: 'Deal value', value: <Money value={s.deal_value_inr} />, sub: `${data?.deals.length || 0} deals` },
            { label: 'Received', value: <Money value={s.received_inr} />, sub: <><Money value={s.verified_inr} /> verified{Number(s.unlinked_inr) > 0 && <>, <Money value={s.unlinked_inr} /> without a lead</>}</>, tone: 'good' },
            {
              label: 'Still due',
              value: <Money value={s.remaining_inr} />,
              sub: s.advance_due_count ? <><Money value={s.advance_due_inr} /> advance due on {s.advance_due_count}</> : 'No advance pending',
              tone: Number(s.remaining_inr) > 0 ? 'warn' : 'good',
              onClick: () => setTab('deals'),
              active: tab === 'deals',
            },
            {
              label: 'Waiting for your check',
              value: s.pending_count,
              sub: s.pending_count ? <><Money value={s.pending_inr} /> to verify</> : 'All verified',
              tone: s.pending_count ? 'bad' : 'good',
              onClick: () => setTab('verify'),
              active: tab === 'verify',
            },
          ]}
        />
      )}

      {s && agingTotal > 0 && (
        <section className="card ad-panel-body ad-aging" aria-label="Money still due, by age since the deal was won">
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, fontSize: 12.5 }}>
            <strong style={{ color: '#0f2236' }}>Still due, by age since won</strong>
            <span className="muted"><Money value={agingTotal} /> in total</span>
          </div>
          <div className="ad-aging-bar">
            {s.aging.map((a) => Number(a.amount_inr) > 0 && (
              <span key={a.bucket} className={ageTone(a.bucket)} style={{ width: `${(Number(a.amount_inr) / agingTotal) * 100}%` }} title={`${a.bucket}: ${exactINR(a.amount_inr)}`} />
            ))}
          </div>
          <div className="ad-aging-key">
            {s.aging.map((a) => (
              <span key={a.bucket} className={ageTone(a.bucket)}>{a.bucket} <strong className="num" title={exactINR(a.amount_inr)}>{formatINRShort(a.amount_inr)}</strong></span>
            ))}
          </div>
        </section>
      )}

      <div className="ad-toolbar">
        <SegTabs<Tab>
          label="Receivables views"
          value={tab}
          onChange={setTab}
          tabs={[
            { key: 'verify', label: 'To verify', count: pending.length, tone: 'late' },
            { key: 'deals', label: 'Deals', count: outstanding },
            { key: 'verified', label: 'Recently verified' },
          ]}
        />
        <label className="ad-search">
          <Search size={14} aria-hidden="true" />
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Customer, lead, UTR, salesperson…" aria-label="Search receivables" />
        </label>
      </div>

      {tab === 'verify' && (
        <DataTable<ReceivablePayment>
          rows={pending}
          rowKey={(p) => p.id}
          onRowClick={(p) => p.lead_id && navigate(`/sales/leads?lead=${p.lead_id}`)}
          pagination={{ pageSize: 10, itemLabel: 'payments', resetKey: search }}
          emptyTitle="Nothing to verify"
          emptyDescription="Payments recorded by Sales appear here until you check them against the bank."
          columns={paymentColumns(true)}
        />
      )}

      {tab === 'deals' && (
        <DataTable<ReceivableDeal>
          rows={deals}
          rowKey={(d) => d.lead_id}
          onRowClick={(d) => navigate(`/sales/leads?lead=${d.lead_id}`)}
          pagination={{ pageSize: 10, itemLabel: 'deals', resetKey: search }}
          emptyTitle="No deals with payments yet"
          emptyDescription="Deals appear here once a deal value or payment is entered on a lead."
          columns={[
            {
              key: 'lead', header: 'Deal', width: '27%',
              render: (d) => (
                <div style={{ minWidth: 0 }}>
                  <div className="im-cell-main im-clamp">{d.company_name || d.lead_title}</div>
                  <div className="im-cell-sub im-clamp"><span className="num">{d.lead_code}</span> · {d.lead_title}</div>
                </div>
              ),
            },
            { key: 'sp', header: 'Salesperson', width: '12%', render: (d) => <span className="im-cell-sub">{d.salesperson || '—'}</span> },
            { key: 'deal', header: 'Deal value', width: '12%', align: 'right', render: (d) => (d.deal_value_inr ? <Money value={d.deal_value_inr} /> : <span className="im-cell-sub">—</span>) },
            {
              key: 'recv', header: 'Received', width: '17%',
              render: (d) => (
                <div>
                  <div className="num recv-amt">{inr(d.received_inr)}{d.unverified_count > 0 && <span className="deal-pending"> · {d.unverified_count} to verify</span>}</div>
                  {d.paid_percent != null && (
                    <div className="deal-bar" style={{ marginTop: 4 }}><span style={{ width: `${Math.min(100, d.paid_percent)}%` }} /></div>
                  )}
                </div>
              ),
            },
            {
              key: 'rem', header: 'Remaining', width: '13%', align: 'right',
              render: (d) => d.remaining_inr == null ? <span className="im-cell-sub">No deal value</span> : (
                <div>
                  <div className={`num ${Number(d.remaining_inr) > 0 ? 'recv-due' : 'recv-amt'}`}>{Number(d.remaining_inr) > 0 ? inr(d.remaining_inr) : 'Paid'}</div>
                  {Number(d.advance_due_inr || 0) > 0 && <div className="im-cell-sub">advance due {inr(d.advance_due_inr)}</div>}
                </div>
              ),
            },
            {
              key: 'age', header: 'Age', width: '10%',
              render: (d) => d.age_bucket ? <span className={`recv-age ${bucketTone(d.age_bucket)}`}>{d.age_bucket}</span> : <span className="im-cell-sub">—</span>,
            },
            { key: 'last', header: 'Last payment', width: '9%', render: (d) => <span className="im-cell-sub num">{d.last_payment_date || '—'}</span> },
          ]}
        />
      )}

      {tab === 'verified' && (
        <DataTable<ReceivablePayment>
          rows={verified}
          rowKey={(p) => p.id}
          onRowClick={(p) => p.lead_id && navigate(`/sales/leads?lead=${p.lead_id}`)}
          emptyTitle="No verified payments yet"
          emptyDescription="Payments you verify appear here."
          columns={paymentColumns(false)}
        />
      )}

      <Modal open={Boolean(verifying)} onClose={() => !busy && setVerifying(null)} title={`Verify ${verifying?.number || ''}`}>
        {verifying && (
          <div style={{ display: 'grid', gap: 14 }}>
            <p className="im-modal-text">
              Confirm <strong>{inr(verifying.amount_inr)}</strong> from <strong>{verifying.customer_name}</strong> by {verifying.method}
              {verifying.reference_no ? <> (ref <span className="num">{verifying.reference_no}</span>)</> : ''} on {verifying.payment_date} has reached {verifying.paid_to ? <><strong>{verifying.paid_to}</strong>{verifying.method === 'Cash' ? '' : '’s account'}</> : 'the bank'}.{!verifying.reference_no && verifying.method !== 'Cash' && ' No reference number was given, so match the amount and date.'}
            </p>
            <div className="field">
              <label htmlFor="verify-note">Note (optional)</label>
              <input id="verify-note" className="input" value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Seen in HDFC statement 25 Dec" />
            </div>
            <div className="row-actions" style={{ justifyContent: 'flex-end' }}>
              <button type="button" className="btn btn-secondary" onClick={() => setVerifying(null)} disabled={busy}>Cancel</button>
              <button type="button" className="btn btn-success" onClick={verify} disabled={busy}>
                <BadgeCheck size={14} /> {busy ? 'Verifying…' : 'Mark verified'}
              </button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
