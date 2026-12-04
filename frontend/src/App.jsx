import { lazy, Suspense } from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { Toaster } from './components/ui/toaster';
import useAuthStore from './store/authStore';
import ErrorBoundary from './components/shared/ErrorBoundary';
import DashboardLayout from './components/layout/DashboardLayout';
import PublicLayout from './components/layout/PublicLayout';

// Auth pages
import Login from './pages/auth/Login';
import Register from './pages/auth/Register';
import ForgotPassword from './pages/auth/ForgotPassword';
import ResetPassword from './pages/auth/ResetPassword';
import VerifyEmail from './pages/auth/VerifyEmail';

// Dashboard
import Dashboard from './pages/dashboard/Dashboard';

// Programs
import Programs from './pages/programs/Programs';
import ProgramCreate from './pages/programs/ProgramCreate';
import ProgramDetail from './pages/programs/ProgramDetail';
import ProgramEdit from './pages/programs/ProgramEdit';

// Funds
import Budgets from './pages/funds/Budgets';
import Expenses from './pages/funds/Expenses';
import Liquidations from './pages/funds/Liquidations';
import BarangayFinances from './pages/funds/BarangayFinances';

// Documents
import Documents from './pages/documents/Documents';

// Reports
import Reports from './pages/reports/Reports';

// Monitoring
import Monitoring from './pages/monitoring/Monitoring';

// Analytics
import Analytics from './pages/analytics/Analytics';

// Users
import Users from './pages/users/Users';
import UserProfile from './pages/users/UserProfile';

// Notifications
import Notifications from './pages/notifications/Notifications';

// Youth
import Youth from './pages/youth/Youth';

// Public
import PublicPortal from './pages/public/PublicPortal';

// Announcements
import Announcements from './pages/announcements/Announcements';

// Hidden developer/QA reference page. It exposes seeded test credentials, the full data model,
// every endpoint, and a "known gaps" list — so it must NOT ship in the public production build.
// Gated behind the same static build flag as the login QA panel; when off, the dynamic import
// is dead code and Rollup drops the chunk entirely (verified absent from dist).
const SHOW_DEV_REF = import.meta.env.DEV || import.meta.env.VITE_SHOW_QA_CREDS === 'true';
const SystemReference = SHOW_DEV_REF ? lazy(() => import('./pages/SystemReference')) : null;

// Audit Logs
import AuditLogs from './pages/admin/AuditLogs';

// Youth member surface
import YouthLayout from './components/layout/YouthLayout';
import MyPrograms from './pages/youth/MyPrograms';
import MyDetails from './pages/youth/MyDetails';

import { STAFF, PROGRAM_EDITORS, REPORT_VIEWERS, USER_ADMINS, FINANCE_MONITORS, homeFor } from './utils/constants';

// homeFor lives in utils/constants so PublicLayout resolves the same destination — see there.

const ProtectedRoute = ({ children, roles, fallback }) => {
  const { isAuthenticated, user } = useAuthStore();
  if (!isAuthenticated) return <Navigate to="/login" replace />;
  if (roles && !roles.includes(user?.role)) {
    return <Navigate to={fallback || homeFor(user?.role)} replace />;
  }
  return children;
};

const PublicRoute = ({ children }) => {
  const { isAuthenticated, user } = useAuthStore();
  if (isAuthenticated) return <Navigate to={homeFor(user?.role)} replace />;
  return children;
};

