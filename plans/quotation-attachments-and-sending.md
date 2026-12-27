# Quotation attachments and sending

Status: agreed in outline on 25 Dec 2026. Not built.

## Today

- The Owner approves a quotation, then **Print / PDF** opens the printed page (`frontend/src/modules/sales/QuotationPrintPage.tsx`). The salesperson saves it as a PDF from the browser and sends it from their own WhatsApp or email.
- A quotation cannot hold files. The only upload in Sales is the single `document` on the lead.
- No email account is set up (`backend/config/settings.py` has no `EMAIL_*` settings).
- The server cannot make a PDF. It has no PDF library, and only the browser makes the PDF.

## Part A: files on a quotation

- An "Attachments" section in the quotation form, with an **Add files** button. Each file shows its name and size, opens on click, and can be removed.
- Allowed: PDF, JPG, PNG, Word, Excel. Up to 10 MB each, the same limit as the lead document (`validate_lead_document_size`).
- The quotations list shows a paperclip with the count, e.g. 📎 2.
- A new version (`create_revision` in `backend/sales/views.py`) copies the files across.
- Who can see and change them: the salesperson who made the quotation, and the Owner. Other salespeople cannot, the same as quotations today.

Build notes:

- New model `QuotationAttachment`: quotation, file (`upload_to="quotation-files/%Y/%m/"`), original name, size, uploaded_by, uploaded_at.
- Endpoints: list, upload and delete under `/sales/quotations/{id}/attachments/`. Scope them with the same rules as the quotation itself, so other salespeople get 404.
- Serve files through an authenticated view, not as public `/media/` links. Customer drawings must not be readable by anyone who has the link.

## Part B: send to customer

A **Send to customer** button on Approved (and Accepted) quotations. It opens a Send window with two choices.

### Email

- To: filled from the lead's contact email, or else the company email. CC is optional.
- Subject: filled in, e.g. "Quotation CE/Q/0012 – Creative Enterprises". The message is filled in and can be edited.
- Attached: the quotation PDF always, plus a tick box for each attached file.
- Reply-To is the salesperson's own email, so the customer's reply reaches them.

### WhatsApp (before the Meta API is connected)

- On a phone: the phone's share menu (Web Share API, `navigator.share({ files })`) opens with the PDF attached. The salesperson picks WhatsApp, then the customer.
- On a computer: the PDF downloads and the customer's chat opens (`https://wa.me/<number>?text=…`) with the message typed in. The salesperson drops the PDF into the chat.
- When the Meta API is connected later, this choice becomes **Send on WhatsApp** and sends the PDF directly. See [whatsapp-staff-alerts.md](whatsapp-staff-alerts.md).

### After sending

- Record every send: who sent it, when, to whom, the channel (email or whatsapp), the method (manual or api), and a status. Later this can include Meta's delivered and read ticks.
- Show the sends on the quotation and in the lead's timeline (`LeadTimeline.tsx`).
- Move the lead to **Proposal Sent** if it is still at an earlier stage (New, Contacted or Qualified).

### The PDF

- Keep a single design: make the PDF from the existing printed page in the browser (for example with html2pdf.js), then upload it to the server.
- The server stores that file as "the copy that was sent". It attaches it to the email, and later the WhatsApp API uses the same stored file.
- Do not build a second, server-side copy of the quotation design. Two designs would drift apart.

### Email account

- Until there is a real account, use Django's console email backend: emails appear in the server log and are not really sent.
- The real account's password goes in the server's `.env` file, never in the code (same rule as the bank account number).

## Open questions (ask Nikhil or the boss)

1. **Sending email address:** which address do quotations go out from, e.g. sales@… or the company Gmail? If it is Gmail, the boss must create an "app password" for it.
2. **Who can send:** the lead's salesperson plus the Owner? (Suggested: yes.)
3. **Files after approval:** suggested that files can still be added after the Owner approves (drawings often arrive late), but not removed once the quotation has been sent.
4. **Stage move:** move the lead to Proposal Sent on send? (Suggested: yes.)

## Testing

- Backend tests:
  - attachment upload rules (type, size, other salesperson gets 404, files copied to a revision);
  - send rules (only Approved or Accepted, only allowed users);
  - the email is built with the right attachments (Django's `mail.outbox`);
  - the stage move.
- Check by hand with the console email backend: send one quotation by email and one by WhatsApp from a computer.
