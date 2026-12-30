import {
  Activity,
  BadgeCheck,
  Building2,
  CalendarClock,
  ClipboardCheck,
  ClipboardList,
  Contact,
  DraftingCompass,
  Factory,
  FileImage,
  FileText,
  IndianRupee,
  Kanban,
  Layers,
  LayoutDashboard,
  Megaphone,
  Package,
  PlugZap,
  ShoppingCart,
  Target,
  Truck,
  Users,
  Warehouse,
  Wallet,
  type LucideIcon,
} from 'lucide-react';
import type { RoleName, UserSummary } from '../types/erp';

export interface NavItem {
  to: string;
  label: string;
  icon: LucideIcon;
  end?: boolean;
  section?: string;
  /** Shows a live count next to the item. */
  badge?: 'approvals' | 'indiamart' | 'payments' | 'design';
  /** Module whose screens aren't built yet. */
  soon?: boolean;
}

/** A department in the Owner's menu: one main tab that opens its own tabs. */
export interface NavGroup {
  key: string;
  label: string;
  icon: LucideIcon;
  /** Every address of this department starts with this. */
  prefix: string;
  /** Opened when the main tab is clicked. */
  home: string;
  items: NavItem[];
}

export const SALES_NAV_ITEMS: NavItem[] = [
  { to: '/sales/dashboard', label: 'Dashboard', icon: LayoutDashboard, end: true, section: 'Sales & Marketing' },
  { to: '/sales/leads', label: 'Leads', icon: Target, section: 'Sales & Marketing' },
  { to: '/sales/contacts', label: 'Contacts', icon: Contact, section: 'Sales & Marketing' },
  { to: '/sales/companies', label: 'Companies', icon: Building2, section: 'Sales & Marketing' },
  { to: '/sales/followups', label: 'Followups', icon: CalendarClock, section: 'Sales & Marketing' },
  { to: '/sales/tasks', label: 'Tasks', icon: Kanban, section: 'Sales & Marketing' },
  { to: '/sales/products', label: 'Products', icon: Package, section: 'Catalog & Ledger' },
  { to: '/sales/logs', label: 'Activity Logs', icon: Activity, section: 'Catalog & Ledger' },
  { to: '/sales/payments', label: 'Payments', icon: IndianRupee, section: 'Catalog & Ledger' },
  { to: '/sales/quotations', label: 'Quotations', icon: FileText, section: 'Catalog & Ledger' },
];

export const ADMIN_NAV_ITEMS: NavItem[] = [
  { to: '/admin/overview', label: 'Overview', icon: LayoutDashboard, end: true, section: 'Admin' },
  { to: '/admin/approvals', label: 'Approvals', icon: ClipboardCheck, section: 'Admin', badge: 'approvals' },
  { to: '/admin/receivables', label: 'Receivables', icon: Wallet, section: 'Admin', badge: 'payments' },
  { to: '/admin/indiamart', label: 'IndiaMART', icon: PlugZap, section: 'Admin', badge: 'indiamart' },
  { to: '/admin/users', label: 'Users & Roles', icon: Users, section: 'Admin' },
];

export const DESIGN_NAV_ITEMS: NavItem[] = [
  { to: '/design/dashboard', label: 'Dashboard', icon: LayoutDashboard, end: true, section: 'Design' },
  { to: '/design/jobs', label: 'Design Jobs', icon: ClipboardList, section: 'Design' },
  { to: '/design/tasks', label: 'Tasks', icon: Kanban, section: 'Design' },
  { to: '/design/drawings', label: 'Drawings', icon: FileImage, section: 'Design' },
  { to: '/design/approvals', label: 'Approvals', icon: ClipboardCheck, section: 'Design', badge: 'design' },
  { to: '/design/bom', label: 'BOM & Materials', icon: Layers, section: 'Design' },
];

/** Departments with finished screens. A new department is added here. */
export const DEPARTMENT_GROUPS: NavGroup[] = [
  { key: 'sales', label: 'Sales & Marketing', icon: Megaphone, prefix: '/sales/', home: '/sales/dashboard', items: SALES_NAV_ITEMS },
  { key: 'design', label: 'Design', icon: DraftingCompass, prefix: '/design/', home: '/design/dashboard', items: DESIGN_NAV_ITEMS },
];

