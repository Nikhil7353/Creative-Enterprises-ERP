# Creative Enterprises ERP — Manufacturing & Project Operations Demo

Working manufacturing ERP demo built for **Creative Enterprises** (Pune manufacturer of industrial trolleys, metal racks, and custom fabricated products). Connects project enquiries, agreed requirements, quotations, sales orders, versioned BOMs, stores & purchasing shortage alerts, production & tablet work-order tracking, quality control & rework, partial/full dispatch, demo invoicing, and owner exception monitoring on **Django + Django REST Framework + PostgreSQL + React (Vite)**.

> **Demo Scope Notice**: All operating rules, fabrication operations, stock thresholds, and seeded Pune data are proposed examples to validate with Creative Enterprises before production rollout. Invoicing is explicitly marked as **Demo Invoice / Simulated External Accounting** (no live Tally or GST E-Invoice integration).

---

## Tech Stack & Workspace Layout

- **Backend (`backend/`)**: Python 3.13, Django 5.1.6, Django REST Framework 3.15.2, SimpleJWT, `psycopg[binary]` 3.2.4, PostgreSQL 17, timezone `Asia/Kolkata` (`USE_TZ = True`).
  - `core`: Role groups, JWT auth, `AuditLog`, `Notification`, `DemoConfig` (controlled demo date), `ReminderDispatch` (deduplication), `IdempotencyKey`, Owner Dashboard, global search, and management commands (`seed_demo`, `run_deadline_reminders`).
  - `masters`: `Unit`, `StoreLocation`, `Customer`, `Vendor`, `Product`, `Item` (registered in Django Admin and Master Data view).
  - `projects`: `Project`, `Requirement` (with `signed_off_baseline` & `RequirementRevision`), `Milestone` (weighted progress, `is_blocked`, transitive `at_risk`), `Task`, `ProjectNote`, `DeadlineRescheduleLog`, `DeliveryDateChangeRequest`.
  - `sales`: `Quotation` (revisions, single conversion enforcement), `SalesOrder` (spec & cost-estimate snapshots), `BOM`, `BOMLine`, `BOMOperation`.
  - `production`: `WorkOrder`, `WorkOrderOperation` (`Cutting`, `Bending`, `Assembly`, `Coating`).
  - `inventory`: `StockBalance`, `StockReservation`, `StockMovement` (immutable ledger), `StockAdjustmentRequest` (reason + Owner authorization), `MaterialAlert` (`STORES_ISSUE`, `PURCHASE_SHORTAGE`, `MIN_STOCK`).
  - `purchasing`: `PurchaseRequest`, `PurchaseOrder`, `PurchaseOrderLine`, `GoodsReceipt`, `GoodsReceiptLine`.
  - `quality`: `QCInspection`, `ReworkItem` (reinspection without double-counting accepted units).
  - `logistics`: `Shipment` (partial/full dispatch bounded by QC-cleared unshipped qty).
  - `finance`: `Invoice` (demo billing bounded by shipped unbilled qty), `Payment`, cost variance & gated margin calculation.
- **Frontend (`frontend/`)**: React 18, TypeScript, Vite 6, React Router 7, Lucide icons.
- **Scripts (`scripts/`)**: `setup_postgres.ps1` (reproducible local PostgreSQL cluster on `127.0.0.1:5435`), `start_dev.ps1`.

---

## Setup & Startup Commands

### Run both servers

After completing the setup steps below, run this command from the repository root. It starts local PostgreSQL and launches the Django backend and Vite frontend in separate PowerShell windows.

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\start_dev.ps1
```

Open the [frontend](http://127.0.0.1:5173) or [Django Admin](http://127.0.0.1:8000/admin/). To start each service manually, use the backend command in step 3 and the frontend command in step 4 in separate terminals.

### 1. Environment Configuration
Copy `.env.example` to `backend/.env` (already pre-populated for local demo setup):
```powershell
Copy-Item .env.example backend\.env
```

### 2. Reproducible Local PostgreSQL Setup
Initialize and start the project-local PostgreSQL 17 cluster in `.pgdata` on port `5435` with database `creative_erp` and user `creative_erp`:
```powershell
powershell -ExecutionPolicy Bypass -File scripts\setup_postgres.ps1
```
*(Or point `POSTGRES_*` in `backend/.env` to an existing PostgreSQL instance.)*

### 3. Backend Setup, Migrations & Demo Seed
```powershell
python -m venv backend\.venv
backend\.venv\Scripts\python.exe -m pip install -r backend\requirements.txt
backend\.venv\Scripts\python.exe backend\manage.py migrate
backend\.venv\Scripts\python.exe backend\manage.py seed_demo
```

To start Django backend (`http://127.0.0.1:8000`):
```powershell
backend\.venv\Scripts\python.exe backend\manage.py runserver 127.0.0.1:8000
```

### 4. Frontend Setup & Startup
```powershell
cd frontend
npm install
npm run dev -- --host 127.0.0.1 --port 5173
```
Open `http://127.0.0.1:5173` in your browser (Django Admin is at `http://127.0.0.1:8000/admin/`).

