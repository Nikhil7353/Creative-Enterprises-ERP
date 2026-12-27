import {
  Activity,
  BadgeCheck,
  Building2,
  CalendarClock,
  ClipboardCheck,
  Contact,
  Factory,
  FileText,
  IndianRupee,
  Kanban,
  LayoutDashboard,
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
  badge?: 'approvals' | 'indiamart' | 'payments';
  /** Module whose screens aren't built yet. */
  soon?: boolean;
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

export function getDefaultRouteForUser(user: UserSummary | null): string {
  if (!user) return '/login';
  if (isOwner(user)) return '/admin/overview';
  if (isSalesUser(user)) return '/sales/dashboard';
  return '/workspace';
}

export function getNavItemsForUser(user: UserSummary | null): NavItem[] {
  if (!user) return [];
  if (isOwner(user)) {
    // The Owner sees the admin area, every built department, and the ones still to come.
    return [
      ...ADMIN_NAV_ITEMS,
      ...SALES_NAV_ITEMS,
      ...DEPARTMENT_MODULES.map((m) => ({
        to: `/modules/${m.slug}`,
        label: m.label,
        icon: m.icon,
        section: 'Departments',
        soon: true,
      })),
    ];
  }
  if (isSalesUser(user)) {
    return SALES_NAV_ITEMS;
  }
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

export const ROLE_DESCRIPTIONS: Record<RoleName | string, string> = {
  Owner: 'Executive Admin, Approvals & Operations Overview',
  Sales: 'Sales & Marketing CRM: Leads, Contacts, Domestic & Industrial Companies, Followups, Products, Activity Logs & Payments',
  Production: 'Shop-Floor Work Orders, Fabrication Operations & Material Consumption (Module scheduled next)',
  Stores: 'Raw Material Inventory, Issues, Reservations & Stock Adjustments (Module scheduled next)',
  Purchase: 'Material Shortages, Purchase Orders & Goods Receipts (Module scheduled next)',
  QC: 'Quality Inspections, Defect Logging & Rework Management (Module scheduled next)',
  Dispatch: 'Finished Goods Packing, Gate Passes & Shipments (Module scheduled next)',
  Finance: 'Tax Invoicing, Payment Reconciliation & Job Costing (Module scheduled next)',
};