/** Departments whose backend exists but whose screens are still to be built. */
export const DEPARTMENT_MODULES: Array<{
  slug: string;
  label: string;
  role: RoleName;
  icon: LucideIcon;
  summary: string;
  features: string[];
}> = [
  {
    slug: 'production',
    label: 'Production',
    role: 'Production',
    icon: Factory,
    summary: 'Work orders, fabrication operations and material consumption',
    features: ['BOM approval and work-order release', 'Tablet work-order screen for the shop floor', 'Usage, scrap and rework tracking'],
  },
  {
    slug: 'stores',
    label: 'Stores',
    role: 'Stores',
    icon: Warehouse,
    summary: 'Raw material stock, issues, reservations and counts',
    features: ['Stock balances and movements', 'Issue to work orders and returns', 'Physical count adjustments (Owner-approved)'],
  },
  {
    slug: 'purchase',
    label: 'Purchase',
    role: 'Purchase',
    icon: ShoppingCart,
    summary: 'Shortages, purchase requests, orders and goods receipt',
    features: ['Shortage alerts to draft requests', 'Purchase orders to vendors', 'Goods receipt notes'],
  },
  {
    slug: 'quality',
    label: 'Quality',
    role: 'QC',
    icon: BadgeCheck,
    summary: 'Inspections, defects and rework',
    features: ['Inspect finished quantity', 'Log defects and send units to rework', 'Reinspect without double-counting'],
  },
  {
    slug: 'dispatch',
    label: 'Dispatch',
    role: 'Dispatch',
    icon: Truck,
    summary: 'Partial and full shipments of QC-cleared goods',
    features: ['Ship up to QC-cleared quantity', 'Partial dispatch tracking'],
  },
  {
    slug: 'finance',
    label: 'Finance',
    role: 'Finance',
    icon: Wallet,
    summary: 'Invoicing, payments and job costing',
    features: ['Invoices against shipped quantity', 'Payments and receivables', 'Estimate vs actual cost variance'],
  },
];

export function isOwner(user: UserSummary | null): boolean {
  return Boolean(user?.roles.includes('Owner'));
}

export function isSalesUser(user: UserSummary | null): boolean {
  if (!user) return false;
  return user.primary_role === 'Sales' || (user.roles.includes('Sales') && !user.roles.includes('Owner'));
}

export function isDesigner(user: UserSummary | null): boolean {
  return Boolean(user?.roles.includes('Design')) && !isOwner(user);
}

export function getDefaultRouteForUser(user: UserSummary | null): string {
  if (!user) return '/login';
  if (isOwner(user)) return '/admin/overview';
  if (isSalesUser(user)) return '/sales/dashboard';
  if (isDesigner(user)) return '/design/dashboard';
  return '/workspace';
}

/** Departments the user opens and closes in the menu. Only the Owner has several, so only the Owner gets this. */
export function getNavGroupsForUser(user: UserSummary | null): NavGroup[] {
  return isOwner(user) ? DEPARTMENT_GROUPS : [];
}

/** Menu links that are always visible, outside the departments above. */
export function getNavItemsForUser(user: UserSummary | null): NavItem[] {
  if (!user) return [];
  if (isOwner(user)) return ADMIN_NAV_ITEMS;
  const items = [...(isSalesUser(user) ? SALES_NAV_ITEMS : []), ...(isDesigner(user) ? DESIGN_NAV_ITEMS : [])];
  if (items.length) return items;
  return [
    {
      to: '/workspace',
      label: `${user.primary_role} Dashboard`,
      icon: LayoutDashboard,
      end: true,
      section: 'Workspace',
    },
  ];
}

/** Departments still to be built, listed for the Owner. */
export function getComingSoonItems(user: UserSummary | null): NavItem[] {
  if (!isOwner(user)) return [];
  return DEPARTMENT_MODULES.map((m) => ({ to: `/modules/${m.slug}`, label: m.label, icon: m.icon, soon: true }));
}

export const ROLE_DESCRIPTIONS: Record<RoleName | string, string> = {
  Owner: 'Executive Admin, Approvals & Operations Overview',
  Sales: 'Sales & Marketing CRM: Leads, Contacts, Domestic & Industrial Companies, Followups, Products, Activity Logs & Payments',
  Design: 'Design jobs, tasks, drawings and their versions, approvals and bills of material',
  Production: 'Shop-Floor Work Orders, Fabrication Operations & Material Consumption (Module scheduled next)',
  Stores: 'Raw Material Inventory, Issues, Reservations & Stock Adjustments (Module scheduled next)',
  Purchase: 'Material Shortages, Purchase Orders & Goods Receipts (Module scheduled next)',
  QC: 'Quality Inspections, Defect Logging & Rework Management (Module scheduled next)',
  Dispatch: 'Finished Goods Packing, Gate Passes & Shipments (Module scheduled next)',
  Finance: 'Tax Invoicing, Payment Reconciliation & Job Costing (Module scheduled next)',
};
