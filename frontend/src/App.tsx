import React from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider, useAuth } from './context/AuthContext';
import { ToastProvider } from './context/ToastContext';
import { Layout } from './components/Layout';
import { LoadingState } from './components/UI';
import { LoginPage } from './pages/LoginPage';
import { DashboardPage } from './pages/DashboardPage';
import { ProjectsPage } from './pages/ProjectsPage';
import { ProjectDetailPage } from './pages/ProjectDetailPage';
import { OrdersPage } from './pages/OrdersPage';
import { OrderDetailPage } from './pages/OrderDetailPage';
import { StoresPage } from './pages/StoresPage';
import { PurchasingPage } from './pages/PurchasingPage';
import { ProductionPage } from './pages/ProductionPage';
import { TabletWorkOrderPage } from './pages/TabletWorkOrderPage';
import { QualityPage } from './pages/QualityPage';
import { DispatchPage } from './pages/DispatchPage';
import { FinancePage } from './pages/FinancePage';
import { MastersPage } from './pages/MastersPage';
import { ActivityPage } from './pages/ActivityPage';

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

export default function App() {
  return (
    <AuthProvider>
      <ToastProvider>
        <BrowserRouter>
          <Routes>
            <Route path="/login" element={<LoginPage />} />
            <Route
              path="/"
              element={
                <ProtectedRoute>
                  <Layout />
                </ProtectedRoute>
              }
            >
              <Route index element={<DashboardPage />} />
              <Route path="projects" element={<ProjectsPage />} />
              <Route path="projects/:id" element={<ProjectDetailPage />} />
              <Route path="orders" element={<OrdersPage />} />
              <Route path="orders/:id" element={<OrderDetailPage />} />
              <Route path="stores" element={<StoresPage />} />
              <Route path="purchasing" element={<PurchasingPage />} />
              <Route path="production" element={<ProductionPage />} />
              <Route path="production/tablet" element={<TabletWorkOrderPage />} />
              <Route path="production/tablet/:woId" element={<TabletWorkOrderPage />} />
              <Route path="quality" element={<QualityPage />} />
              <Route path="dispatch" element={<DispatchPage />} />
              <Route path="finance" element={<FinancePage />} />
              <Route path="masters" element={<MastersPage />} />
              <Route path="activity" element={<ActivityPage />} />
            </Route>
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </BrowserRouter>
      </ToastProvider>
    </AuthProvider>
  );
}
