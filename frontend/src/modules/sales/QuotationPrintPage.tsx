import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { Download, Printer } from 'lucide-react';
import { api } from '../../api/client';
import brandLogo from '../../creative-enterprises-logo.svg';
import type { QuotationLetterhead } from './QuotationSettingsPanel';
import { amountInWords } from './amountInWords';
import { downloadQuotationPdf, quotationFileName } from './quotationPdf';
import './quotationPrint.css';

interface QuotationDocument {
  id: number;
  quote_number: string;
  version: number;
  date: string;
  status: string;
  enquiry_ref: string;
  enquiry_date: string | null;
  delivery_term: string;
  despatch_mode: string;
  vendor_code: string;
  payment_mode: string;
  payment_term: string;
  quote_validity: string;
  destination: string;
  customer: { name: string; address: string; state: string; state_code: string };
  ship_to: string;
  lines: Array<{ description: string; detail: string; quantity: string; unit: string; rate: string; amount: string }>;
  total: string;
  letterhead: QuotationLetterhead;
}

const amount = (v: string) => {
  const n = Number(v);
  return new Intl.NumberFormat('en-IN', { minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 2 }).format(n);
};
const day = (v: string | null) =>
  v ? new Date(v.length === 10 ? `${v}T12:00:00` : v).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: '2-digit' }).replace(/ /g, '-') : '-';

