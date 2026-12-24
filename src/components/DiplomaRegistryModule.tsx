import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Download, Printer, Search, Edit3, CheckCircle2, AlertCircle, Trash2, RefreshCw } from 'lucide-react';
import { createDefaultDocumentChecklist, DIPLOMA_PROGRAMMES_SEED } from '../data/seedDefaults';
import { addMonthsISO, formatRM, getMissingProfileFields, inferDobFromNric, inferGenderFromNric, isProfileActionNeeded } from '../lib/formatters';
import {
  canApproveAppealsOrQuit,
  canBulkDeleteStudents,
  canBulkManageMigration,
  canEditDiplomaCore,
  canEditDiplomaIntakeOrContact,
  canManageDiplomaAcademicProgression,
  canManageLoanDetails,
  canUploadSectionOneDocs,
} from '../lib/rbac';
import { ExtractedStudentDocData } from '../services/documentExtractService';
import { exportDiplomaEiptsExcel } from '../services/excelService';
import {
  bulkDeleteDiplomaStudents,
  bulkUpdateDiplomaStudents,
  deleteDiplomaStudent,
  fetchDiplomaStudentById,
  logAuditAction,
  updateDiplomaStudentPartial,
  upsertDiplomaStudent,
} from '../services/firestoreService';
import {
  DiplomaAcademicStatus,
  DiplomaProgrammeRule,
  DiplomaStudent,
  DocumentTemplateKey,
  FeeScheduleConfig,
  HostelInfo,
  UserAccount,
} from '../types/gis';
import { SectionOneVaultPanel } from './SectionOneVaultPanel';

interface DiplomaRegistryModuleProps {
  currentUser: UserAccount;
  students: DiplomaStudent[];
  activeFeeSchedule?: FeeScheduleConfig;
  onRefresh: () => Promise<void>;
  onOpenDocument: (track: 'DIPLOMA', studentDocId: string, template: DocumentTemplateKey) => void;
  initialEditDocId?: string;
  onConsumeInitialEdit?: () => void;
}

const STATUS_OPTIONS: DiplomaAcademicStatus[] = [
  'MIGRATION_STAGING',
  'ACTIVE_GIS',
  'ACTIVE_PRACTICAL',
  'COMPLETED_PRACTICAL',
  'DEFERRED',
  'ITQ',
  'QUIT',
  'MIA',
  'COMPLETED',
];

type DiplomaQuickTab = 'ALL' | 'ACTIVE' | 'STAGING' | 'COMPLETED' | 'QUIT_MIA';