export default function App() {
  return (
    <ErrorBoundary>
    <BrowserRouter>
      <Toaster />
      <Routes>
        {/* Auth routes */}
        <Route path="/login" element={<PublicRoute><Login /></PublicRoute>} />
        <Route path="/register" element={<PublicRoute><Register /></PublicRoute>} />
        <Route path="/forgot-password" element={<PublicRoute><ForgotPassword /></PublicRoute>} />
        <Route path="/reset-password/:token" element={<PublicRoute><ResetPassword /></PublicRoute>} />
        <Route path="/verify-email/:token" element={<VerifyEmail />} />

        {/*
          * The Public Portal is the landing page.
          *
          * `/` used to be the authenticated shell, so opening the system sent an anonymous visitor
          * straight to a login form — the transparency portal, which needs no account at all, was
          * reachable only by knowing the `/portal` URL. Now `/` IS the portal, for signed-in and
          * anonymous visitors alike; the header offers "Dashboard" (or "My pages") to whoever is
          * signed in, so nobody loses a route into the application.
          *
          * `/portal` is kept as an alias because the youth nav, emails and existing links point at
          * it. Both render the same component rather than one redirecting, so neither is a second
          * implementation that can drift.
          */}
        <Route path="/" element={<PublicLayout><PublicPortal /></PublicLayout>} />
        <Route path="/portal" element={<PublicLayout><PublicPortal /></PublicLayout>} />

        {/* Youth members. Their own small surface — the staff sidebar carries budgets, expenses
            and documents, none of which this role may open. */}
        <Route path="/my/programs" element={
          <ProtectedRoute roles={['youth']}><YouthLayout><MyPrograms /></YouthLayout></ProtectedRoute>
        } />
        <Route path="/my/profile" element={
          <ProtectedRoute roles={['youth']}><YouthLayout><MyDetails /></YouthLayout></ProtectedRoute>
        } />

        {/*
          * Protected dashboard routes — anyone outside STAFF goes to their own home.
          *
          * A PATHLESS layout route with absolute child paths, because `/` now belongs to the portal.
          * Every URL below is unchanged (`/dashboard`, `/programs`, `/budgets`, …) — the layout is
          * still applied to all of them, it simply no longer claims `/` for itself.
          */}
        <Route element={<ProtectedRoute roles={STAFF}><DashboardLayout /></ProtectedRoute>}>
          <Route path="/dashboard" element={<Dashboard />} />
          <Route path="/programs" element={<Programs />} />
          <Route path="/programs/new" element={<ProtectedRoute roles={PROGRAM_EDITORS}><ProgramCreate /></ProtectedRoute>} />
          <Route path="/programs/:id" element={<ProgramDetail />} />
          <Route path="/programs/:id/edit" element={<ProtectedRoute roles={PROGRAM_EDITORS}><ProgramEdit /></ProtectedRoute>} />
          <Route path="/budgets" element={<Budgets />} />
          {/* One budget's own page over the list — what a programme's "Linked Budget" links to. */}
          <Route path="/budgets/:id" element={<Budgets />} />
          <Route path="/expenses" element={<Expenses />} />
          <Route path="/liquidations" element={<Liquidations />} />
          <Route path="/finance/barangays" element={<ProtectedRoute roles={FINANCE_MONITORS}><BarangayFinances /></ProtectedRoute>} />
          <Route path="/documents" element={<Documents />} />
          <Route path="/reports" element={<ProtectedRoute roles={REPORT_VIEWERS}><Reports /></ProtectedRoute>} />
          <Route path="/monitoring" element={<Monitoring />} />
          <Route path="/analytics" element={<ProtectedRoute roles={REPORT_VIEWERS}><Analytics /></ProtectedRoute>} />
          <Route path="/users" element={<ProtectedRoute roles={USER_ADMINS}><Users /></ProtectedRoute>} />
          <Route path="/profile" element={<UserProfile />} />
          <Route path="/notifications" element={<Notifications />} />
          <Route path="/youth" element={<Youth />} />
          {/* Every staff role reads announcements; who may write or change one is decided per
              announcement by the server. */}
          <Route path="/announcements" element={<Announcements />} />
          <Route path="/audit-logs" element={<ProtectedRoute roles={USER_ADMINS}><AuditLogs /></ProtectedRoute>} />
        </Route>

        {/* Hidden system reference — dev/QA builds only; excluded from public production bundle */}
        {SHOW_DEV_REF && (
          <Route path="/ref" element={
            <ProtectedRoute>
              <Suspense fallback={null}>
                <SystemReference />
              </Suspense>
            </ProtectedRoute>
          } />
        )}

        <Route path="*" element={
          <div className="min-h-screen flex items-center justify-center bg-gray-50">
            <div className="text-center">
              <p className="text-6xl font-black text-navy-900">404</p>
              <p className="text-xl font-semibold text-gray-700 mt-2">Page not found</p>
              <p className="text-sm text-gray-400 mt-1">The page you&rsquo;re looking for doesn&rsquo;t exist.</p>
              {/* The portal, not the dashboard: an anonymous visitor sent to /dashboard is bounced
                  to a login form, which is not an answer to "this page does not exist". */}
              <a href="/" className="mt-6 inline-block px-5 py-2.5 bg-navy-900 text-white rounded-xl text-sm font-semibold hover:bg-navy-800 transition-colors">Go to the portal</a>
            </div>
          </div>
        } />
      </Routes>
    </BrowserRouter>
    </ErrorBoundary>
  );
}
