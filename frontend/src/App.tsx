import React from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider, useAuth } from './context/AuthContext';
import { ToastProvider } from './context/ToastContext';
import { Layout } from './components/Layout';
import { RequireRole } from './components/RequireRole';
import { LoadingState } from './components/ui';
import { getDefaultRouteForUser } from './config/rbac';
import { LoginPage } from './pages/LoginPage';
import { RoleComingSoonPage } from './pages/RoleComingSoonPage';
import { NotificationsPage } from './pages/NotificationsPage';
import { SalesDashboardPage } from './modules/sales/SalesDashboardPage';
import { SalesLeadsPage } from './modules/sales/SalesLeadsPage';
import { SalesContactsPage } from './modules/sales/SalesContactsPage';
import { SalesCompaniesPage } from './modules/sales/SalesCompaniesPage';
import { SalesFollowupsPage } from './modules/sales/SalesFollowupsPage';
import { SalesProductsPage } from './modules/sales/SalesProductsPage';
import { SalesLogsPage } from './modules/sales/SalesLogsPage';
import { SalesPaymentsPage } from './modules/sales/SalesPaymentsPage';
import { SalesTasksPage } from './modules/sales/SalesTasksPage';
import { SalesQuotationsPage } from './modules/sales/SalesQuotationsPage';
import { QuotationPrintPage } from './modules/sales/QuotationPrintPage';
import { AdminOverviewPage } from './modules/admin/AdminOverviewPage';
import { AdminApprovalsPage } from './modules/admin/AdminApprovalsPage';
import { AdminUsersPage } from './modules/admin/AdminUsersPage';
import { AdminIndiaMartPage } from './modules/admin/AdminIndiaMartPage';
import { AdminReceivablesPage } from './modules/admin/AdminReceivablesPage';
import { DesignTasksPage } from './modules/design/DesignTasksPage';
import { DesignJobPage } from './modules/design/DesignJobPage';
import { DesignApprovalsPage, DesignBomPage, DesignDashboardPage, DesignDrawingsPage, DesignJobsPage } from './modules/design/pages';
import { DepartmentComingSoonPage } from './modules/admin/DepartmentComingSoonPage';

function ProtectedRoute({ children }: { children: React.ReactNode }) {
  const { user, loading } = useAuth();
  if (loading) {
    return (
      <div style={{ padding: 40 }}>
        <LoadingState label="Checking session..." />
      </div>
    );
  }
  if (!user) {
    return <Navigate to="/login" replace />;
  }
  return <>{children}</>;
}

function RoleHomeRedirect() {
  const { user } = useAuth();
  return <Navigate to={getDefaultRouteForUser(user)} replace />;
}

