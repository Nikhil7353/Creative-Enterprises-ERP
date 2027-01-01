import { fetchFile } from '../../api/client';

/** Shown in the browser tab, and used as the PDF's file name. */
export const quotationFileName = (number: string, version: number, customer: string) =>
  `Quotation ${number}${version > 1 ? ` Rev ${version}` : ''} ${customer}`;

/** Saves the quotation as a PDF file, without the print window. */
export async function downloadQuotationPdf(id: number | string, fileName: string) {
  const url = URL.createObjectURL(await fetchFile(`/sales/quotations/${id}/document/pdf/`));
  const a = document.createElement('a');
  a.href = url;
  a.download = `${fileName.replace(/[\\/:*?"<>|]+/g, '-').trim()}.pdf`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
