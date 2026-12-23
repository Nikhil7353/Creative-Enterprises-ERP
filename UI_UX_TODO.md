# Application UI/UX backlog

## Implementation progress

The shared sidebar, page headings, primary buttons, cards, tables, forms, drawers and dialogs now use the blue and white workspace styling. Login uses the same gradient palette. Dashboard grids adapt to the available width, and Products has responsive category buttons linked to its existing filter. The frontend production build passed. Route-by-route browser review at desktop, tablet and phone widths is pending.

## Design direction from the references

### Page implementation record

Checked items below the implementation record describe work present in the source. Live visual review remains open because the desktop connection and browser access host were unavailable.

| Page | Changes in the frontend |
| --- | --- |
| Login | Fluid form padding and username/password autofill hints. |
| Dashboard | Responsive chart tracks and white summary cards with status accents. |
| Leads | Product-line fields stack on phones. The stage board uses lighter columns. |
| Contacts | Long names and email addresses wrap on cards. Table rows with a detail action support Enter. |
| Companies | Summary cards use white surfaces. View, edit and delete share the Sales action icons. |
| Follow-ups | Drawer labels stack on phones. Action menu items have larger mobile targets. |
| Tasks | Board columns have clearer boundaries. Summary cards share the dashboard styling. |
| Products | Galleries size their columns to available space. A single image fills the card width. |
| Logs | Timeline details wrap long references. The table uses consistent numeric spacing. |
| Payments | Summary cards use white surfaces. Paid status uses an exact match. |
| Workspace | The role card uses responsive padding and wraps long account names. |

- Keep the current ERP content, routes, permissions, data, and interactions.
- Apply the reference's visual language: calm blue accents, white/light surfaces, clear grouping, consistent rounded cards, subtle borders/shadows, compact typography, and generous but efficient spacing.
- Make layouts responsive at desktop, tablet, and mobile widths. Prevent horizontal page overflow; tables may scroll within their own containers when necessary.
- Preserve accessible contrast, visible keyboard focus, descriptive labels, and comfortable touch targets.
- Treat each page as a visual refinement. Do not copy the reference's finance-specific content or rearrange workflows unless a later request explicitly asks for that.

## Shared application shell

- [x] Align sidebar, top bar, content background, and page gutters with the reference's restrained blue/white card system.
- [ ] Review logo/brand spacing, active navigation, section labels, hover/focus states, and icon alignment.
- [ ] Make the mobile menu, global search, notification panel, and profile menu fit narrow screens without clipping.
- [x] Standardize page title/subtitle/action alignment and responsive wrapping.
- [ ] Standardize card radius, border, shadow, heading sizes, and spacing tokens across pages.
- [ ] Ensure drawers and modals fit the viewport, scroll internally, and remain usable on mobile.
- [ ] Check loading, empty, error, and success states for consistent hierarchy and spacing.

## Login — `/login`

- [x] Apply the application's visual system while keeping the sign-in flow unchanged.
- [x] Refine form width, field spacing, labels, validation feedback, and primary action hierarchy.
- [ ] Check mobile sizing, keyboard focus, contrast, and error/loading states.

## Sales Dashboard — `/sales/dashboard`

- [x] Establish a clear overview hierarchy for page heading, filters, KPI cards, charts, and recent/priority records.
- [ ] Match KPI and chart surfaces to the reference's white cards, subtle borders, and blue emphasis.
- [ ] Ensure charts and analytics cards reflow without clipping across desktop, tablet, and mobile.
- [ ] Keep filters legible and usable when they wrap on narrow screens.
- [ ] Review dashboard table density and preserve useful detail at smaller sizes.

## Leads — `/sales/leads`

- [ ] Clarify the heading/action area and the relationship between search, filters, view controls, and lead results.
- [x] Give list, board, and other existing views consistent spacing, card styling, and active states.
- [ ] Improve lead row/card scanability for company, contact, stage, owner, value, and follow-up information.
- [ ] Make the lead detail drawer, tabs/sections, and action controls fit narrow screens.
- [ ] Refine create/edit and other existing dialogs for readable grouping and mobile scrolling.

## Contacts — `/sales/contacts`

- [x] Make search and filters compact, aligned, and responsive.
- [ ] Improve contact table hierarchy and action-column consistency with the existing icon language.
- [ ] Keep email, phone, company, and contact identity easy to scan at smaller widths.
- [ ] Refine contact detail drawer and create/edit/delete dialogs for mobile and keyboard use.

## Companies — `/sales/companies`

- [x] Present existing company summary cards/KPIs with consistent typography and spacing.
- [ ] Improve filter and table hierarchy; make company name and key information easy to scan.
- [x] Standardize details, edit, and delete actions visually with contact actions.
- [ ] Make company detail drawer and form responsive without changing fields or behavior.

## Follow-ups — `/sales/followups`

- [ ] Refine the date-range filter control and existing filter row so controls wrap cleanly.
- [ ] Make the status summary and follow-up list visually distinct, scannable, and consistent with reference cards.
- [ ] Align the three-dot action menu and its icons, spacing, focus, and placement.
- [ ] Improve the follow-up side drawer/log presentation and keep its actions accessible on mobile.
- [ ] Refine scheduling, completion, rescheduling, and remark dialogs without changing their flows.

## Tasks — `/sales/tasks`

- [x] Improve KPI card hierarchy and align task filters with the shared page toolbar.
- [ ] Refine existing board/list cards, status columns, and task metadata for fast scanning.
- [ ] Ensure board columns and task detail drawer remain usable on touch screens and narrow viewports.
- [ ] Improve task create/edit dialog grouping and responsive behavior.

## Products — `/sales/products`

- [x] Style category cards to match the reference's clean white, lightly bordered card treatment.
- [x] Keep category name, product count, selected state, and filter interaction clear.
- [ ] Make category cards reflow cleanly on desktop, tablet, and narrow mobile widths.
- [ ] Refine product gallery/card image proportions and technical-spec hierarchy.
- [ ] Keep catalog/table toggle, filters, product detail, and existing add/edit flows visually consistent.

## Logs — `/sales/logs`

- [ ] Improve filter/search hierarchy and align the activity table with the shared design system.
- [x] Make timestamps, actors, action summaries, and entity references easy to scan.
- [x] Keep long activity details readable on mobile, using local scrolling or wrapping as appropriate.
- [ ] Refine the activity logging dialog for clear grouping and narrow viewports.

## Payments — `/sales/payments`

- [ ] Organize payment KPIs, filters, collections, and invoices into clear visual sections.
- [x] Apply the reference's restrained finance-card treatment to summaries and data surfaces.
- [x] Distinguish payment/invoice statuses with consistent, accessible badges.
- [ ] Keep payment and invoice tables usable on mobile without shrinking text excessively.
- [ ] Refine payment detail drawer and recording dialog for responsive use.

## Workspace placeholder — `/workspace`

- [x] Make the coming-soon/placeholder screen feel intentional and consistent with the ERP shell.
- [ ] Ensure the message and any available navigation guidance fit small screens.

## Cross-page review checklist

- [ ] Verify shared spacing, typography, buttons, inputs, badges, tables, cards, drawers, and dialogs are consistent.
- [ ] Review desktop, tablet, and mobile layouts for every route above.
- [ ] Check focus visibility, keyboard operation, text contrast, touch target sizing, and overflow.
- [ ] Compare each page against the supplied references while preserving its current content and functionality.
- [ ] Capture before/after screenshots and address page-specific inconsistencies found during review.