export const DiplomaRegistryModule: React.FC<DiplomaRegistryModuleProps> = ({
  currentUser,
  students,
  activeFeeSchedule,
  onRefresh,
  onOpenDocument,
  initialEditDocId,
  onConsumeInitialEdit,
}) => {
  const [search, setSearch] = useState('');
  const [quickTab, setQuickTab] = useState<DiplomaQuickTab>('ALL');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [programmeFilter, setProgrammeFilter] = useState<string>('ALL');
  const [actionNeededOnly, setActionNeededOnly] = useState(false);

  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [bulkStatus, setBulkStatus] = useState<DiplomaAcademicStatus>('ACTIVE_GIS');
  const [bulkProgrammeCode, setBulkProgrammeCode] = useState<string>('');
  const [bulkIntakeSession, setBulkIntakeSession] = useState<string>('');
  const [confirmBulkDelete, setConfirmBulkDelete] = useState(false);
  const [applyingBulk, setApplyingBulk] = useState(false);

  const [editing, setEditing] = useState<Omit<DiplomaStudent, 'createdAt' | 'updatedAt'> | null>(null);
  const [isNewRecord, setIsNewRecord] = useState(false);
  const [saving, setSaving] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [syncingEditingRecord, setSyncingEditingRecord] = useState(false);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const activeEditDocIdRef = useRef<string | null>(null);
  const editingDirtyRef = useRef<boolean>(false);

  const closeEditModal = useCallback(() => {
    activeEditDocIdRef.current = null;
    editingDirtyRef.current = false;
    setSyncingEditingRecord(false);
    setEditing(null);
  }, []);

  const openEditStudent = useCallback(async (target: DiplomaStudent) => {
    activeEditDocIdRef.current = target.id;
    editingDirtyRef.current = false;
    setIsNewRecord(false);
    setErr('');
    setEditing({
      ...target,
      documentChecklist: createDefaultDocumentChecklist(target.documentChecklist),
    });
    setSyncingEditingRecord(true);
    try {
      const fresh = await fetchDiplomaStudentById(target.id);
      if (fresh && activeEditDocIdRef.current === target.id) {
        const freshChecklist = createDefaultDocumentChecklist(fresh.documentChecklist);
        setEditing((prev) => {
          if (!prev || prev.id !== target.id) return prev;
          if (editingDirtyRef.current) {
            return { ...prev, documentChecklist: freshChecklist };
          }
          return { ...fresh, documentChecklist: freshChecklist };
        });
      }
    } catch (refreshErr) {
      console.warn('Failed to refresh Diploma student record on modal open:', refreshErr);
    } finally {
      if (activeEditDocIdRef.current === target.id) {
        setSyncingEditingRecord(false);
      }
    }
  }, []);

  const handleManualRefresh = useCallback(async () => {
    setRefreshing(true);
    setErr('');
    try {
      await onRefresh();
    } catch (refreshErr) {
      setErr(refreshErr instanceof Error ? refreshErr.message : 'Failed to refresh Diploma records.');
    } finally {
      setRefreshing(false);
    }
  }, [onRefresh]);

  useEffect(() => {
    if (!initialEditDocId) return;
    const target = students.find((s) => s.id === initialEditDocId);
    if (target) {
      void openEditStudent(target);
      onConsumeInitialEdit?.();
    }
  }, [initialEditDocId, students, openEditStudent, onConsumeInitialEdit]);

  const programmes = (activeFeeSchedule?.programmes as DiplomaProgrammeRule[] | undefined) || DIPLOMA_PROGRAMMES_SEED;
  const activeProgrammes = programmes.filter((p) => !p.isLegacy);
  const regFeeDefault = activeFeeSchedule?.registrationFee ?? 2000;
  const incentiveNameDefault = activeFeeSchedule?.incentiveName || 'Biasiswa Sara Hidup';
  const incentiveAmountDefault = activeFeeSchedule?.incentiveAmount ?? 4000;
  const scheduleVer = activeFeeSchedule?.versionCode || 'GIS/SY/V-OCT25';
  const canBulkManage = canBulkManageMigration(currentUser.role);
  const canBulkDelete = canBulkDeleteStudents(currentUser.role) && canEditDiplomaCore(currentUser.role);

  const extraProgrammeCodes = Array.from(
    new Set(
      students
        .map((s) => s.programmeCode)
        .filter(
          (code) =>
            code &&
            code !== 'UNASSIGNED' &&
            !programmes.some((p) => p.shortCode === code)
        )
    )
  );

  const actionNeededCount = students.filter((s) => isProfileActionNeeded(s)).length;
  const hasUnassigned = students.some((s) => s.programmeCode === 'UNASSIGNED');

  const countActive = students.filter((s) =>
    ['ACTIVE_GIS', 'ACTIVE_PRACTICAL', 'COMPLETED_PRACTICAL', 'DEFERRED', 'ITQ'].includes(
      s.academicStatus
    )
  ).length;
  const countStaging = students.filter((s) => s.academicStatus === 'MIGRATION_STAGING').length;
  const countCompleted = students.filter((s) => s.academicStatus === 'COMPLETED').length;
  const countQuitMia = students.filter(
    (s) => s.academicStatus === 'QUIT' || s.academicStatus === 'MIA'
  ).length;

  const filtered = students.filter((s) => {
    if (quickTab === 'ACTIVE') {
      if (
        !['ACTIVE_GIS', 'ACTIVE_PRACTICAL', 'COMPLETED_PRACTICAL', 'DEFERRED', 'ITQ'].includes(
          s.academicStatus
        )
      ) {
        return false;
      }
    } else if (quickTab === 'STAGING') {
      if (s.academicStatus !== 'MIGRATION_STAGING') return false;
    } else if (quickTab === 'COMPLETED') {
      if (s.academicStatus !== 'COMPLETED') return false;
    } else if (quickTab === 'QUIT_MIA') {
      if (s.academicStatus !== 'QUIT' && s.academicStatus !== 'MIA') return false;
    }
    if (statusFilter !== 'ALL' && s.academicStatus !== statusFilter) return false;
    if (programmeFilter !== 'ALL' && s.programmeCode !== programmeFilter) return false;
    if (actionNeededOnly && !isProfileActionNeeded(s)) return false;
    if (!search.trim()) return true;
    const q = search.toLowerCase();
    return (
      s.fullName.toLowerCase().includes(q) ||
      s.studentId.toLowerCase().includes(q) ||
      s.nricOrPassport.toLowerCase().includes(q)
    );
  });

  const handleNricChange = (val: string) => {
    if (!editing) return;
    const inferredGender = inferGenderFromNric(val);
    const inferredDob = inferDobFromNric(val);
    setEditing({
      ...editing,
      nricOrPassport: val,
      gender: inferredGender || editing.gender,
      dob: inferredDob || editing.dob,
    });
  };

  const handleProgrammeChange = (shortCode: string) => {
    if (!editing) return;
    const prog = programmes.find((p) => p.shortCode === shortCode);
    if (!prog) return;
    setEditing({
      ...editing,
      programmeCode: prog.shortCode,
      programmeName: prog.name,
      mqaCode: prog.mqaCode,
      expectedEndDate: editing.dateStart ? addMonthsISO(editing.dateStart, (prog.semesters || 9) * 4) : editing.expectedEndDate,
      scholarshipAmount: editing.scholarshipAmount || incentiveAmountDefault,
      programmeNeedsReview: false,
      programmeReviewNote: '',
      balances: {
        ...editing.balances,
        registrationFee: editing.balances.registrationFee || regFeeDefault,
        uniformFee: prog.uniformFee,
        tuitionFee: prog.promoTuition,
      },
    });
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editing) return;
    const canManageAcademic = canManageDiplomaAcademicProgression(currentUser.role) || isNewRecord;
    const canCore = canEditDiplomaCore(currentUser.role) || isNewRecord;
    if (canManageAcademic && editing.spmCredits < 3) {
      setErr('Diploma entry requires minimum SPM pass with >= 3 credits.');
      return;
    }
    const shouldClearReview =
      canCore &&
      editing.programmeCode !== 'UNASSIGNED' &&
      (Boolean(editing.programmeNeedsReview) || Boolean(editing.programmeReviewNote));
    const payloadToSave: Omit<DiplomaStudent, 'createdAt' | 'updatedAt'> = shouldClearReview
      ? { ...editing, programmeNeedsReview: false, programmeReviewNote: '' }
      : editing;

    setSaving(true);
    setErr('');
    try {
      if (isNewRecord) {
        await upsertDiplomaStudent(payloadToSave, true);
      } else {
        const original = students.find((s) => s.id === payloadToSave.id);
        if (!original) {
          await upsertDiplomaStudent(payloadToSave, false);
        } else {
          const changedFields: Record<string, unknown> = {};
          for (const [key, val] of Object.entries(payloadToSave)) {
            if (key === 'id' || key === 'createdAt' || key === 'updatedAt' || val === undefined) {
              continue;
            }
            const prevVal = (original as unknown as Record<string, unknown>)[key];
            if (JSON.stringify(val) !== JSON.stringify(prevVal)) {
              changedFields[key] =
                key === 'subjects' && Array.isArray(val) ? val.slice(0, 40) : val;
            }
          }
          await updateDiplomaStudentPartial(payloadToSave.id, changedFields);
        }
      }
      await logAuditAction({
        actorUid: currentUser.uid,
        actorEmail: currentUser.email,
        actorRole: currentUser.role,
        action: isNewRecord ? 'CREATE_DIPLOMA_STUDENT' : 'UPDATE_DIPLOMA_STUDENT',
        targetCollection: 'students_diploma',
        targetId: payloadToSave.id,
        summary: `${isNewRecord ? 'Enrolled' : 'Updated'} ${payloadToSave.studentId} — ${payloadToSave.fullName} (${payloadToSave.programmeCode})`,
      });
      closeEditModal();
      setMsg(`Saved Diploma record for ${payloadToSave.fullName}.`);
      await onRefresh();
    } catch (error) {
      setErr(error instanceof Error ? error.message : 'Failed to save student.');
    } finally {
      setSaving(false);
    }
  };

  const applyExtractedToEditing = (data: ExtractedStudentDocData): string[] => {
    if (!editing) return [];
    const filled: string[] = [];
    const next = { ...editing, guardian: { ...editing.guardian } };

    if (!next.dob && data.dob) {
      next.dob = data.dob;
      filled.push('DOB');
    }
    if (!next.nationality && data.nationality) {
      next.nationality = data.nationality;
      filled.push('Nationality');
    }
    if (!next.race && data.race) {
      next.race = data.race;
      filled.push('Race');
    }
    if (!next.religion && data.religion) {
      next.religion = data.religion;
      filled.push('Religion');
    }
    if (!next.homeAddress && data.homeAddress) {
      next.homeAddress = data.homeAddress;
      filled.push('Home Address');
    }
    if (!next.guardian.nric && data.guardianNric) {
      next.guardian.nric = data.guardianNric;
      filled.push('Guardian NRIC');
    }
    if ((!next.guardian.name || next.guardian.name === 'PARENT / GUARDIAN') && data.guardianName) {
      next.guardian.name = data.guardianName;
      filled.push('Guardian Name');
    }
    if (!next.guardian.relationship && data.guardianRelationship) {
      next.guardian.relationship = data.guardianRelationship;
      filled.push('Guardian Relationship');
    }
    if (!next.guardian.address && (data.guardianAddress || data.homeAddress)) {
      next.guardian.address = data.guardianAddress || data.homeAddress;
      filled.push('Guardian Address');
    }
    if (
      canManageDiplomaAcademicProgression(currentUser.role) &&
      data.spmCredits > 0 &&
      data.spmCredits > next.spmCredits
    ) {
      next.spmCredits = data.spmCredits;
      filled.push('SPM Credits');
    }

    if (filled.length > 0) {
      setEditing(next);
    }
    return filled;
  };

  const handleDelete = async (s: DiplomaStudent) => {
    if (!canEditDiplomaCore(currentUser.role)) return;
    try {
      await deleteDiplomaStudent(s.id);
      await logAuditAction({
        actorUid: currentUser.uid,
        actorEmail: currentUser.email,
        actorRole: currentUser.role,
        action: 'DELETE_DIPLOMA_STUDENT',
        targetCollection: 'students_diploma',
        targetId: s.id,
        summary: `Removed ${s.studentId} (${s.fullName})`,
      });
      setMsg(`Removed ${s.fullName}.`);
      await onRefresh();
    } catch (error) {
      setErr(error instanceof Error ? error.message : 'Failed to delete record.');
    }
  };

  const handleToggleSelectAll = (checked: boolean) => {
    setConfirmBulkDelete(false);
    if (checked) {
      setSelectedIds(filtered.map((s) => s.id));
    } else {
      setSelectedIds([]);
    }
  };

  const handleToggleSelectOne = (docId: string, checked: boolean) => {
    setConfirmBulkDelete(false);
    setSelectedIds((prev) =>
      checked ? Array.from(new Set([...prev, docId])) : prev.filter((id) => id !== docId)
    );
  };

  const getBulkEligibleStudents = () => {
    const selectedStudents = students.filter((s) => selectedIds.includes(s.id));
    return canEditDiplomaCore(currentUser.role)
      ? selectedStudents
      : selectedStudents.filter((s) => s.academicStatus !== 'QUIT');
  };

  const handleBulkStatusApply = async () => {
    if (!canBulkManage || selectedIds.length === 0) return;
    const selectedStudents = students.filter((s) => selectedIds.includes(s.id));
    const eligible = getBulkEligibleStudents();
    if (eligible.length === 0) {
      setErr('Selected students with QUIT status cannot be bulk updated by non-admin roles.');
      return;
    }
    setApplyingBulk(true);
    setErr('');
    setMsg('');
    try {
      const eligibleIds = eligible.map((s) => s.id);
      await bulkUpdateDiplomaStudents(eligibleIds, { academicStatus: bulkStatus });
      const skippedQuitCount = selectedStudents.length - eligible.length;
      await logAuditAction({
        actorUid: currentUser.uid,
        actorEmail: currentUser.email,
        actorRole: currentUser.role,
        action: 'BULK_UPDATE_STUDENTS',
        targetCollection: 'students_diploma',
        targetId: `${eligible.length}_DIPLOMA`,
        summary: `Bulk updated academicStatus to ${bulkStatus} for ${eligible.length} Diploma student(s)${skippedQuitCount > 0 ? ` (${skippedQuitCount} QUIT skipped)` : ''}.`,
      });
      setMsg(
        `Updated status to ${bulkStatus} for ${eligible.length} Diploma student(s)${skippedQuitCount > 0 ? ` (${skippedQuitCount} QUIT record(s) skipped)` : ''}.`
      );
      setSelectedIds([]);
      await onRefresh();
    } catch (error) {
      setErr(error instanceof Error ? error.message : 'Bulk status update failed.');
    } finally {
      setApplyingBulk(false);
    }
  };

  const handleBulkProgrammeApply = async () => {
    if (!canBulkManage || selectedIds.length === 0 || !bulkProgrammeCode) return;
    const prog = programmes.find((p) => p.shortCode === bulkProgrammeCode);
    if (!prog) return;
    const selectedStudents = students.filter((s) => selectedIds.includes(s.id));
    const eligible = getBulkEligibleStudents();
    if (eligible.length === 0) {
      setErr('Selected students with QUIT status cannot be bulk updated by non-admin roles.');
      return;
    }
    setApplyingBulk(true);
    setErr('');
    setMsg('');
    try {
      const eligibleIds = eligible.map((s) => s.id);
      await bulkUpdateDiplomaStudents(eligibleIds, {
        programmeCode: String(prog.shortCode || prog.code || '').trim().slice(0, 60),
        programmeName: String(prog.name || prog.shortCode || '').trim().slice(0, 250),
        mqaCode: String(prog.mqaCode || '').trim().slice(0, 80),
        programmeNeedsReview: false,
        programmeReviewNote: '',
      });
      const skippedQuitCount = selectedStudents.length - eligible.length;
      await logAuditAction({
        actorUid: currentUser.uid,
        actorEmail: currentUser.email,
        actorRole: currentUser.role,
        action: 'BULK_UPDATE_STUDENTS',
        targetCollection: 'students_diploma',
        targetId: `${eligible.length}_DIPLOMA`,
        summary: `Bulk mapped ${eligible.length} Diploma student(s) to ${prog.shortCode} (${prog.name})${skippedQuitCount > 0 ? ` (${skippedQuitCount} QUIT skipped)` : ''}.`,
      });
      setMsg(
        `Mapped ${eligible.length} Diploma student(s) to ${prog.shortCode} — ${prog.name}${skippedQuitCount > 0 ? ` (${skippedQuitCount} QUIT record(s) skipped)` : ''}.`
      );
      setSelectedIds([]);
      setBulkProgrammeCode('');
      await onRefresh();
    } catch (error) {
      setErr(error instanceof Error ? error.message : 'Bulk programme mapping failed.');
    } finally {
      setApplyingBulk(false);
    }
  };

  const handleBulkIntakeApply = async () => {
    const cleanIntake = bulkIntakeSession.trim().slice(0, 60);
    if (!canBulkManage || selectedIds.length === 0 || !cleanIntake) return;
    const selectedStudents = students.filter((s) => selectedIds.includes(s.id));
    const eligible = getBulkEligibleStudents();
    if (eligible.length === 0) {
      setErr('Selected students with QUIT status cannot be bulk updated by non-admin roles.');
      return;
    }
    setApplyingBulk(true);
    setErr('');
    setMsg('');
    try {
      const eligibleIds = eligible.map((s) => s.id);
      await bulkUpdateDiplomaStudents(eligibleIds, { intakeSession: cleanIntake });
      const skippedQuitCount = selectedStudents.length - eligible.length;
      await logAuditAction({
        actorUid: currentUser.uid,
        actorEmail: currentUser.email,
        actorRole: currentUser.role,
        action: 'BULK_UPDATE_STUDENTS',
        targetCollection: 'students_diploma',
        targetId: `${eligible.length}_DIPLOMA`,
        summary: `Bulk assigned intake session "${cleanIntake}" to ${eligible.length} Diploma student(s)${skippedQuitCount > 0 ? ` (${skippedQuitCount} QUIT skipped)` : ''}.`,
      });
      setMsg(
        `Updated intake session to "${cleanIntake}" for ${eligible.length} Diploma student(s)${skippedQuitCount > 0 ? ` (${skippedQuitCount} QUIT record(s) skipped)` : ''}.`
      );
      setSelectedIds([]);
      setBulkIntakeSession('');
      await onRefresh();
    } catch (error) {
      setErr(error instanceof Error ? error.message : 'Bulk intake assignment failed.');
    } finally {
      setApplyingBulk(false);
    }
  };

  const handleBulkDeleteConfirm = async () => {
    if (!canBulkDelete || selectedIds.length === 0) return;
    setApplyingBulk(true);
    setErr('');
    setMsg('');
    try {
      const count = selectedIds.length;
      await bulkDeleteDiplomaStudents(selectedIds);
      await logAuditAction({
        actorUid: currentUser.uid,
        actorEmail: currentUser.email,
        actorRole: currentUser.role,
        action: 'BULK_DELETE_STUDENTS',
        targetCollection: 'students_diploma',
        targetId: `${count}_DIPLOMA`,
        summary: `Bulk deleted ${count} Diploma student record(s).`,
      });
      setMsg(`Deleted ${count} Diploma student record(s).`);
      setSelectedIds([]);
      setConfirmBulkDelete(false);
      await onRefresh();
    } catch (error) {
      setErr(error instanceof Error ? error.message : 'Bulk delete failed.');
    } finally {
      setApplyingBulk(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">Diploma Student Registry (e-IPTS)</h1>
          <p className="text-sm text-slate-600 mt-0.5">
            Manage MQA-accredited Diploma cohorts, PTPTN/Cash schedules, semester registration, and e-IPTS quarterly exports.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={refreshing}
            onClick={() => void handleManualRefresh()}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded hover:bg-slate-50 disabled:opacity-60 cursor-pointer whitespace-nowrap"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            {refreshing ? 'Refreshing...' : 'Refresh Records'}
          </button>
          <button
            type="button"
            onClick={() => exportDiplomaEiptsExcel(filtered)}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded hover:bg-slate-50 cursor-pointer whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" /> Export e-IPTS (.xlsx)
          </button>
        </div>
      </div>

      {msg && (
        <div className="p-3 bg-emerald-50 border border-emerald-200 rounded flex items-center gap-2 text-xs text-emerald-900">
          <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
          <span>{msg}</span>
        </div>
      )}
      {err && (
        <div className="p-3 bg-rose-50 border border-rose-200 rounded flex items-center gap-2 text-xs text-rose-900">
          <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
          <span>{err}</span>
        </div>
      )}

      {/* Quick Status Filter Tabs */}
      <div className="flex flex-wrap items-center gap-1.5 border-b border-slate-200 pb-3">
        {(
          [
            { id: 'ALL', label: `All (${students.length})` },
            { id: 'ACTIVE', label: `Active (${countActive})` },
            { id: 'STAGING', label: `Migration Staging (${countStaging})` },
            { id: 'COMPLETED', label: `Completed / Ended (${countCompleted})` },
            { id: 'QUIT_MIA', label: `Quit / MIA (${countQuitMia})` },
          ] as Array<{ id: DiplomaQuickTab; label: string }>
        ).map((tabItem) => (
          <button
            key={tabItem.id}
            type="button"
            onClick={() => {
              setQuickTab(tabItem.id);
              setStatusFilter('ALL');
            }}
            className={`px-3 py-1.5 text-xs font-medium rounded border cursor-pointer ${
              quickTab === tabItem.id
                ? tabItem.id === 'STAGING'
                  ? 'bg-amber-100 text-amber-950 border-amber-400'
                  : 'bg-slate-900 text-white border-slate-900'
                : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
            }`}
          >
            {tabItem.label}
          </button>
        ))}
      </div>

      {/* Filter Bar */}
      <div className="flex flex-wrap items-center gap-3">
        <div className="relative">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
          <input
            type="text"
            placeholder="Search name, ID, or NRIC..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="pl-9 pr-3 py-1.5 text-sm border border-slate-300 rounded bg-white w-64"
          />
        </div>
        <select
          value={programmeFilter}
          onChange={(e) => setProgrammeFilter(e.target.value)}
          className="px-3 py-1.5 text-xs border border-slate-300 rounded bg-white"
        >
          <option value="ALL">All Programmes</option>
          {hasUnassigned && <option value="UNASSIGNED">UNASSIGNED (Pending Review)</option>}
          {programmes.map((p) => (
            <option key={p.shortCode} value={p.shortCode}>
              {p.shortCode} — {p.name}{p.isLegacy ? ' (Legacy / Closed)' : ''}
            </option>
          ))}
          {extraProgrammeCodes.map((code) => (
            <option key={code} value={code}>
              {code} (Legacy / Unmapped)
            </option>
          ))}
        </select>
        <select
          value={statusFilter}
          onChange={(e) => {
            setStatusFilter(e.target.value);
            if (e.target.value !== 'ALL') setQuickTab('ALL');
          }}
          className="px-3 py-1.5 text-xs border border-slate-300 rounded bg-white"
        >
          <option value="ALL">All Academic Statuses</option>
          {STATUS_OPTIONS.map((st) => (
            <option key={st} value={st}>{st}</option>
          ))}
        </select>
        <button
          type="button"
          onClick={() => setActionNeededOnly((prev) => !prev)}
          className={`px-3 py-1.5 text-xs font-medium rounded border cursor-pointer inline-flex items-center gap-1.5 ${
            actionNeededOnly
              ? 'bg-amber-100 border-amber-400 text-amber-950'
              : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
          }`}
        >
          <AlertCircle className={`w-3.5 h-3.5 ${actionNeededOnly ? 'text-amber-700' : 'text-amber-600'}`} />
          Action Needed / Incomplete ({actionNeededCount})
        </button>
      </div>

      {/* Sticky Bulk Management Bar */}
      {canBulkManage && selectedIds.length > 0 && (
        <div className="sticky top-2 z-30 bg-slate-900 text-white rounded-lg p-3.5 shadow-lg space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs font-semibold">
              Bulk Management — {selectedIds.length} Diploma student(s) selected
            </div>
            <button
              type="button"
              onClick={() => {
                setSelectedIds([]);
                setConfirmBulkDelete(false);
              }}
              className="px-2.5 py-1 text-[11px] text-slate-200 border border-slate-600 rounded hover:bg-slate-800 cursor-pointer"
            >
              Clear Selection
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-900">
            <div className="flex items-center gap-1 bg-slate-800 p-1 rounded">
              <select
                value={bulkStatus}
                onChange={(e) => setBulkStatus(e.target.value as DiplomaAcademicStatus)}
                className="px-2 py-1 rounded bg-white border border-slate-300 text-xs"
              >
                {STATUS_OPTIONS.map((st) => (
                  <option key={st} value={st}>{st}</option>
                ))}
              </select>
              <button
                type="button"
                disabled={applyingBulk}
                onClick={handleBulkStatusApply}
                className="px-2.5 py-1 font-medium bg-emerald-600 text-white rounded hover:bg-emerald-700 disabled:opacity-60 cursor-pointer whitespace-nowrap"
              >
                Apply Status
              </button>
            </div>

            <div className="flex items-center gap-1 bg-slate-800 p-1 rounded">
              <select
                value={bulkProgrammeCode}
                onChange={(e) => setBulkProgrammeCode(e.target.value)}
                className="px-2 py-1 rounded bg-white border border-slate-300 text-xs max-w-xs"
              >
                <option value="">-- Map Official Programme --</option>
                {(activeProgrammes.length > 0 ? activeProgrammes : programmes).map((p) => (
                  <option key={p.shortCode} value={p.shortCode}>
                    {p.shortCode} — {p.name}
                  </option>
                ))}
              </select>
              <button
                type="button"
                disabled={applyingBulk || !bulkProgrammeCode}
                onClick={handleBulkProgrammeApply}
                className="px-2.5 py-1 font-medium bg-blue-600 text-white rounded hover:bg-blue-700 disabled:opacity-60 cursor-pointer whitespace-nowrap"
              >
                Map Programme
              </button>
            </div>

            <div className="flex items-center gap-1 bg-slate-800 p-1 rounded">
              <input
                type="text"
                placeholder="Intake (e.g. APRIL 2026)"
                value={bulkIntakeSession}
                onChange={(e) => setBulkIntakeSession(e.target.value)}
                className="px-2 py-1 rounded bg-white border border-slate-300 text-xs w-40"
              />
              <button
                type="button"
                disabled={applyingBulk || !bulkIntakeSession.trim()}
                onClick={handleBulkIntakeApply}
                className="px-2.5 py-1 font-medium bg-slate-600 text-white rounded hover:bg-slate-500 disabled:opacity-60 cursor-pointer whitespace-nowrap"
              >
                Set Intake
              </button>
            </div>

            {canBulkDelete && (
              !confirmBulkDelete ? (
                <button
                  type="button"
                  disabled={applyingBulk}
                  onClick={() => setConfirmBulkDelete(true)}
                  className="px-3 py-1.5 font-medium bg-rose-600 text-white rounded hover:bg-rose-700 disabled:opacity-60 cursor-pointer inline-flex items-center gap-1 ml-auto"
                >
                  <Trash2 className="w-3.5 h-3.5" /> Delete Selected
                </button>
              ) : (
                <div className="flex items-center gap-1.5 bg-rose-950 border border-rose-500 px-2.5 py-1 rounded text-white ml-auto">
                  <span className="text-[11px]">Delete {selectedIds.length} record(s)?</span>
                  <button
                    type="button"
                    disabled={applyingBulk}
                    onClick={handleBulkDeleteConfirm}
                    className="px-2 py-0.5 bg-rose-600 rounded hover:bg-rose-500 font-semibold cursor-pointer"
                  >
                    Confirm
                  </button>
                  <button
                    type="button"
                    disabled={applyingBulk}
                    onClick={() => setConfirmBulkDelete(false)}
                    className="px-2 py-0.5 bg-slate-700 rounded hover:bg-slate-600 cursor-pointer"
                  >
                    Cancel
                  </button>
                </div>
              )
            )}
          </div>
        </div>
      )}

      {/* Data Grid */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs border-collapse">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-left text-slate-600">
                {canBulkManage && (
                  <th className="py-2.5 px-3 w-9">
                    <input
                      type="checkbox"
                      aria-label="Select all filtered Diploma students"
                      checked={filtered.length > 0 && filtered.every((s) => selectedIds.includes(s.id))}
                      onChange={(e) => handleToggleSelectAll(e.target.checked)}
                    />
                  </th>
                )}
                <th className="py-2.5 px-3">Student ID</th>
                <th className="py-2.5 px-3">Full Name &amp; NRIC</th>
                <th className="py-2.5 px-3">Programme (MQA)</th>
                <th className="py-2.5 px-3">Part / Intake</th>
                <th className="py-2.5 px-3">Funding</th>
                <th className="py-2.5 px-3">Status &amp; e-IPTS</th>
                <th className="py-2.5 px-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((s) => {
                const missingFields = getMissingProfileFields(s);
                const isSelected = selectedIds.includes(s.id);
                return (
                <tr key={s.id} className={`border-b border-slate-100 hover:bg-slate-50 ${isSelected ? 'bg-blue-50/40' : ''}`}>
                  {canBulkManage && (
                    <td className="py-2.5 px-3">
                      <input
                        type="checkbox"
                        aria-label={`Select ${s.fullName}`}
                        checked={isSelected}
                        onChange={(e) => handleToggleSelectOne(s.id, e.target.checked)}
                      />
                    </td>
                  )}
                  <td className="py-2.5 px-3 font-mono font-semibold text-slate-900">
                    {s.studentId}<span className="text-slate-400">{s.idSuffix}</span>
                  </td>
                  <td className="py-2.5 px-3">
                    <div className="font-medium text-slate-900">{s.fullName}</div>
                    <div className="text-[11px] font-mono text-slate-500">{s.nricOrPassport} · {s.gender}</div>
                    {(s.programmeNeedsReview || missingFields.length > 0) && (
                      <div className="mt-1 flex flex-wrap gap-1">
                        {s.programmeNeedsReview && (
                          <span
                            title={s.programmeReviewNote || 'Programme requires verification'}
                            className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-amber-100 border border-amber-300 text-[10px] font-semibold text-amber-900"
                          >
                            Verify Programme
                          </span>
                        )}
                        {missingFields.length > 0 && (
                          <span
                            title={`Missing: ${missingFields.join(', ')}`}
                            className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-amber-50 border border-amber-200 text-[10px] font-medium text-amber-800"
                          >
                            Missing Contact ({missingFields.join(', ')})
                          </span>
                        )}
                      </div>
                    )}
                  </td>
                  <td className="py-2.5 px-3">
                    <div className={`font-semibold ${s.programmeCode === 'UNASSIGNED' ? 'text-amber-800' : 'text-slate-900'}`} title={s.programmeReviewNote || s.programmeName}>
                      {s.programmeCode}
                    </div>
                    <div className="text-[11px] font-mono text-slate-500">{s.mqaCode}</div>
                  </td>
                  <td className="py-2.5 px-3">
                    <div className="font-medium text-slate-900">Part {s.currentPart}</div>
                    <div className="text-[11px] text-slate-500">{s.intakeSession}</div>
                  </td>
                  <td className="py-2.5 px-3">
                    <div className="font-medium text-slate-800">{s.fundingMode}</div>
                    <div className="text-[11px] font-mono text-slate-500 tabular-nums">
                      {s.fundingMode === 'PTPTN' ? `Loan: ${formatRM(s.approvedLoanAmount)}` : `Paid: ${formatRM(s.balances.tuitionPaid)}`}
                    </div>
                  </td>
                  <td className="py-2.5 px-3">
                    {s.academicStatus === 'MIGRATION_STAGING' ? (
                      <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-slate-100 border border-amber-300 text-[10px] font-semibold text-amber-900">
                        STAGING (INACTIVE)
                      </span>
                    ) : (
                      <div className={`font-medium ${s.academicStatus === 'QUIT' || s.academicStatus === 'MIA' ? 'text-rose-700' : s.academicStatus === 'COMPLETED' ? 'text-emerald-700' : 'text-slate-900'}`}>
                        {s.academicStatus}
                      </div>
                    )}
                    <div className={`text-[11px] ${s.eiptsSyncStatus === 'SYNCED' ? 'text-emerald-700' : 'text-amber-700'}`}>
                      {s.eiptsSyncStatus}
                    </div>
                  </td>
                  <td className="py-2.5 px-3 text-right whitespace-nowrap">
                    <div className="inline-flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => onOpenDocument('DIPLOMA', s.id, 'OFFER_LETTER_DIPLOMA')}
                        title="Generate Official Documents"
                        className="px-2 py-1 text-[11px] font-medium text-slate-700 border border-slate-300 rounded hover:bg-slate-100 cursor-pointer inline-flex items-center gap-1"
                      >
                        <Printer className="w-3 h-3" /> Docs
                      </button>
                      {canEditDiplomaIntakeOrContact(currentUser.role) && (
                        <button
                          type="button"
                          onClick={() => void openEditStudent(s)}
                          className="px-2 py-1 text-[11px] font-medium text-blue-700 border border-blue-200 rounded hover:bg-blue-50 cursor-pointer inline-flex items-center gap-1"
                        >
                          <Edit3 className="w-3 h-3" /> Edit
                        </button>
                      )}
                      {canEditDiplomaCore(currentUser.role) && (
                        <button
                          type="button"
                          onClick={() => handleDelete(s)}
                          className="p-1 text-rose-600 hover:bg-rose-50 rounded cursor-pointer"
                          title="Delete Student"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
                );
              })}
              {filtered.length === 0 && (
                <tr>
                  <td colSpan={canBulkManage ? 8 : 7} className="py-8 text-center text-slate-500">
                    No Diploma student records found. Use &ldquo;Student Registration&rdquo; to enroll applicants or Master Admin&apos;s &ldquo;Load Demo GIS Data&rdquo;.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Edit Modal with Departmental Field Separation & Section I Vault */}
      {editing && (() => {
        const canCore = canEditDiplomaCore(currentUser.role) || isNewRecord;
        const canIntakeContact = canEditDiplomaIntakeOrContact(currentUser.role) || isNewRecord;
        const canAcademic = canManageDiplomaAcademicProgression(currentUser.role) || isNewRecord;
        const canLoan = canManageLoanDetails(currentUser.role, 'DIPLOMA') || isNewRecord;
        const canDocs = canUploadSectionOneDocs(currentUser.role);
        const lockedClass = 'disabled:bg-slate-100 disabled:text-slate-500 disabled:cursor-not-allowed';

        return (
          <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4 overflow-y-auto">
            <form
              onSubmit={handleSave}
              onChange={() => {
                editingDirtyRef.current = true;
              }}
              className="bg-white border border-slate-200 rounded-lg w-full max-w-4xl max-h-[90vh] overflow-y-auto p-6 space-y-5"
            >
              <div className="flex items-center justify-between border-b border-slate-200 pb-3">
                <div>
                  <h2 className="text-base font-semibold text-slate-900">
                    {isNewRecord ? 'New Diploma Student Intake' : `Edit Diploma Record — ${editing.studentId}`}
                  </h2>
                  <p className="text-[11px] text-slate-500">
                    Departmental permissions active: Front Office (Contact/Guardian/Section I Docs), Diploma Admin (Academic &amp; PTPTN Loan).
                  </p>
                </div>
                <button type="button" onClick={closeEditModal} className="text-xs text-slate-500 hover:text-slate-900 cursor-pointer">
                  Close
                </button>
              </div>

              {err && (
                <div className="p-2.5 bg-rose-50 border border-rose-200 rounded text-xs text-rose-900">{err}</div>
              )}

              {/* Front Office / Intake Contact & Demographics */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Student ID</label>
                  <input required disabled={!canCore} value={editing.studentId} onChange={(e) => setEditing({ ...editing, studentId: e.target.value })} className={`w-full px-2.5 py-1.5 border border-slate-300 rounded font-mono ${lockedClass}`} />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Batch Suffix (e.g. /31)</label>
                  <input disabled={!canCore} value={editing.idSuffix} onChange={(e) => setEditing({ ...editing, idSuffix: e.target.value })} className={`w-full px-2.5 py-1.5 border border-slate-300 rounded font-mono ${lockedClass}`} />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">NRIC / Passport</label>
                  <input required disabled={!canCore} value={editing.nricOrPassport} onChange={(e) => handleNricChange(e.target.value)} className={`w-full px-2.5 py-1.5 border border-slate-300 rounded font-mono ${lockedClass}`} />
                </div>
                <div className="sm:col-span-2">
                  <label className="block font-medium text-slate-700 mb-1">Full Name (As Per IC)</label>
                  <input required disabled={!canIntakeContact} value={editing.fullName} onChange={(e) => setEditing({ ...editing, fullName: e.target.value.toUpperCase() })} className={`w-full px-2.5 py-1.5 border border-slate-300 rounded ${lockedClass}`} />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Gender</label>
                  <select disabled={!canIntakeContact} value={editing.gender} onChange={(e) => setEditing({ ...editing, gender: e.target.value as 'MALE' | 'FEMALE' })} className={`w-full px-2.5 py-1.5 border border-slate-300 rounded bg-white ${lockedClass}`}>
                    <option value="MALE">MALE</option>
                    <option value="FEMALE">FEMALE</option>
                  </select>
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Date of Birth</label>
                  <input type="date" disabled={!canIntakeContact} value={editing.dob} onChange={(e) => setEditing({ ...editing, dob: e.target.value })} className={`w-full px-2.5 py-1.5 border border-slate-300 rounded font-mono ${lockedClass}`} />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Nationality</label>
                  <input disabled={!canIntakeContact} value={editing.nationality} onChange={(e) => setEditing({ ...editing, nationality: e.target.value })} className={`w-full px-2.5 py-1.5 border border-slate-300 rounded ${lockedClass}`} />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">Race</label>
                    <input disabled={!canIntakeContact} value={editing.race} onChange={(e) => setEditing({ ...editing, race: e.target.value })} className={`w-full px-2.5 py-1.5 border border-slate-300 rounded ${lockedClass}`} />
                  </div>
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">Religion</label>
                    <input disabled={!canIntakeContact} value={editing.religion} onChange={(e) => setEditing({ ...editing, religion: e.target.value })} className={`w-full px-2.5 py-1.5 border border-slate-300 rounded ${lockedClass}`} />
                  </div>
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Phone</label>
                  <input disabled={!canIntakeContact} value={editing.phone} onChange={(e) => setEditing({ ...editing, phone: e.target.value })} className={`w-full px-2.5 py-1.5 border border-slate-300 rounded font-mono ${lockedClass}`} />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Email</label>
                  <input type="email" disabled={!canIntakeContact} value={editing.email} onChange={(e) => setEditing({ ...editing, email: e.target.value })} className={`w-full px-2.5 py-1.5 border border-slate-300 rounded ${lockedClass}`} />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Hostel Status</label>
                  <select disabled={!canIntakeContact} value={editing.hostel.status} onChange={(e) => setEditing({ ...editing, hostel: { ...editing.hostel, status: e.target.value as HostelInfo['status'] } })} className={`w-full px-2.5 py-1.5 border border-slate-300 rounded bg-white ${lockedClass}`}>
                    <option value="OWN_ACCOMMODATION">Own Accommodation</option>
                    <option value="IN_HOSTEL">GIS Hostel</option>
                    <option value="CHECKED_OUT">Checked Out</option>
                  </select>
                </div>
                <div className="sm:col-span-3">
                  <label className="block font-medium text-slate-700 mb-1">Home Address</label>
                  <input disabled={!canIntakeContact} value={editing.homeAddress} onChange={(e) => setEditing({ ...editing, homeAddress: e.target.value })} className={`w-full px-2.5 py-1.5 border border-slate-300 rounded ${lockedClass}`} />
                </div>
              </div>

              {/* Diploma Academic & e-IPTS Progression */}
              <div className="border-t border-slate-200 pt-4 space-y-2">
                <div className="text-xs font-semibold text-slate-800">
                  Diploma Academic &amp; e-IPTS Progression {!canAcademic && <span className="font-normal text-slate-500">(Diploma Officer / Admin Only)</span>}
                </div>
                {editing.programmeNeedsReview && (
                  <div className="p-2.5 bg-amber-50 border border-amber-300 rounded flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 text-xs text-amber-950">
                    <div>
                      <span className="font-semibold">Programme Verification Needed:</span>{' '}
                      <span>{editing.programmeReviewNote || 'Migrated programme was fuzzy-matched or unassigned.'}</span>
                    </div>
                    {canCore && editing.programmeCode !== 'UNASSIGNED' && (
                      <button
                        type="button"
                        onClick={() => setEditing({ ...editing, programmeNeedsReview: false, programmeReviewNote: '' })}
                        className="px-2.5 py-1 text-[11px] font-medium bg-amber-600 text-white rounded hover:bg-amber-700 cursor-pointer shrink-0"
                      >
                        Confirm Programme
                      </button>
                    )}
                  </div>
                )}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">Programme</label>
                    <select value={editing.programmeCode} onChange={(e) => handleProgrammeChange(e.target.value)} disabled={!canCore} className={`w-full px-2.5 py-1.5 border border-slate-300 rounded bg-white ${lockedClass}`}>
                      {editing.programmeCode === 'UNASSIGNED' && (
                        <option value="UNASSIGNED" disabled>UNASSIGNED — Select Verified Programme</option>
                      )}
                      {editing.programmeCode !== 'UNASSIGNED' &&
                        !programmes.some((p) => p.shortCode === editing.programmeCode) && (
                          <option value={editing.programmeCode} disabled>
                            {editing.programmeCode} — {editing.programmeName} (Legacy / Unmapped)
                          </option>
                        )}
                      {programmes.map((p) => (
                        <option key={p.shortCode} value={p.shortCode}>
                          {p.shortCode} — {p.name}{p.isLegacy ? ' (Legacy / Closed)' : ''}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">Intake Session</label>
                    <input disabled={!canCore} value={editing.intakeSession} onChange={(e) => setEditing({ ...editing, intakeSession: e.target.value })} className={`w-full px-2.5 py-1.5 border border-slate-300 rounded ${lockedClass}`} />
                  </div>
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">SPM Credits (&ge; 3)</label>
                    <input type="number" min={0} max={15} disabled={!canAcademic} value={editing.spmCredits} onChange={(e) => setEditing({ ...editing, spmCredits: Number(e.target.value) })} className={`w-full px-2.5 py-1.5 border border-slate-300 rounded font-mono ${lockedClass}`} />
                  </div>
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">Current Part (1–11)</label>
                    <input type="number" min={1} max={11} disabled={!canAcademic} value={editing.currentPart} onChange={(e) => setEditing({ ...editing, currentPart: Number(e.target.value) })} className={`w-full px-2.5 py-1.5 border border-slate-300 rounded font-mono ${lockedClass}`} />
                  </div>
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">Academic Status</label>
                    <select value={editing.academicStatus} onChange={(e) => setEditing({ ...editing, academicStatus: e.target.value as DiplomaAcademicStatus })} disabled={!canCore} className={`w-full px-2.5 py-1.5 border border-slate-300 rounded bg-white ${lockedClass}`}>
                      {STATUS_OPTIONS.map((st) => <option key={st} value={st}>{st}</option>)}
                    </select>
                  </div>
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">e-IPTS Sync</label>
                    <select disabled={!canAcademic} value={editing.eiptsSyncStatus} onChange={(e) => setEditing({ ...editing, eiptsSyncStatus: e.target.value as 'SYNCED' | 'PENDING_QUARTERLY_UPDATE' })} className={`w-full px-2.5 py-1.5 border border-slate-300 rounded bg-white ${lockedClass}`}>
                      <option value="SYNCED">SYNCED</option>
                      <option value="PENDING_QUARTERLY_UPDATE">PENDING_QUARTERLY_UPDATE</option>
                    </select>
                  </div>
                </div>
              </div>

              {/* Loan & Sponsorship Unit */}
              <div className="border-t border-slate-200 pt-4 space-y-2">
                <div className="text-xs font-semibold text-slate-800">
                  PTPTN Loan &amp; Sponsorship {!canLoan && <span className="font-normal text-slate-500">(Loan / Diploma Admin Only)</span>}
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 text-xs">
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">Funding Mode</label>
                    <select disabled={!canLoan} value={editing.fundingMode} onChange={(e) => setEditing({ ...editing, fundingMode: e.target.value as DiplomaStudent['fundingMode'] })} className={`w-full px-2.5 py-1.5 border border-slate-300 rounded bg-white ${lockedClass}`}>
                      <option value="PTPTN">PTPTN Loan</option>
                      <option value="CASH_FULL">Cash (Full Payment)</option>
                      <option value="CASH_INSTALLMENT">Cash (Installment)</option>
                      <option value="SPONSORED">Sponsored</option>
                    </select>
                  </div>
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">PTPTN Status</label>
                    <select disabled={!canLoan} value={editing.ptptnStatus} onChange={(e) => setEditing({ ...editing, ptptnStatus: e.target.value as DiplomaStudent['ptptnStatus'] })} className={`w-full px-2.5 py-1.5 border border-slate-300 rounded bg-white ${lockedClass}`}>
                      <option value="NEW">NEW</option>
                      <option value="EXISTING">EXISTING</option>
                      <option value="FULLY_RECEIVED">FULLY_RECEIVED</option>
                      <option value="FAILED">FAILED</option>
                      <option value="INACTIVE">INACTIVE</option>
                    </select>
                  </div>
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">Approved PTPTN Loan (RM)</label>
                    <input type="number" disabled={!canLoan} value={editing.approvedLoanAmount} onChange={(e) => setEditing({ ...editing, approvedLoanAmount: Number(e.target.value) })} className={`w-full px-2.5 py-1.5 border border-slate-300 rounded font-mono ${lockedClass}`} />
                  </div>
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">Scholarship ({editing.scholarshipName || 'Grant'})</label>
                    <input type="number" disabled={!canLoan} value={editing.scholarshipAmount} onChange={(e) => setEditing({ ...editing, scholarshipAmount: Number(e.target.value) })} className={`w-full px-2.5 py-1.5 border border-slate-300 rounded font-mono ${lockedClass}`} />
                  </div>
                </div>
              </div>

              {/* Guardian Details */}
              <div className="border-t border-slate-200 pt-4 grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Guardian Name</label>
                  <input disabled={!canIntakeContact} value={editing.guardian.name} onChange={(e) => setEditing({ ...editing, guardian: { ...editing.guardian, name: e.target.value.toUpperCase() } })} className={`w-full px-2.5 py-1.5 border border-slate-300 rounded ${lockedClass}`} />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Guardian NRIC</label>
                  <input disabled={!canIntakeContact} value={editing.guardian.nric} onChange={(e) => setEditing({ ...editing, guardian: { ...editing.guardian, nric: e.target.value } })} className={`w-full px-2.5 py-1.5 border border-slate-300 rounded font-mono ${lockedClass}`} />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Guardian Phone</label>
                  <input disabled={!canIntakeContact} value={editing.guardian.phone} onChange={(e) => setEditing({ ...editing, guardian: { ...editing.guardian, phone: e.target.value } })} className={`w-full px-2.5 py-1.5 border border-slate-300 rounded font-mono ${lockedClass}`} />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Relationship</label>
                  <input disabled={!canIntakeContact} value={editing.guardian.relationship} onChange={(e) => setEditing({ ...editing, guardian: { ...editing.guardian, relationship: e.target.value } })} className={`w-full px-2.5 py-1.5 border border-slate-300 rounded ${lockedClass}`} />
                </div>
                <div className="sm:col-span-2">
                  <label className="block font-medium text-slate-700 mb-1">Guardian Address</label>
                  <input disabled={!canIntakeContact} value={editing.guardian.address} onChange={(e) => setEditing({ ...editing, guardian: { ...editing.guardian, address: e.target.value } })} className={`w-full px-2.5 py-1.5 border border-slate-300 rounded ${lockedClass}`} />
                </div>
              </div>

              {canApproveAppealsOrQuit(currentUser.role, 'DIPLOMA') && (
                <div className="border-t border-slate-200 pt-4 grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs bg-slate-50 p-3 rounded">
                  <label className="inline-flex items-center gap-2 font-medium text-slate-800">
                    <input type="checkbox" checked={editing.appeals.academicAppealApproved} onChange={(e) => setEditing({ ...editing, appeals: { ...editing.appeals, academicAppealApproved: e.target.checked } })} />
                    Approve Academic Attendance Appeal
                  </label>
                  <label className="inline-flex items-center gap-2 font-medium text-slate-800">
                    <input type="checkbox" checked={editing.appeals.financeAppealApproved} onChange={(e) => setEditing({ ...editing, appeals: { ...editing.appeals, financeAppealApproved: e.target.checked } })} />
                    Approve Finance Arrears Appeal
                  </label>
                  <div>
                    <input placeholder="Finance appeal remarks" value={editing.appeals.financeRemarks} onChange={(e) => setEditing({ ...editing, appeals: { ...editing.appeals, financeRemarks: e.target.value } })} className="w-full px-2.5 py-1 border border-slate-300 rounded bg-white" />
                  </div>
                </div>
              )}

              {/* Section I Document Checklist & Digital File Vault */}
              <SectionOneVaultPanel
                studentDocId={editing.id}
                track="DIPLOMA"
                checklist={createDefaultDocumentChecklist(editing.documentChecklist)}
                actorEmail={currentUser.email}
                canEdit={canDocs}
                canFillProfileFields={canIntakeContact}
                studentName={editing.fullName}
                studentId={editing.studentId}
                nricOrPassport={editing.nricOrPassport}
                programmeLabel={`${editing.programmeCode} - ${editing.programmeName}`}
                intakeLabel={editing.intakeSession}
                isNewRecord={isNewRecord}
                syncingParentRecord={syncingEditingRecord}
                onChangeChecklist={(nextChecklist) =>
                  setEditing((prev) => (prev ? { ...prev, documentChecklist: nextChecklist } : prev))
                }
                onApplyExtractedData={applyExtractedToEditing}
                onAfterReconcile={onRefresh}
              />

              <div className="flex justify-end gap-3 pt-3 border-t border-slate-200">
                <button type="button" onClick={closeEditModal} className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded hover:bg-slate-50 cursor-pointer">
                  Cancel
                </button>
                <button type="submit" disabled={saving} className="px-5 py-2 text-xs font-medium text-white bg-slate-900 rounded hover:bg-slate-800 disabled:opacity-60 cursor-pointer">
                  {saving ? 'Saving...' : 'Save Diploma Record'}
                </button>
              </div>
            </form>
          </div>
        );
      })()}
    </div>
  );
};
