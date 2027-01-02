import { fetchFile } from '../../api/client';

/** Shown in the browser tab, and used as the PDF's file name. */
export const quotationFileName = (number: string, version: number, customer: string) =>
  `Quotation ${number}${version > 1 ? ` Rev ${version}` : ''} ${customer}`;

/** Saves a PDF made by the server, without the print window. */
async function savePdf(path: string, fileName: string) {
  const url = URL.createObjectURL(await fetchFile(path));
  const a = document.createElement('a');
  a.href = url;
  a.download = `${fileName.replace(/[\\/:*?"<>|]+/g, '-').trim()}.pdf`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export const downloadQuotationPdf = (id: number | string, fileName: string) => savePdf(`/sales/quotations/${id}/document/pdf/`, fileName);

export const downloadReceipt = (payment: { id: number; collection_number: string; customer_name: string }) =>
  savePdf(`/sales/crm/payments/${payment.id}/receipt/`, `Receipt ${payment.collection_number} ${payment.customer_name}`);