---

## Demo Users & Role Permissions

All demo accounts use password: **`creative123`**

| Username | Role | Name | Key Permissions |
| --- | --- | --- | --- |
| `owner` | **Owner** (Superuser) | Sandeep Phadatare | Full access, all approvals, delivery date changes, stock adjustments, demo date control, Django Admin |
| `sales` | **Sales** | Sneha Deshmukh | Create/edit project enquiries, requirements, quotations, convert accepted quotes to sales orders |
| `stores` | **Stores** | Vikram Joshi | Stock receipts, work-order issues, returns, stock reservations, submit physical count adjustments |
| `purchase` | **Purchase** | Anjali Patwardhan | Convert shortage alerts to Draft PRs, approve PRs, issue POs, receive goods (GRN) |
| `production` | **Production** | Mahesh Pawar | Approve BOMs, release/hold/complete work orders & operations, record floor usage/scrap, complete rework |
| `qc` | **QC** | Pooja Kale | Record initial QC inspections, log defect notes, reinspect reworked units |
| `dispatch` | **Dispatch** | Rohan Shinde | Dispatch partial/full shipments up to QC-cleared quantity |
| `finance` | **Finance** | Nitin Gokhale | Issue demo invoices against shipped quantity, record partial/full payments, inspect cost variance |

---

## Resetting & Replaying the Demo

- **Idempotent Seed** (safe to re-run without duplicating records):
  ```powershell
  backend\.venv\Scripts\python.exe backend\manage.py seed_demo
  ```
- **Reset Only Demo Data** (deletes records with `is_demo=True`, clears `DemoConfig.demo_date`, and re-seeds clean walkthrough data while preserving non-demo records):
  ```powershell
  backend\.venv\Scripts\python.exe backend\manage.py seed_demo --reset
  ```
- **Run Scheduled Deadline Reminder Job from CLI**:
  ```powershell
  backend\.venv\Scripts\python.exe backend\manage.py run_deadline_reminders
  ```
  *(Pass `--date YYYY-MM-DD` to test a specific date, or expand the **Demo Controls** section on the Owner Dashboard.)*

---

## Live Presenter Walkthrough (10–15 Minutes)

1. **Owner Dashboard & New Warehouse Enquiry**:
   - Sign in as `owner` (`creative123`). Review the **Priority Exception & Action Queue** (filter by category or search `Sahyadri`).
   - Go to **Projects & Enquiries** -> click **New Project Enquiry** -> create a project for **Sahyadri Logistics & Warehousing Pvt. Ltd.** for *20 Custom Wire-Mesh Warehouse Trolleys*.
   - In the **Requirements** tab, add the trolley specification (`20 nos`, dimensions `1200 x 800 x 1500 mm`, `500 kg`, RAL 5010, 150mm PU castors) -> **Submit for Review** -> **Approve Scope** (stores signed-off baseline).
   - Click **Create Quotation** -> open **Linked Orders & Quotes** -> **Submit** -> **Approve** -> **Mark Accepted** -> **Convert to Sales Order** (quotation converts once with locked specs & cost estimate snapshot).

2. **BOM Approval, 100 kg Issue / 70 kg Usage & Shortage Workflow**:
   - On the 20-trolley Sales Order, open **Materials** -> click **Approve BOM** (`BOM-WMT-01`) -> **Release Work Order**.
   - Note `STL-TUBE-25` shows `120 kg` required, `20 kg` committed to `SO-2026-002` (excluded), and `108 kg` available for this order.
   - Click **Issue** -> issue `100 kg`, then **Record Usage** -> consume `70 kg` (or open **Tablet Work Order** screen).
   - Verify **30 kg on Shop Floor**, **20 kg Material to Issue** (Stores), **8 kg Available in Stores**, and **12 kg Net Shortage** (Purchasing).
   - Issue `8 kg` (Stores alert updates in-place to `12 kg` with zero duplicates), then click **Draft PR** on the Purchasing shortage alert -> go to **Purchasing & GRN** -> **Approve PR** -> **Convert to PO** for `12 kg` (shortage remains open until supply arrives).

3. **Deadlines, Controlled Demo Date & Blocker Resolution**:
   - Open `PRJ-2026-001` -> **Milestones** tab: observe **Fabrication & Welding** due tomorrow and flagged **Blocked** on steel receipt, while **Coating & Final QC** and **Dispatch & Customer Delivery** automatically surface as **At Risk**.
   - On the **Owner Dashboard**, expand **Demo Controls** and click **Run Deadline Check Now** (fires 1-day due-soon reminder; repeating on the same date deduplicates cleanly). Then click **+2 Days (Overdue)** -> **Run Deadline Check Now** -> check the **Notifications** bell for overdue escalation to the project owner.
   - In **Purchasing & GRN**, click **Receive Goods** on the `12 kg` PO (with **Auto-reserve** checked) -> return to the order's **Materials** tab and issue `12 kg` -> confirm both shortage and issue alerts close cleanly.
   - Resolve the blocker on `PRJ-2026-001` **Fabrication & Welding** and click **Complete** -> confirm milestone weight progress updates and pending reminders stop.

