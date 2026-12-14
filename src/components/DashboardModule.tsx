import React from 'react';
import { ArrowRight, BookOpen, Calendar, CreditCard, Database, FileText, GraduationCap, UserPlus, Users } from 'lucide-react';
import { computeFeeLedgerBreakdown, formatRM } from '../lib/formatters';
import { canAccessSection, NavSectionKey, ROLE_LABELS } from '../lib/rbac';
import {
  AcademicCalendarConfig,
  DiplomaStudent,
  InstitutionalSettings,
  SkmTrainee,
  UserAccount,
  UserRole,
} from '../types/gis';

interface DashboardModuleProps {
  currentUser: UserAccount;
  effectiveRole: UserRole;
  settings: InstitutionalSettings;
  diplomaStudents: DiplomaStudent[];
  skmTrainees: SkmTrainee[];
  activeCalendar?: AcademicCalendarConfig;
  onNavigate: (section: NavSectionKey) => void;
  onSeedDemo?: () => Promise<void>;
  seeding?: boolean;
}

export const DashboardModule: React.FC<DashboardModuleProps> = ({
  currentUser,
  effectiveRole,
  settings,
  diplomaStudents,
  skmTrainees,
  activeCalendar,
  onNavigate,
  onSeedDemo,
  seeding,
}) => {
  const nonStagingDip = diplomaStudents.filter((s) => s.academicStatus !== 'MIGRATION_STAGING');
  const nonStagingSkm = skmTrainees.filter((t) => t.trainingStatus !== 'MIGRATION_STAGING');
  const dipStagingCount = diplomaStudents.length - nonStagingDip.length;
  const skmStagingCount = skmTrainees.length - nonStagingSkm.length;

  const activeDip = nonStagingDip.filter((s) => ['ACTIVE_GIS', 'ACTIVE_PRACTICAL'].includes(s.academicStatus)).length;
  const pendingEipts = nonStagingDip.filter((s) => s.eiptsSyncStatus === 'PENDING_QUARTERLY_UPDATE').length;
  const activeSkm = nonStagingSkm.filter((t) => ['ACTIVE_GIS', 'ACTIVE_LI'].includes(t.trainingStatus)).length;
  const unregMyspike = nonStagingSkm.filter((t) => t.myspikeStatus === 'UNREGISTERED').length;

  const totalCashDue = [
    ...nonStagingDip.map((s) => computeFeeLedgerBreakdown(s.balances, s.scholarshipAmount, s.approvedLoanAmount).netBalanceDue),
    ...nonStagingSkm.map((t) => computeFeeLedgerBreakdown(t.balances, 0, t.approvedPtpkAmount).netBalanceDue),
  ].reduce((a, b) => a + b, 0);

  const isEmpty = diplomaStudents.length === 0 && skmTrainees.length === 0;

  return (
    <div className="space-y-6">
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">
            {settings.institutionName} — Operations Overview
          </h1>
          <p className="text-sm text-slate-600 mt-0.5">
            Signed in as {currentUser.displayName} · Active Role: <span className="font-medium text-slate-900">{ROLE_LABELS[effectiveRole]}</span>
          </p>
        </div>

        {currentUser.role === 'MASTER_ADMIN' && onSeedDemo && (
          <button
            type="button"
            onClick={onSeedDemo}
            disabled={seeding}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-blue-700 rounded hover:bg-blue-800 disabled:opacity-60 cursor-pointer whitespace-nowrap self-start"
          >
            <Database className="w-4 h-4" />
            <span>{seeding ? 'Loading Demo GIS Data...' : 'Load Demo GIS Data'}</span>
          </button>
        )}
      </div>

      {isEmpty && (
        <div className="bg-white border border-blue-200 rounded-lg p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">Initialize GIS Registry Workspace</h2>
            <p className="text-xs text-slate-600 mt-1 max-w-2xl">
              Your Firestore workspace is ready. {currentUser.role === 'MASTER_ADMIN'
                ? 'Click "Load Demo GIS Data" to populate institutional defaults, the 2026/2027 academic calendar, Diploma & SKM fee schedules, and sample student cohorts.'
                : 'Contact Master Admin to load initial institutional schedules or begin enrolling applicants.'}
            </p>
          </div>
          {currentUser.role === 'MASTER_ADMIN' && onSeedDemo && (
            <button
              type="button"
              onClick={onSeedDemo}
              disabled={seeding}
              className="px-4 py-2 text-xs font-medium text-white bg-slate-900 rounded hover:bg-slate-800 cursor-pointer whitespace-nowrap shrink-0"
            >
              {seeding ? 'Seeding...' : 'Load Demo GIS Data'}
            </button>
          )}
        </div>
      )}

      {/* 4 KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs text-slate-500">Active Diploma Cohort</div>
          <div className="text-2xl font-semibold text-slate-900 font-mono tabular-nums mt-1">{activeDip}</div>
          <div className="text-xs text-slate-600 mt-1">
            Total {nonStagingDip.length} · Pending e-IPTS: <span className="font-mono font-medium">{pendingEipts}</span>
            {dipStagingCount > 0 ? <span className="text-slate-400"> · {dipStagingCount} Staging</span> : null}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs text-slate-500">Active SKM Trainees</div>
          <div className="text-2xl font-semibold text-slate-900 font-mono tabular-nums mt-1">{activeSkm}</div>
          <div className="text-xs text-slate-600 mt-1">
            Total {nonStagingSkm.length} · Unreg MySPIKE: <span className="font-mono font-medium">{unregMyspike}</span>
            {skmStagingCount > 0 ? <span className="text-slate-400"> · {skmStagingCount} Staging</span> : null}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs text-slate-500">Net Cash Receivable</div>
          <div className="text-2xl font-semibold text-slate-900 font-mono tabular-nums mt-1">{formatRM(totalCashDue)}</div>
          <div className="text-xs text-slate-600 mt-1">
            After PTPTN, PTPK &amp; Scholarships
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs text-slate-500">Active Academic Calendar</div>
          <div className="text-2xl font-semibold text-slate-900 font-mono tabular-nums mt-1">
            {activeCalendar?.academicYear || '2026/2027'}
          </div>
          <div className="text-xs text-slate-600 mt-1">
            {activeCalendar ? `Issued ${activeCalendar.issuedDate}` : '3 Semester Blocks Configured'}
          </div>
        </div>
      </div>

      {/* Quick Action Modules */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {canAccessSection(effectiveRole, 'REGISTRATION_HUB') && (
          <button
            type="button"
            onClick={() => onNavigate('REGISTRATION_HUB')}
            className="bg-white border border-slate-200 rounded-lg p-5 text-left hover:border-slate-400 transition-colors cursor-pointer group"
          >
            <div className="flex items-center justify-between">
              <UserPlus className="w-5 h-5 text-slate-800" />
              <ArrowRight className="w-4 h-4 text-slate-400 group-hover:text-slate-900" />
            </div>
            <h3 className="text-sm font-semibold text-slate-900 mt-3">Student Registration Hub</h3>
            <p className="text-xs text-slate-600 mt-1">
              Single intake counter (Diploma &amp; SKM) or download/upload the combined Excel template.
            </p>
          </button>
        )}

        {canAccessSection(effectiveRole, 'DIPLOMA_REGISTRY') && (
          <button
            type="button"
            onClick={() => onNavigate('DIPLOMA_REGISTRY')}
            className="bg-white border border-slate-200 rounded-lg p-5 text-left hover:border-slate-400 transition-colors cursor-pointer group"
          >
            <div className="flex items-center justify-between">
              <GraduationCap className="w-5 h-5 text-slate-800" />
              <ArrowRight className="w-4 h-4 text-slate-400 group-hover:text-slate-900" />
            </div>
            <h3 className="text-sm font-semibold text-slate-900 mt-3">Diploma Student Registry</h3>
            <p className="text-xs text-slate-600 mt-1">
              Manage MQA Diploma students, SPM checks, PTPTN status, and e-IPTS quarterly exports.
            </p>
          </button>
        )}

        {canAccessSection(effectiveRole, 'SKM_REGISTRY') && (
          <button
            type="button"
            onClick={() => onNavigate('SKM_REGISTRY')}
            className="bg-white border border-slate-200 rounded-lg p-5 text-left hover:border-slate-400 transition-colors cursor-pointer group"
          >
            <div className="flex items-center justify-between">
              <Users className="w-5 h-5 text-slate-800" />
              <ArrowRight className="w-4 h-4 text-slate-400 group-hover:text-slate-900" />
            </div>
            <h3 className="text-sm font-semibold text-slate-900 mt-3">SKM Trainee Registry</h3>
            <p className="text-xs text-slate-600 mt-1">
              Track NOSS programmes, X+Y LI placements, exam deferrals, and MySPIKE exports.
            </p>
          </button>
        )}

        {canAccessSection(effectiveRole, 'FEE_LEDGER') && (
          <button
            type="button"
            onClick={() => onNavigate('FEE_LEDGER')}
            className="bg-white border border-slate-200 rounded-lg p-5 text-left hover:border-slate-400 transition-colors cursor-pointer group"
          >
            <div className="flex items-center justify-between">
              <CreditCard className="w-5 h-5 text-slate-800" />
              <ArrowRight className="w-4 h-4 text-slate-400 group-hover:text-slate-900" />
            </div>
            <h3 className="text-sm font-semibold text-slate-900 mt-3">Fee Ledger &amp; Receipts</h3>
            <p className="text-xs text-slate-600 mt-1">
              Record payments, upload bank slip proofs, and issue CIMB {settings.bankAccountNo} fee notices.
            </p>
          </button>
        )}

        {canAccessSection(effectiveRole, 'DOCUMENT_SUITE') && (
          <button
            type="button"
            onClick={() => onNavigate('DOCUMENT_SUITE')}
            className="bg-white border border-slate-200 rounded-lg p-5 text-left hover:border-slate-400 transition-colors cursor-pointer group"
          >
            <div className="flex items-center justify-between">
              <FileText className="w-5 h-5 text-slate-800" />
              <ArrowRight className="w-4 h-4 text-slate-400 group-hover:text-slate-900" />
            </div>
            <h3 className="text-sm font-semibold text-slate-900 mt-3">Official A4 Document Suite</h3>
            <p className="text-xs text-slate-600 mt-1">
              Generate Offer Letters, Akuan Berkanun, NOTF, DIP001, Exam Slips, Marksheets, and Quit Forms.
            </p>
          </button>
        )}

        {canAccessSection(effectiveRole, 'ASSESSMENT_CONSOLE') && (
          <button
            type="button"
            onClick={() => onNavigate('ASSESSMENT_CONSOLE')}
            className="bg-white border border-slate-200 rounded-lg p-5 text-left hover:border-slate-400 transition-colors cursor-pointer group"
          >
            <div className="flex items-center justify-between">
              <BookOpen className="w-5 h-5 text-slate-800" />
              <ArrowRight className="w-4 h-4 text-slate-400 group-hover:text-slate-900" />
            </div>
            <h3 className="text-sm font-semibold text-slate-900 mt-3">Assessment &amp; Attendance</h3>
            <p className="text-xs text-slate-600 mt-1">
              Key in subject grades (Lecturer) or SKM competency marks &amp; &lt;80% attendance warnings (PP).
            </p>
          </button>
        )}

        {canAccessSection(effectiveRole, 'BOD_REPORT') && (
          <button
            type="button"
            onClick={() => onNavigate('BOD_REPORT')}
            className="bg-white border border-slate-200 rounded-lg p-5 text-left hover:border-slate-400 transition-colors cursor-pointer group"
          >
            <div className="flex items-center justify-between">
              <Calendar className="w-5 h-5 text-slate-800" />
              <ArrowRight className="w-4 h-4 text-slate-400 group-hover:text-slate-900" />
            </div>
            <h3 className="text-sm font-semibold text-slate-900 mt-3">Executive BOD Summary</h3>
            <p className="text-xs text-slate-600 mt-1">
              Review Part 1–11 GIS vs e-IPTS matrix, SKM intake breakdowns, and export A4 PDF / Excel.
            </p>
          </button>
        )}
      </div>
    </div>
  );
};