/** The quotation in Creative Enterprises' own format, to print or download. The server makes the PDF: sales/quotation_pdf.py. */
export function QuotationPrintPage() {
  const { id } = useParams();
  const [doc, setDoc] = useState<QuotationDocument | null>(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');

  useEffect(() => {
    api.get<QuotationDocument>(`/sales/quotations/${id}/document/`).then(setDoc)
      .catch((err) => setError(err instanceof Error ? err.message : 'Unable to open this quotation.'));
  }, [id]);

  useEffect(() => {
    if (!doc) return;
    const before = document.title;
    // Browsers suggest the page title as the PDF's file name.
    document.title = quotationFileName(doc.quote_number, doc.version, doc.customer.name);
    return () => { document.title = before; };
  }, [doc]);

  if (error) return <p className="qp-message" role="alert">{error}</p>;
  if (!doc) return <p className="qp-message">Loading quotation…</p>;

  async function download() {
    if (!doc) return;
    setSaving(true);
    setSaveError('');
    try {
      await downloadQuotationPdf(doc.id, quotationFileName(doc.quote_number, doc.version, doc.customer.name));
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'Unable to make the PDF. Try again.');
    } finally {
      setSaving(false);
    }
  }

  const h = doc.letterhead;
  const ready = doc.status === 'Approved' || doc.status === 'Accepted';
  const stamp = doc.status === 'Superseded' ? 'SUPERSEDED' : 'NOT APPROVED';
  const clauses = h.terms.split(/\n\s*\n/).map((block) => block.trim()).filter(Boolean).map((block) => {
    const [title, ...rest] = block.split('\n');
    return { title, body: rest.join(' ') };
  });

  return (
    <div className="qp-screen">
      <div className="qp-bar">
        <span>{ready ? 'Ready to send to the customer.' : doc.status === 'Superseded' ? 'A newer revision replaced this quotation.' : 'Preview only: the Owner has not approved this quotation yet.'}</span>
        <div className="qp-actions">
          <button type="button" className="qp-quiet" onClick={() => window.print()}><Printer size={16} aria-hidden="true" /> Print</button>
          <button type="button" onClick={() => void download()} disabled={saving}><Download size={16} aria-hidden="true" /> {saving ? 'Making PDF…' : 'Download PDF'}</button>
        </div>
        {saveError && <p className="qp-error" role="alert">{saveError}</p>}
      </div>

      <section className="qp-page">
        {!ready && <div className="qp-stamp" aria-hidden="true">{stamp}</div>}
        <div className="qp-frame">
          <h1 className="qp-title">QUOTATION</h1>
          <header className="qp-head">
            <img src={brandLogo} alt="" />
            <div><strong>{h.company_name}</strong><p>{h.address}{h.phone && `, Tel: ${h.phone}`}</p>{h.gstin && <p>GSTIN: {h.gstin}</p>}</div>
          </header>
          <table className="qp-meta"><tbody>
            <tr><th>Quotation No:</th><td>{doc.quote_number}{doc.version > 1 && ` Rev ${doc.version}`}</td><th>Delivery Term</th><td>{doc.delivery_term || '-'}</td><th>Payment Mode:</th><td>{doc.payment_mode || '-'}</td></tr>
            <tr><th>Quotation Date:</th><td>{day(doc.date)}</td><th>Despatch Mode</th><td>{doc.despatch_mode || '-'}</td><th>Payment term:</th><td>{doc.payment_term || '-'}</td></tr>
            <tr><th>Enq Ref:</th><td>{doc.enquiry_ref || '-'}</td><th>Vendor Code</th><td>{doc.vendor_code || '-'}</td><th>Quote validity:</th><td>{doc.quote_validity || '-'}</td></tr>
            <tr><th>Enq Date:</th><td>{day(doc.enquiry_date)}</td><th>State Code</th><td>{doc.customer.state_code || '-'}</td><th>Destination:</th><td>{doc.destination || '-'}</td></tr>
          </tbody></table>
          <div className="qp-parties">
            <div><p>Quote To,</p><p>Name: {doc.customer.name}</p><p className="qp-pre">Address: {doc.customer.address || '-'}</p>
              <p className="qp-state"><span>State: {doc.customer.state || '-'}</span><span>Code: {doc.customer.state_code || '-'}</span></p></div>
            <div><p>Ship To,</p><p className="qp-pre">{doc.ship_to || 'Name: Same As Quote To'}</p>
              {!doc.ship_to && <p className="qp-state"><span>State: {doc.customer.state || '-'}</span></p>}</div>
          </div>
          <table className="qp-lines">
            <thead><tr><th>Sr. No.</th><th>Product Description/Services</th><th>Qty</th><th>Unit</th><th>Rate</th><th>Total</th></tr></thead>
            <tbody>{doc.lines.map((line, i) => (
              <tr key={i}><td>{i + 1}</td><td>{line.description}{line.detail && <><br />{line.detail}</>}</td><td>{line.quantity}</td><td>{line.unit}</td><td>{amount(line.rate)}</td><td>{amount(line.amount)}</td></tr>
            ))}</tbody>
          </table>
          <div className="qp-foot">
            <div className="qp-left">
              <p>Rupees: {amountInWords(doc.total)}</p>
              <div><p>Bank Details:</p>{h.bank_name && <p>Bank Name: {h.bank_name}</p>}{h.bank_account_no && <p>A/c No. {h.bank_account_no}</p>}{h.bank_branch_ifsc && <p>Branch &amp; IFS Code: {h.bank_branch_ifsc}</p>}</div>
            </div>
            <div className="qp-right">
              <table><tbody>
                <tr><th>SGST</th><td>{h.gst_text}</td></tr>
                <tr><th>CGST</th><td>{h.gst_text}</td></tr>
                <tr className="qp-total"><th>Total Amount after Tax:</th><td>{amount(doc.total)}</td></tr>
                <tr className="qp-left-label"><th>GST on Reverse Charge</th><td /></tr>
              </tbody></table>
              <p className="qp-sign">Authorised signatory</p>
            </div>
          </div>
        </div>
        <p className="qp-note">This is computer generated document hence no signature required.</p>
      </section>

      {clauses.length > 0 && (
        <section className="qp-page">
          {!ready && <div className="qp-stamp" aria-hidden="true">{stamp}</div>}
          <div className="qp-frame qp-terms">
            <h2>Standard Terms And Conditions:</h2>
            <ol>{clauses.map((c, i) => <li key={i}><h3>{c.title}</h3>{c.body && <p>{c.body}</p>}</li>)}</ol>
          </div>
          <p className="qp-note"><strong>!!Thank you for having business with us!!</strong></p>
        </section>
      )}
    </div>
  );
}