4. **Production, QC Rework & Partial Dispatch**:
   - On the 20-trolley order **Production** tab (or **Tablet Work Order** screen), complete production (`20 nos`).
   - In **QC**, inspect `20`: `19` Accepted, `1` Rejected (with defect notes) -> verify 1 unit enters the **Rework Queue**.
   - In **Dispatch**, attempt to ship `20` (blocked by overshipment check), then dispatch `10` (partial shipment; `10` open, `9` ready to ship).
   - In **QC**, mark rework done -> **Reinspect & Accept (1)** -> confirm total QC accepted is `20` (no double-counting).
   - Ship the remaining `10 nos`.

5. **Demo Invoicing, Payment, Cost Variance & Audit**:
   - In **Finance**, confirm the **DEMO BILLING — Simulated External Accounting** banner -> generate Demo Invoice for `20 nos` -> post a payment -> review **Approved Estimate vs Actual Cost Variance** and **Gross Margin** (unlocked once full billing and material/labor costs are posted).
   - Refresh the browser (`F5`) to confirm persistence from PostgreSQL, and inspect **Activity** / **Audit & Activity** for full actor/transition history.

---

## Verification & Check Results

- **Frontend TypeScript & Vite Production Build (`cd frontend; npm run build`)**: Passed (`tsc -b && vite build`, 0 errors).
- **Backend Automated End-to-End Test Suite (`backend\.venv\Scripts\python.exe backend\manage.py test core --verbosity=2`)**: Ran against PostgreSQL 17 (`test_creative_erp`), **3 tests passed (`OK`, 56.115s)**:
  - `test_full_walkthrough_enquiry_to_payment_and_guardrails`: Verified Steps 1–6 end-to-end including quote single-conversion, BOM approval, `100 kg` issue / `70 kg` usage / `30 kg` floor / `20 kg` Stores alert / `8 kg` available / `12 kg` Purchasing shortage, idempotency retry protection, committed stock exclusion, alert deduplication & closure, PR/PO/GRN over-receipt block, milestone transitive `at_risk`, deadline reminder deduplication & overdue escalation, QC rework without double-counting, overshipment & duplicate invoice blocks, cost variance & margin gating, `403 Forbidden` role checks (`sales` blocked from invoice/QC), invalid negative quantity (`400`), and `seed_demo --reset` preserving non-demo records.
  - `test_adjustments_revisions_delivery_approval_margin_and_idempotency`: Verified `seed_demo` idempotency, physical count adjustment requiring reason + Owner authorization (`403` for `stores`), committed delivery date change requiring Owner approval, margin withholding on incomplete orders (`SO-2026-002`), dashboard category filters, and global search.
  - `test_owner_dashboard_polish_and_prj001_escalation_flow`: Verified urgency sorting on the Priority Exception & Action Queue, clean separated `status_labels` (`Blocked`, `At Risk`, `Overdue`) and `due_label` (`Due in 1 day`, `Due in 3 days`, `Due in 5 days`, `Overdue by 1 day`), `Material Alerts` vs `Purchase Shortages` KPI, `PRJ-2026-001` `8 kg` / `12 kg` material status, QC/Dispatch `At Risk` propagation, and overdue escalation notification.
- **Live HTTP Proxy Verification**: Verified Vite frontend (`http://127.0.0.1:5173/`), proxied `/api/auth/login/` and `/api/dashboard/`, and Django Admin (`http://127.0.0.1:8000/admin/login/`) returning `200 OK` against PostgreSQL on port `5435`.
- **Browser Subagent Check Note**: Automated headless Chrome DevTools (`list_pages`) timed out after 60s waiting for Chrome remote-debugging approval; interactive desktop browser operation was subsequently confirmed live against `http://127.0.0.1:5173` (verified by live `RECORD_PAYMENT` audit event on `INV-DEMO-2026-001` in PostgreSQL).

---

## Remaining Work & Simulated Items Before Production Rollout

1. **Accounting & GST Integration**: Currently simulated (`is_demo_invoice=True`, demo invoice numbering `INV-DEMO-YYYY-NNN`); integrate with Creative Enterprises' accounting platform (e.g., Tally Prime / Zoho Books) and GST E-Invoice APIs before go-live.
2. **Company Process Sign-off**: Confirm actual approval thresholds (PO amounts, delivery date changes, stock adjustments), fabrication work-center routing steps, scrap/return conventions, and HSN/GST tax slabs with the Creative Enterprises operations team.
3. **Production Deployment & Scheduling**: Configure production `DJANGO_SECRET_KEY`, `DJANGO_DEBUG=False`, HTTPS reverse proxy, automated PostgreSQL backups, and OS cron/Task Scheduler / Celery Beat to execute `manage.py run_deadline_reminders` daily in `Asia/Kolkata`.
4. **Media & Document Storage**: Drawing attachments currently store to local `backend/media/drawings/`; move to persistent object storage or backed-up network storage for production.


