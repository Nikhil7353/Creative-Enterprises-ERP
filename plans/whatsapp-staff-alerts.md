# Staff alerts and WhatsApp (Meta API)

Status: agreed in outline on 25 Dec 2026. Not built.

Goal: the company's WhatsApp number sends alerts to **our own staff** on their own WhatsApp, for example "Follow-up due today: call Bharat Precision", "You were assigned a task", or "Quotation approved". The same number can later send quotations to customers (see [quotation-attachments-and-sending.md](quotation-attachments-and-sending.md)).

Decision: use **Meta's own WhatsApp Cloud API** directly, not a reseller.

## Today

Every bell-icon alert is created through `notify_user` / `notify_role` in `backend/core/services.py`. That function is the single place to add WhatsApp. These alerts already exist:

- Quotation submitted for approval, approved, or sent back (`backend/sales/views.py`).
- IndiaMART lead: new, not called, overdue, reassigned (`backend/sales/indiamart.py`).
- Payment verified (`backend/sales/receivables_api.py`).
- Project owner assigned, milestone overdue, requirement and scope approvals (`backend/projects/`).

Gaps:

1. **No phone number on user accounts.** Staff have nowhere to store a WhatsApp number.
2. **Follow-ups create no alert.** A follow-up that is due today or overdue does not reach the bell either. This is the alert salespeople need most.
3. **Tasks create no alert.** Assigning a sales task (`SalesTask.assignee`) does not alert that person.
4. **Reminders are not scheduled.** The `run_deadline_reminders` command exists, but nothing runs it automatically each morning.
5. **No per-person settings** for which alerts go to WhatsApp.

## Part 1: complete the bell (no WhatsApp yet)

Useful straight away, and it means WhatsApp needs no rework later.

- Add a WhatsApp number to each user (a profile model linked to the user). Admin → Users gets a field for it, checked with `backend/sales/phone.py`.
- Follow-up alerts:
  - in the morning, "N follow-ups due today";
  - "Overdue: call {customer}" for ones that were missed.
  - Prevent repeats with the existing `ReminderDispatch` record.
- Task alerts:
  - "{name} assigned you a task: {title}";
  - "Task due today" and "Task overdue".
- Run the reminder jobs every morning (Windows Task Scheduler on the server, or a small scheduler process like the IndiaMART worker).

## Part 2: WhatsApp through Meta

### What the boss sets up with Meta (no code)

1. A Meta Business account, with **business verification** (GST certificate or Udyam). This takes the longest, so start it early.
2. A company phone number that is not used in the normal WhatsApp or WhatsApp Business app (or one moved off the app).
3. A display name, e.g. "Creative Enterprises". Meta approves it.
4. A **message template** for each alert type, approved by Meta in advance. Category: "utility". Example: `Follow-up due today: {{1}} ({{2}}). Open the ERP to see details.`
5. A permanent access key (a System User token), plus the phone number ID and the WhatsApp Business account ID.

### Build notes

- The Owner enters the access key and the IDs in the app, the same way as the IndiaMART key. Never put them in the code.
- `notify_user` keeps creating the bell alert, then queues a WhatsApp message if all of these are true:
  - the person has a number;
  - the person has this alert type switched on;
  - the Meta key is set.
- Send from a background worker, not inside the web request, so a slow or failing Meta call never blocks the user. Retry failures, and log every message with its status.
- Each person can pick which alerts come on WhatsApp and which stay in the app only. Too many messages make people ignore them.
- Webhook for the delivered, read and failed status:
  - Meta must be able to reach the app over HTTPS on the internet.
  - Sending works without the webhook; only the ticks need it.
- Staff must agree to receive the messages (opt-in). Record when each person agreed.

### Cost

Meta charges per template message. Utility messages (alerts) cost less than marketing messages. Check Meta's current price list for India before going live.

## Open questions

1. Which company number is used for WhatsApp?
2. Which alerts go on WhatsApp by default, and which stay in the app only?
3. Morning reminder time (e.g. 9:00 AM)?
4. Where will the app be hosted on the internet? The webhook needs that.

## Avoid

Do not use tools that automate WhatsApp Web (unofficial). They break WhatsApp's rules and can get the number banned.