export default function App() {
  return (
    <AuthProvider>
      <ToastProvider>
        <BrowserRouter>
          <Routes>
            <Route path="/login" element={<LoginPage />} />
            <Route
              path="/sales/quotations/:id/print"
              element={
                <ProtectedRoute>
                  <RequireRole roles={['Sales', 'Owner']}>
                    <QuotationPrintPage />
                  </RequireRole>
                </ProtectedRoute>
              }
            />
            <Route
              path="/"
              element={
                <ProtectedRoute>
                  <Layout />
                </ProtectedRoute>
              }
            >
              <Route index element={<RoleHomeRedirect />} />
              <Route path="workspace" element={<RoleComingSoonPage />} />
              <Route path="notifications" element={<NotificationsPage />} />

              {/* Admin (Owner only) */}
              <Route path="admin" element={<Navigate to="/admin/overview" replace />} />
              <Route
                path="admin/overview"
                element={
                  <RequireRole roles={['Owner']}>
                    <AdminOverviewPage />
                  </RequireRole>
                }
              />
              <Route
                path="admin/approvals"
                element={
                  <RequireRole roles={['Owner']}>
                    <AdminApprovalsPage />
                  </RequireRole>
                }
              />
              <Route
                path="admin/receivables"
                element={
                  <RequireRole roles={['Owner']}>
                    <AdminReceivablesPage />
                  </RequireRole>
                }
              />
              <Route
                path="admin/indiamart"
                element={
                  <RequireRole roles={['Owner']}>
                    <AdminIndiaMartPage />
                  </RequireRole>
                }
              />
              <Route
                path="admin/users"
                element={
                  <RequireRole roles={['Owner']}>
                    <AdminUsersPage />
                  </RequireRole>
                }
              />
              <Route
                path="modules/:dept"
                element={
                  <RequireRole roles={['Owner']}>
                    <DepartmentComingSoonPage />
                  </RequireRole>
                }
              />

              {/* Salesman CRM Module (RBAC: Sales + Owner) */}
              <Route
                path="sales/dashboard"
                element={
                  <RequireRole roles={['Sales', 'Owner']}>
                    <SalesDashboardPage />
                  </RequireRole>
                }
              />
              <Route
                path="sales/leads"
                element={
                  <RequireRole roles={['Sales', 'Owner']}>
                    <SalesLeadsPage />
                  </RequireRole>
                }
              />
              <Route
                path="sales/contacts"
                element={
                  <RequireRole roles={['Sales', 'Owner']}>
                    <SalesContactsPage />
                  </RequireRole>
                }
              />
              <Route
                path="sales/companies"
                element={
                  <RequireRole roles={['Sales', 'Owner']}>
                    <SalesCompaniesPage />
                  </RequireRole>
                }
              />
              <Route
                path="sales/followups"
                element={
                  <RequireRole roles={['Sales', 'Owner']}>
                    <SalesFollowupsPage />
                  </RequireRole>
                }
              />
              <Route
                path="sales/tasks"
                element={
                  <RequireRole roles={['Sales', 'Owner']}>
                    <SalesTasksPage />
                  </RequireRole>
                }
              />
              <Route
                path="sales/products"
                element={
                  <RequireRole roles={['Sales', 'Owner']}>
                    <SalesProductsPage />
                  </RequireRole>
                }
              />
              <Route
                path="sales/logs"
                element={
                  <RequireRole roles={['Sales', 'Owner']}>
                    <SalesLogsPage />
                  </RequireRole>
                }
              />
              <Route
                path="sales/payments"
                element={
                  <RequireRole roles={['Sales', 'Owner']}>
                    <SalesPaymentsPage />
                  </RequireRole>
                }
              />
              <Route
                path="sales/quotations"
                element={
                  <RequireRole roles={['Sales', 'Owner']}>
                    <SalesQuotationsPage />
                  </RequireRole>
                }
              />

              {/* Design department. Sales opens a job from its lead, so the job page is open to Sales too. */}
              <Route
                path="design/dashboard"
                element={
                  <RequireRole roles={['Design']}>
                    <DesignDashboardPage />
                  </RequireRole>
                }
              />
              <Route
                path="design/jobs"
                element={
                  <RequireRole roles={['Design', 'Sales']}>
                    <DesignJobsPage />
                  </RequireRole>
                }
              />
              <Route
                path="design/jobs/:id"
                element={
                  <RequireRole roles={['Design', 'Sales']}>
                    <DesignJobPage />
                  </RequireRole>
                }
              />
              <Route
                path="design/tasks"
                element={
                  <RequireRole roles={['Design']}>
                    <DesignTasksPage />
                  </RequireRole>
                }
              />
              <Route
                path="design/drawings"
                element={
                  <RequireRole roles={['Design', 'Sales']}>
                    <DesignDrawingsPage />
                  </RequireRole>
                }
              />
              <Route
                path="design/approvals"
                element={
                  <RequireRole roles={['Design', 'Sales']}>
                    <DesignApprovalsPage />
                  </RequireRole>
                }
              />
              <Route
                path="design/bom"
                element={
                  <RequireRole roles={['Design']}>
                    <DesignBomPage />
                  </RequireRole>
                }
              />
            </Route>
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </BrowserRouter>
      </ToastProvider>
    </AuthProvider>
  );
}
