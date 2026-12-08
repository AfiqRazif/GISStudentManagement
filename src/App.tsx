import React, { useCallback, useEffect, useState } from 'react';
import { onAuthStateChanged, signOut } from 'firebase/auth';
import {
  BarChart3,
  BookOpen,
  Building2,
  ClipboardCheck,
  CreditCard,
  FileText,
  GraduationCap,
  LayoutDashboard,
  LogOut,
  Menu,
  Scale,
  Settings,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { AdminRulesModule } from './components/AdminRulesModule';
import { AdminSettingsModule } from './components/AdminSettingsModule';
import { AssessmentConsoleModule } from './components/AssessmentConsoleModule';
import { AuthGate } from './components/AuthGate';
import { BodReportModule } from './components/BodReportModule';
import { DashboardModule } from './components/DashboardModule';
import { DiplomaRegistryModule } from './components/DiplomaRegistryModule';
import { DocumentSuiteModule } from './components/DocumentSuiteModule';
import { ErrorBoundary } from './components/ErrorBoundary';
import { FeeLedgerModule } from './components/FeeLedgerModule';
import { SkmRegistryModule } from './components/SkmRegistryModule';
import { StudentRegistrationModule } from './components/StudentRegistrationModule';
import {
  DEFAULT_INSTITUTIONAL_SETTINGS,
  DEFAULT_REF_COUNTERS,
} from './data/seedDefaults';
import { auth, testConnection } from './lib/firebase';
import { ALL_ROLES, canAccessSection, NavSectionKey, ROLE_LABELS } from './lib/rbac';
import {
  ensureUserProfile,
  fetchAcademicCalendars,
  fetchAllUsers,
  fetchDiplomaStudents,
  fetchFeeSchedules,
  fetchInstitutionalSettings,
  fetchRefCounters,
  fetchSkmBatches,
  fetchSkmTrainees,
  seedDemoGisData,
} from './services/firestoreService';
import {
  AcademicCalendarConfig,
  DiplomaStudent,
  DocumentTemplateKey,
  FeeScheduleConfig,
  InstitutionalSettings,
  RefCounters,
  SkmCohortBatch,
  SkmTrainee,
  UserAccount,
  UserRole,
} from './types/gis';

interface NavItem {
  key: NavSectionKey;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}

const NAV_ITEMS: NavItem[] = [
  { key: 'DASHBOARD', label: 'Overview', icon: LayoutDashboard },
  { key: 'REGISTRATION_HUB', label: 'Student Registration', icon: UserPlus },
  { key: 'DIPLOMA_REGISTRY', label: 'Diploma (e-IPTS)', icon: GraduationCap },
  { key: 'SKM_REGISTRY', label: 'SKM (MySPIKE)', icon: Users },
  { key: 'ASSESSMENT_CONSOLE', label: 'Marks & Attendance', icon: ClipboardCheck },
  { key: 'FEE_LEDGER', label: 'Fee Ledger', icon: CreditCard },
  { key: 'DOCUMENT_SUITE', label: 'Official Documents', icon: FileText },
  { key: 'BOD_REPORT', label: 'BOD Executive Report', icon: BarChart3 },
  { key: 'RULES_ENGINE', label: 'Rules & Calendars', icon: Scale },
  { key: 'ADMIN_SETTINGS', label: 'Admin Settings', icon: Settings },
];

export default function App() {
  const [authReady, setAuthReady] = useState(false);
  const [currentUser, setCurrentUser] = useState<UserAccount | null>(null);
  const [previewRole, setPreviewRole] = useState<UserRole | null>(null);
  const [activeSection, setActiveSection] = useState<NavSectionKey>('DASHBOARD');
  const [sidebarOpen, setSidebarOpen] = useState(false);

  const [settings, setSettings] = useState<InstitutionalSettings>(DEFAULT_INSTITUTIONAL_SETTINGS);
  const [refCounters, setRefCounters] = useState<RefCounters>(DEFAULT_REF_COUNTERS);
  const [calendars, setCalendars] = useState<AcademicCalendarConfig[]>([]);
  const [feeSchedules, setFeeSchedules] = useState<FeeScheduleConfig[]>([]);
  const [diplomaStudents, setDiplomaStudents] = useState<DiplomaStudent[]>([]);
  const [skmTrainees, setSkmTrainees] = useState<SkmTrainee[]>([]);
  const [skmBatches, setSkmBatches] = useState<SkmCohortBatch[]>([]);
  const [staffUsers, setStaffUsers] = useState<UserAccount[]>([]);
  const [loadingData, setLoadingData] = useState(false);
  const [seeding, setSeeding] = useState(false);

  const [docSelection, setDocSelection] = useState<{
    track: 'DIPLOMA' | 'SKM';
    studentDocId: string;
    template: DocumentTemplateKey;
  } | null>(null);
  const [focusStudent, setFocusStudent] = useState<{
    track: 'DIPLOMA' | 'SKM';
    studentDocId: string;
  } | null>(null);

  const loadWorkspaceData = useCallback(async (roleOverride?: UserRole) => {
    const role = roleOverride ?? currentUser?.role;
    const canReadDiploma = !role || ['MASTER_ADMIN', 'DIPLOMA_ADMIN', 'SKM_ADMIN', 'LECTURER', 'FRONT_OFFICE'].includes(role);
    const canReadSkm = !role || ['MASTER_ADMIN', 'DIPLOMA_ADMIN', 'SKM_ADMIN', 'SKM_COORDINATOR', 'PP', 'FRONT_OFFICE'].includes(role);

    setLoadingData(true);
    try {
      const [inst, counters, cals, fees, dip, skm, batches, users] = await Promise.all([
        fetchInstitutionalSettings(),
        fetchRefCounters(),
        fetchAcademicCalendars(),
        fetchFeeSchedules(),
        canReadDiploma ? fetchDiplomaStudents() : Promise.resolve([] as DiplomaStudent[]),
        canReadSkm ? fetchSkmTrainees() : Promise.resolve([] as SkmTrainee[]),
        fetchSkmBatches(),
        fetchAllUsers().catch(() => [] as UserAccount[]),
      ]);
      setSettings(inst);
      setRefCounters(counters);
      setCalendars(cals);
      setFeeSchedules(fees);
      setDiplomaStudents(dip);
      setSkmTrainees(skm);
      setSkmBatches(batches);
      setStaffUsers(users);
    } finally {
      setLoadingData(false);
    }
  }, [currentUser?.role]);

  useEffect(() => {
    testConnection();
    const unsub = onAuthStateChanged(auth, async (fbUser) => {
      if (!fbUser) {
        setCurrentUser(null);
        setAuthReady(true);
        return;
      }
      try {
        const profile = await ensureUserProfile(fbUser);
        setCurrentUser(profile);
        setAuthReady(true);
        if (profile.status === 'ACTIVE') {
          await loadWorkspaceData(profile.role);
        }
      } catch (err) {
        console.error('Failed to initialize GIS user session:', err);
        setAuthReady(true);
      }
    });
    return unsub;
  }, [loadWorkspaceData]);

  if (!authReady) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center text-sm text-slate-600">
        Initializing Global Institute of Studies Registry...
      </div>
    );
  }

  if (!currentUser) {
    return (
      <ErrorBoundary>
        <AuthGate />
      </ErrorBoundary>
    );
  }

  if (currentUser.status === 'DISABLED') {
    return (
      <div className="min-h-screen bg-slate-100 flex items-center justify-center p-6">
        <div className="max-w-md bg-white border border-slate-200 rounded-lg p-6 text-center space-y-3">
          <h2 className="text-base font-semibold text-slate-900">Account Disabled</h2>
          <p className="text-sm text-slate-600">
            Your staff account ({currentUser.email}) is currently disabled. Contact Master Admin for access restoration.
          </p>
          <button
            type="button"
            onClick={() => signOut(auth)}
            className="px-4 py-2 text-xs font-medium text-white bg-slate-900 rounded cursor-pointer"
          >
            Sign Out
          </button>
        </div>
      </div>
    );
  }

  const effectiveRole: UserRole =
    currentUser.role === 'MASTER_ADMIN' && previewRole ? previewRole : currentUser.role;

  const visibleNav = NAV_ITEMS.filter((item) => canAccessSection(effectiveRole, item.key));
  const safeSection = canAccessSection(effectiveRole, activeSection) ? activeSection : 'DASHBOARD';

  const activeCalendar = calendars.find((c) => c.isActive) || calendars[0];
  const activeDipFee = feeSchedules.find((f) => f.track === 'DIPLOMA' && f.isActive) || feeSchedules.find((f) => f.track === 'DIPLOMA');
  const activeSkmFee = feeSchedules.find((f) => f.track === 'SKM' && f.isActive) || feeSchedules.find((f) => f.track === 'SKM');

  const handleOpenDocument = (track: 'DIPLOMA' | 'SKM', studentDocId: string, template: DocumentTemplateKey) => {
    setDocSelection({ track, studentDocId, template });
    setActiveSection('DOCUMENT_SUITE');
  };

  const handleOpenStudentProfile = (track: 'DIPLOMA' | 'SKM', studentDocId: string) => {
    setFocusStudent({ track, studentDocId });
    setActiveSection(track === 'DIPLOMA' ? 'DIPLOMA_REGISTRY' : 'SKM_REGISTRY');
  };

  const handleSeedDemo = async () => {
    if (currentUser.role !== 'MASTER_ADMIN') return;
    setSeeding(true);
    try {
      await seedDemoGisData(currentUser.uid, currentUser.email);
      await loadWorkspaceData();
    } finally {
      setSeeding(false);
    }
  };

  return (
    <ErrorBoundary>
      <div className="min-h-screen bg-slate-50 flex">
        {/* Mobile Sidebar Backdrop */}
        {sidebarOpen && (
          <div
            onClick={() => setSidebarOpen(false)}
            className="no-print fixed inset-0 z-30 bg-slate-900/40 lg:hidden"
          />
        )}

        {/* Collapsible Sidebar */}
        <aside
          className={`no-print fixed lg:static inset-y-0 left-0 z-40 w-64 bg-slate-900 text-slate-100 flex flex-col shrink-0 transition-transform duration-200 ${
            sidebarOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'
          }`}
        >
          <div className="px-5 py-4 border-b border-slate-800 flex items-center justify-between">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-8 h-8 rounded bg-white text-slate-900 flex items-center justify-center shrink-0">
                <Building2 className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <div className="text-sm font-semibold text-white truncate">GIS Registry</div>
                <div className="text-[11px] text-slate-400 truncate font-mono">{settings.registrationNo}</div>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setSidebarOpen(false)}
              className="lg:hidden text-slate-400 hover:text-white p-1"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <nav className="flex-1 px-3 py-4 space-y-1 overflow-y-auto">
            {visibleNav.map((item) => {
              const Icon = item.icon;
              const active = safeSection === item.key;
              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => {
                    setActiveSection(item.key);
                    setSidebarOpen(false);
                  }}
                  className={`w-full flex items-center gap-3 px-3 py-2.5 rounded text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                    active
                      ? 'bg-slate-800 text-white'
                      : 'text-slate-300 hover:bg-slate-800/60 hover:text-white'
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  <span className="truncate">{item.label}</span>
                </button>
              );
            })}
          </nav>

          {/* Master Admin Role Perspective Switcher (for testing all 7 RBAC views) */}
          {currentUser.role === 'MASTER_ADMIN' && (
            <div className="px-4 py-3 border-t border-slate-800 bg-slate-950/40">
              <label className="block text-[11px] text-slate-400 mb-1">Role View Preview</label>
              <select
                value={effectiveRole}
                onChange={(e) => setPreviewRole(e.target.value as UserRole)}
                className="w-full px-2 py-1.5 text-xs bg-slate-800 border border-slate-700 text-slate-100 rounded"
              >
                {ALL_ROLES.map((r) => (
                  <option key={r} value={r}>{ROLE_LABELS[r]}</option>
                ))}
              </select>
            </div>
          )}

          <div className="px-4 py-3 border-t border-slate-800 flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="text-xs font-medium text-white truncate">{currentUser.displayName}</div>
              <div className="text-[11px] text-slate-400 truncate">{ROLE_LABELS[currentUser.role]}</div>
            </div>
            <button
              type="button"
              onClick={() => signOut(auth)}
              title="Sign Out"
              className="p-1.5 text-slate-400 hover:text-white rounded hover:bg-slate-800 cursor-pointer shrink-0"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </aside>

        {/* Main Viewport */}
        <div className="flex-1 flex flex-col min-w-0">
          <header className="no-print bg-white border-b border-slate-200 px-4 sm:px-6 h-14 flex items-center justify-between gap-4 shrink-0">
            <div className="flex items-center gap-3 min-w-0">
              <button
                type="button"
                onClick={() => setSidebarOpen(true)}
                className="lg:hidden p-2 text-slate-600 hover:text-slate-900 border border-slate-200 rounded"
                aria-label="Open Navigation"
              >
                <Menu className="w-4 h-4" />
              </button>
              <div className="text-sm font-semibold text-slate-900 truncate">
                {NAV_ITEMS.find((i) => i.key === safeSection)?.label || 'Overview'}
              </div>
              <span className="hidden sm:inline text-slate-300">/</span>
              <div className="hidden sm:block text-xs text-slate-500 truncate">
                {settings.institutionName}
              </div>
            </div>

            <div className="flex items-center gap-3 shrink-0">
              <span className="text-xs text-slate-600 hidden sm:inline">
                {ROLE_LABELS[effectiveRole]}
              </span>
              <button
                type="button"
                onClick={() => loadWorkspaceData()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded hover:bg-slate-50 cursor-pointer whitespace-nowrap"
              >
                <BookOpen className="w-3.5 h-3.5" />
                <span>{loadingData ? 'Syncing...' : 'Refresh Data'}</span>
              </button>
            </div>
          </header>

          <main className="flex-1 p-4 sm:p-6 max-w-[1440px] w-full mx-auto">
            {safeSection === 'DASHBOARD' && (
              <DashboardModule
                currentUser={currentUser}
                effectiveRole={effectiveRole}
                settings={settings}
                diplomaStudents={diplomaStudents}
                skmTrainees={skmTrainees}
                activeCalendar={activeCalendar}
                onNavigate={setActiveSection}
                onSeedDemo={currentUser.role === 'MASTER_ADMIN' ? handleSeedDemo : undefined}
                seeding={seeding}
              />
            )}

            {safeSection === 'REGISTRATION_HUB' && (
              <StudentRegistrationModule
                currentUser={{ ...currentUser, role: effectiveRole }}
                diplomaStudents={diplomaStudents}
                skmTrainees={skmTrainees}
                skmBatches={skmBatches}
                staffUsers={staffUsers}
                activeDipFee={activeDipFee}
                activeSkmFee={activeSkmFee}
                activeCalendar={activeCalendar}
                onRefresh={loadWorkspaceData}
                onOpenDocument={handleOpenDocument}
                onOpenStudentProfile={handleOpenStudentProfile}
              />
            )}

            {safeSection === 'DIPLOMA_REGISTRY' && (
              <DiplomaRegistryModule
                currentUser={{ ...currentUser, role: effectiveRole }}
                students={diplomaStudents}
                activeFeeSchedule={activeDipFee}
                onRefresh={loadWorkspaceData}
                onOpenDocument={handleOpenDocument}
                initialEditDocId={focusStudent?.track === 'DIPLOMA' ? focusStudent.studentDocId : undefined}
                onConsumeInitialEdit={() => setFocusStudent(null)}
              />
            )}

            {safeSection === 'SKM_REGISTRY' && (
              <SkmRegistryModule
                currentUser={{ ...currentUser, role: effectiveRole }}
                trainees={skmTrainees}
                skmBatches={skmBatches}
                staffUsers={staffUsers}
                activeFeeSchedule={activeSkmFee}
                onRefresh={loadWorkspaceData}
                onOpenDocument={handleOpenDocument}
                initialEditDocId={focusStudent?.track === 'SKM' ? focusStudent.studentDocId : undefined}
                onConsumeInitialEdit={() => setFocusStudent(null)}
              />
            )}

            {safeSection === 'ASSESSMENT_CONSOLE' && (
              <AssessmentConsoleModule
                currentUser={{ ...currentUser, role: effectiveRole }}
                diplomaStudents={diplomaStudents}
                skmTrainees={skmTrainees}
                onRefresh={loadWorkspaceData}
                onOpenDocument={handleOpenDocument}
              />
            )}

            {safeSection === 'FEE_LEDGER' && (
              <FeeLedgerModule
                currentUser={{ ...currentUser, role: effectiveRole }}
                diplomaStudents={diplomaStudents}
                skmTrainees={skmTrainees}
                onRefresh={loadWorkspaceData}
                onOpenPrintDoc={(trk, docId, tmpl) => handleOpenDocument(trk, docId, tmpl)}
              />
            )}

            {safeSection === 'DOCUMENT_SUITE' && (
              <DocumentSuiteModule
                currentUser={{ ...currentUser, role: effectiveRole }}
                settings={settings}
                diplomaStudents={diplomaStudents}
                skmTrainees={skmTrainees}
                initialSelection={docSelection}
                onRefresh={loadWorkspaceData}
              />
            )}

            {safeSection === 'BOD_REPORT' && (
              <BodReportModule
                settings={settings}
                diplomaStudents={diplomaStudents}
                skmTrainees={skmTrainees}
              />
            )}

            {safeSection === 'RULES_ENGINE' && (
              <AdminRulesModule
                currentUser={currentUser}
                calendars={calendars}
                feeSchedules={feeSchedules}
                onRefresh={loadWorkspaceData}
              />
            )}

            {safeSection === 'ADMIN_SETTINGS' && (
              <AdminSettingsModule
                currentUser={currentUser}
                settings={settings}
                refCounters={refCounters}
                onRefresh={loadWorkspaceData}
              />
            )}
          </main>
        </div>
      </div>
    </ErrorBoundary>
  );
}
