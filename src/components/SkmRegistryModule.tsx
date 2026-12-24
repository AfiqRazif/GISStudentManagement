import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Download, Printer, Search, Edit3, CheckCircle2, AlertCircle, Trash2, Layers, Users, RefreshCw } from 'lucide-react';
import { createDefaultDocumentChecklist, SKM_PROGRAMMES_SEED } from '../data/seedDefaults';
import { addMonthsISO, computeAge, formatRM, getMissingProfileFields, inferDobFromNric, inferGenderFromNric, isProfileActionNeeded } from '../lib/formatters';
import {
  canBulkDeleteStudents,
  canBulkManageMigration,
  canEditSkmCoordinatorFields,
  canEditSkmCore,
  canEditSkmIntakeOrContact,
  canManageLoanDetails,
  canManageSkmPlacementAndNoss,
  canUploadSectionOneDocs,
} from '../lib/rbac';
import { ExtractedStudentDocData } from '../services/documentExtractService';
import { exportSkmMyspikeExcel } from '../services/excelService';
import {
  bulkAssignSkmBatchAndPp,
  bulkDeleteSkmTrainees,
  bulkUpdateSkmTrainees,
  deleteSkmTrainee,
  fetchSkmTraineeById,
  logAuditAction,
  updateSkmTraineePartial,
  upsertSkmTrainee,
} from '../services/firestoreService';
import {
  DocumentTemplateKey,
  FeeScheduleConfig,
  HostelInfo,
  SkmCohortBatch,
  SkmProgrammeRule,
  SkmTrainee,
  SkmTrainingStatus,
  UserAccount,
} from '../types/gis';
import { SectionOneVaultPanel } from './SectionOneVaultPanel';
import { countBatchEnrolled, SkmBatchCohortsPanel } from './SkmBatchCohortsPanel';

interface SkmRegistryModuleProps {
  currentUser: UserAccount;
  trainees: SkmTrainee[];
  skmBatches?: SkmCohortBatch[];
  staffUsers?: UserAccount[];
  activeFeeSchedule?: FeeScheduleConfig;
  onRefresh: () => Promise<void>;
  onOpenDocument: (track: 'SKM', studentDocId: string, template: DocumentTemplateKey) => void;
  initialEditDocId?: string;
  onConsumeInitialEdit?: () => void;
}

const SKM_STATUS_OPTIONS: SkmTrainingStatus[] = [
  'MIGRATION_STAGING',
  'ACTIVE_GIS',
  'ACTIVE_LI',
  'TRAINING_ENDED',
  'MIA',
  'MC',
  'ITQ',
  'QUIT',
  'COMPLETE',
  'FAILED_REPEAT',
];

type SkmQuickTab = 'ALL' | 'ACTIVE' | 'STAGING' | 'COMPLETED' | 'QUIT_MIA';

export const SkmRegistryModule: React.FC<SkmRegistryModuleProps> = ({
  currentUser,
  trainees,
  skmBatches = [],
  staffUsers = [],
  activeFeeSchedule,
  onRefresh,
  onOpenDocument,
  initialEditDocId,
  onConsumeInitialEdit,
}) => {
  const [activeTab, setActiveTab] = useState<'TRAINEES' | 'BATCHES'>('TRAINEES');
  const [search, setSearch] = useState('');
  const [quickTab, setQuickTab] = useState<SkmQuickTab>('ALL');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [yearFilter, setYearFilter] = useState('ALL');
  const [batchFilter, setBatchFilter] = useState('ALL');
  const [ppFilter, setPpFilter] = useState('ALL');
  const [actionNeededOnly, setActionNeededOnly] = useState(false);

  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [bulkStatus, setBulkStatus] = useState<SkmTrainingStatus>('ACTIVE_GIS');
  const [bulkProgrammeCode, setBulkProgrammeCode] = useState<string>('');
  const [bulkBatchLabel, setBulkBatchLabel] = useState<string>('__KEEP__');
  const [bulkPpUid, setBulkPpUid] = useState<string>('__KEEP__');
  const [confirmBulkDelete, setConfirmBulkDelete] = useState(false);
  const [applyingBulk, setApplyingBulk] = useState(false);

  const [editing, setEditing] = useState<Omit<SkmTrainee, 'createdAt' | 'updatedAt'> | null>(null);
  const [customBatchMode, setCustomBatchMode] = useState(false);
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

  const openEditTrainee = useCallback(
    async (target: SkmTrainee) => {
      activeEditDocIdRef.current = target.id;
      editingDirtyRef.current = false;
      setIsNewRecord(false);
      setErr('');
      setCustomBatchMode(
        skmBatches.length === 0 ||
          (Boolean(target.batchNumber) &&
            !skmBatches.some(
              (b) => b.batchLabel.toLowerCase() === target.batchNumber.trim().toLowerCase()
            ))
      );
      setEditing({
        ...target,
        documentChecklist: createDefaultDocumentChecklist(target.documentChecklist),
      });
      setSyncingEditingRecord(true);
      try {
        const fresh = await fetchSkmTraineeById(target.id);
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
        console.warn('Failed to refresh SKM trainee record on modal open:', refreshErr);
      } finally {
        if (activeEditDocIdRef.current === target.id) {
          setSyncingEditingRecord(false);
        }
      }
    },
    [skmBatches]
  );

  const handleManualRefresh = useCallback(async () => {
    setRefreshing(true);
    setErr('');
    try {
      await onRefresh();
    } catch (refreshErr) {
      setErr(refreshErr instanceof Error ? refreshErr.message : 'Failed to refresh SKM records.');
    } finally {
      setRefreshing(false);
    }
  }, [onRefresh]);

  useEffect(() => {
    if (!initialEditDocId) return;
    const target = trainees.find((t) => t.id === initialEditDocId);
    if (target) {
      setActiveTab('TRAINEES');
      void openEditTrainee(target);
      onConsumeInitialEdit?.();
    }
  }, [initialEditDocId, trainees, openEditTrainee, onConsumeInitialEdit]);

  const programmes = (activeFeeSchedule?.programmes as SkmProgrammeRule[] | undefined) || SKM_PROGRAMMES_SEED;
  const activeProgrammes = programmes.filter((p) => !p.isLegacy);
  const regFeeDefault = activeFeeSchedule?.registrationFee ?? 1500;
  const scheduleVer = activeFeeSchedule?.versionCode || 'GIS/SY/V5- Ogos 2026';

  const canManageBatchAndPp = canEditSkmCoordinatorFields(currentUser.role);
  const canBulkManage = canBulkManageMigration(currentUser.role);
  const canBulkDelete = canBulkDeleteStudents(currentUser.role) && canEditSkmCore(currentUser.role);

  const ppCandidates = staffUsers
    .filter((u) => u.status === 'ACTIVE' && (u.role === 'PP' || u.role === 'SKM_COORDINATOR'))
    .sort((a, b) => {
      if (a.role !== b.role) return a.role === 'PP' ? -1 : 1;
      return a.displayName.localeCompare(b.displayName);
    });

  const batchFilterOptions = Array.from(
    new Set([
      ...skmBatches.map((b) => b.batchLabel),
      ...trainees.map((t) => t.batchNumber.trim()).filter(Boolean),
    ])
  );

  const ppFilterMap = new Map<string, string>();
  for (const u of ppCandidates) {
    ppFilterMap.set(u.uid, `${u.displayName} (${u.role === 'PP' ? 'PP' : 'Coord'})`);
  }
  for (const t of trainees) {
    if (t.assignedPpUid && !ppFilterMap.has(t.assignedPpUid)) {
      ppFilterMap.set(t.assignedPpUid, t.assignedPpName || t.assignedPpUid);
    }
  }

  const years = Array.from(new Set(trainees.map((t) => t.intakeYear))).sort((a, b) => b - a);
  const actionNeededCount = trainees.filter((t) => isProfileActionNeeded(t)).length;

  const countActive = trainees.filter((t) =>
    ['ACTIVE_GIS', 'ACTIVE_LI', 'MC', 'ITQ', 'FAILED_REPEAT'].includes(t.trainingStatus)
  ).length;
  const countStaging = trainees.filter((t) => t.trainingStatus === 'MIGRATION_STAGING').length;
  const countCompleted = trainees.filter(
    (t) => t.trainingStatus === 'COMPLETE' || t.trainingStatus === 'TRAINING_ENDED'
  ).length;
  const countQuitMia = trainees.filter(
    (t) => t.trainingStatus === 'QUIT' || t.trainingStatus === 'MIA'
  ).length;

  const filtered = trainees.filter((t) => {
    if (quickTab === 'ACTIVE') {
      if (!['ACTIVE_GIS', 'ACTIVE_LI', 'MC', 'ITQ', 'FAILED_REPEAT'].includes(t.trainingStatus)) {
        return false;
      }
    } else if (quickTab === 'STAGING') {
      if (t.trainingStatus !== 'MIGRATION_STAGING') return false;
    } else if (quickTab === 'COMPLETED') {
      if (t.trainingStatus !== 'COMPLETE' && t.trainingStatus !== 'TRAINING_ENDED') return false;
    } else if (quickTab === 'QUIT_MIA') {
      if (t.trainingStatus !== 'QUIT' && t.trainingStatus !== 'MIA') return false;
    }
    if (statusFilter !== 'ALL' && t.trainingStatus !== statusFilter) return false;
    if (yearFilter !== 'ALL' && String(t.intakeYear) !== yearFilter) return false;
    if (batchFilter === 'UNASSIGNED_BATCH' && t.batchNumber.trim()) return false;
    if (
      batchFilter !== 'ALL' &&
      batchFilter !== 'UNASSIGNED_BATCH' &&
      t.batchNumber.trim().toLowerCase() !== batchFilter.trim().toLowerCase()
    ) {
      return false;
    }
    if (ppFilter === 'UNASSIGNED_PP' && (t.assignedPpUid || t.assignedPpName)) return false;
    if (
      ppFilter !== 'ALL' &&
      ppFilter !== 'UNASSIGNED_PP' &&
      (t.assignedPpUid || '') !== ppFilter &&
      (t.assignedPpName || '') !== ppFilter
    ) {
      return false;
    }
    if (actionNeededOnly && !isProfileActionNeeded(t)) return false;
    if (!search.trim()) return true;
    const q = search.toLowerCase();
    return (
      t.fullName.toLowerCase().includes(q) ||
      t.studentId.toLowerCase().includes(q) ||
      t.myspikeId.toLowerCase().includes(q) ||
      t.batchNumber.toLowerCase().includes(q) ||
      (t.assignedPpName || '').toLowerCase().includes(q)
    );
  });

  const handleNricChange = (val: string) => {
    if (!editing) return;
    const g = inferGenderFromNric(val);
    const d = inferDobFromNric(val);
    setEditing({ ...editing, nricOrPassport: val, gender: g || editing.gender, dob: d || editing.dob });
  };

  const handleProgrammeChange = (code: string) => {
    if (!editing) return;
    const prog = programmes.find((p) => p.code === code);
    if (!prog) return;
    setEditing({
      ...editing,
      programmeCode: prog.code,
      programmeName: prog.name,
      nossCode: prog.nossCode,
      tahap: prog.tahap,
      classroomMonths: prog.classroomMonths,
      liMonths: prog.liMonths,
      industrialTrainingStart: addMonthsISO(editing.dateStart, prog.classroomMonths),
      projectedDateEnd: addMonthsISO(editing.dateStart, prog.classroomMonths + prog.liMonths),
      approvedPtpkAmount: editing.ptpkStatus === 'PTPK' ? prog.tuitionFee : 0,
      programmeNeedsReview: false,
      programmeReviewNote: '',
      balances: {
        ...editing.balances,
        registrationFee: editing.balances.registrationFee || regFeeDefault,
        uniformFee: prog.uniformFee,
        tuitionFee: prog.tuitionFee,
      },
    });
  };

  const handleDateStartChange = (newStart: string) => {
    if (!editing) return;
    setEditing({
      ...editing,
      dateStart: newStart,
      industrialTrainingStart: addMonthsISO(newStart, editing.classroomMonths),
      projectedDateEnd: addMonthsISO(newStart, editing.classroomMonths + editing.liMonths),
    });
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editing) return;
    if (editing.trainingStatus !== 'MIGRATION_STAGING') {
      const prog = programmes.find((p) => p.code === editing.programmeCode);
      const age = computeAge(editing.dob, editing.nricOrPassport);
      const minAge = prog?.minAge ?? 15;
      if (age > 0 && age < minAge) {
        setErr(`Entry Validation Failed: ${editing.programmeCode} requires minimum age >= ${minAge} (applicant age: ${age}).`);
        return;
      }
      if (prog?.requireNonOku && editing.okuStatus === 'YES') {
        setErr(`Entry Validation Failed: ${editing.programmeCode} (${editing.programmeName}) strictly requires Non-OKU eligibility.`);
        return;
      }
    }
    if (editing.okuStatus === 'YES' && !editing.okuDetails.trim()) {
      setErr('Please provide OKU condition disclosure details.');
      return;
    }

    const canCore = canEditSkmCore(currentUser.role) || isNewRecord;
    const shouldClearReview =
      canCore &&
      editing.programmeCode !== 'UNASSIGNED' &&
      (Boolean(editing.programmeNeedsReview) || Boolean(editing.programmeReviewNote));
    const payloadToSave: Omit<SkmTrainee, 'createdAt' | 'updatedAt'> = shouldClearReview
      ? { ...editing, programmeNeedsReview: false, programmeReviewNote: '' }
      : editing;

    setSaving(true);
    setErr('');
    try {
      if (isNewRecord) {
        await upsertSkmTrainee(payloadToSave, true);
      } else {
        const original = trainees.find((t) => t.id === payloadToSave.id);
        if (!original) {
          await upsertSkmTrainee(payloadToSave, false);
        } else {
          const changedFields: Record<string, unknown> = {};
          for (const [key, val] of Object.entries(payloadToSave)) {
            if (key === 'id' || key === 'createdAt' || key === 'updatedAt' || val === undefined) {
              continue;
            }
            const prevVal = (original as unknown as Record<string, unknown>)[key];
            if (JSON.stringify(val) !== JSON.stringify(prevVal)) {
              changedFields[key] =
                key === 'competencies' && Array.isArray(val) ? val.slice(0, 40) : val;
            }
          }
          await updateSkmTraineePartial(payloadToSave.id, changedFields);
        }
      }
      await logAuditAction({
        actorUid: currentUser.uid,
        actorEmail: currentUser.email,
        actorRole: currentUser.role,
        action: isNewRecord ? 'CREATE_SKM_TRAINEE' : 'UPDATE_SKM_TRAINEE',
        targetCollection: 'students_skm',
        targetId: payloadToSave.id,
        summary: `${isNewRecord ? 'Enrolled' : 'Updated'} ${payloadToSave.studentId} — ${payloadToSave.fullName} (${payloadToSave.programmeCode}, ${payloadToSave.batchNumber})`,
      });
      closeEditModal();
      setMsg(`Saved SKM trainee record for ${payloadToSave.fullName}.`);
      await onRefresh();
    } catch (error) {
      setErr(error instanceof Error ? error.message : 'Failed to save SKM trainee.');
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
    if (!next.race && data.race) {
      next.race = data.race;
      filled.push('Race');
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
    if (canEditSkmCore(currentUser.role) && !next.academicQual && data.academicQual) {
      next.academicQual = data.academicQual;
      filled.push('Academic Qualification');
    }

    if (filled.length > 0) {
      setEditing(next);
    }
    return filled;
  };

  const handleDelete = async (t: SkmTrainee) => {
    if (!canEditSkmCore(currentUser.role)) return;
    try {
      await deleteSkmTrainee(t.id);
      await logAuditAction({
        actorUid: currentUser.uid,
        actorEmail: currentUser.email,
        actorRole: currentUser.role,
        action: 'DELETE_SKM_TRAINEE',
        targetCollection: 'students_skm',
        targetId: t.id,
        summary: `Deleted ${t.studentId} (${t.fullName})`,
      });
      setMsg(`Deleted ${t.fullName}.`);
      await onRefresh();
    } catch (error) {
      setErr(error instanceof Error ? error.message : 'Delete failed.');
    }
  };

  const handleToggleSelectAll = (checked: boolean) => {
    setConfirmBulkDelete(false);
    if (checked) {
      setSelectedIds(filtered.map((t) => t.id));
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

  const getBulkEligibleTrainees = () => {
    const selectedTrainees = trainees.filter((t) => selectedIds.includes(t.id));
    return canEditSkmCore(currentUser.role)
      ? selectedTrainees
      : selectedTrainees.filter((t) => t.trainingStatus !== 'QUIT');
  };

  const handleBulkAssignSubmit = async () => {
    if (!canBulkManage || selectedIds.length === 0) return;
    if (bulkBatchLabel === '__KEEP__' && bulkPpUid === '__KEEP__') {
      setErr('Choose a target Batch and/or Assigned PP before applying.');
      return;
    }

    const selectedTrainees = trainees.filter((t) => selectedIds.includes(t.id));
    const eligible = getBulkEligibleTrainees();

    if (eligible.length === 0) {
      setErr('Selected trainees with QUIT status cannot be bulk updated by non-admin roles.');
      return;
    }

    const updates: { batchNumber?: string; assignedPpUid?: string; assignedPpName?: string } = {};
    if (bulkBatchLabel !== '__KEEP__') {
      updates.batchNumber = bulkBatchLabel.trim().slice(0, 60);
    }
    if (bulkPpUid === '') {
      updates.assignedPpUid = '';
      updates.assignedPpName = '';
    } else if (bulkPpUid !== '__KEEP__') {
      const ppUser = ppCandidates.find((u) => u.uid === bulkPpUid);
      updates.assignedPpUid = bulkPpUid.trim().slice(0, 128);
      updates.assignedPpName = (ppUser?.displayName || '').trim().slice(0, 160);
    }

    setApplyingBulk(true);
    setErr('');
    setMsg('');
    try {
      await bulkAssignSkmBatchAndPp(
        eligible.map((t) => t.id),
        updates
      );
      await logAuditAction({
        actorUid: currentUser.uid,
        actorEmail: currentUser.email,
        actorRole: currentUser.role,
        action: 'BULK_UPDATE_STUDENTS',
        targetCollection: 'students_skm',
        targetId: `${eligible.length}_TRAINEES`,
        summary: `Bulk assigned ${eligible.length} SKM trainee(s)${updates.batchNumber ? ` to ${updates.batchNumber}` : ''}${updates.assignedPpUid !== undefined ? ` (PP: ${updates.assignedPpName || 'Unassigned'})` : ''}`,
      });
      const skippedQuitCount = selectedTrainees.length - eligible.length;
      setSelectedIds([]);
      setBulkBatchLabel('__KEEP__');
      setBulkPpUid('__KEEP__');
      setMsg(
        `Updated ${eligible.length} SKM trainee(s)${skippedQuitCount > 0 ? ` (${skippedQuitCount} QUIT record(s) skipped)` : ''}.`
      );
      await onRefresh();
    } catch (error) {
      setErr(error instanceof Error ? error.message : 'Bulk assignment failed.');
    } finally {
      setApplyingBulk(false);
    }
  };

  const handleBulkStatusApply = async () => {
    if (!canBulkManage || selectedIds.length === 0) return;
    const selectedTrainees = trainees.filter((t) => selectedIds.includes(t.id));
    const eligible = getBulkEligibleTrainees();
    if (eligible.length === 0) {
      setErr('Selected trainees with QUIT status cannot be bulk updated by non-admin roles.');
      return;
    }
    setApplyingBulk(true);
    setErr('');
    setMsg('');
    try {
      await bulkUpdateSkmTrainees(
        eligible.map((t) => t.id),
        { trainingStatus: bulkStatus }
      );
      await logAuditAction({
        actorUid: currentUser.uid,
        actorEmail: currentUser.email,
        actorRole: currentUser.role,
        action: 'BULK_UPDATE_STUDENTS',
        targetCollection: 'students_skm',
        targetId: `${eligible.length}_TRAINEES`,
        summary: `Bulk updated trainingStatus to ${bulkStatus} for ${eligible.length} SKM trainee(s).`,
      });
      const skippedQuitCount = selectedTrainees.length - eligible.length;
      setMsg(
        `Updated status to ${bulkStatus} for ${eligible.length} SKM trainee(s)${skippedQuitCount > 0 ? ` (${skippedQuitCount} QUIT record(s) skipped)` : ''}.`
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
    const prog = programmes.find((p) => p.code === bulkProgrammeCode);
    if (!prog) return;
    const selectedTrainees = trainees.filter((t) => selectedIds.includes(t.id));
    const eligible = getBulkEligibleTrainees();
    if (eligible.length === 0) {
      setErr('Selected trainees with QUIT status cannot be bulk updated by non-admin roles.');
      return;
    }
    setApplyingBulk(true);
    setErr('');
    setMsg('');
    try {
      const eligibleIds = eligible.map((t) => t.id);
      await bulkUpdateSkmTrainees(eligibleIds, {
        programmeCode: String(prog.code || 'SKM').trim().slice(0, 60),
        programmeName: String(prog.name || prog.code || 'SKM Programme').trim().slice(0, 250),
        nossCode: String(prog.nossCode || '').trim().slice(0, 120),
        tahap: String(prog.tahap || '').trim().slice(0, 40),
        classroomMonths: Math.max(0, Math.min(60, Math.round(Number(prog.classroomMonths || 0)))),
        liMonths: Math.max(0, Math.min(36, Math.round(Number(prog.liMonths || 0)))),
        programmeNeedsReview: false,
        programmeReviewNote: '',
      });
      const skippedQuitCount = selectedTrainees.length - eligible.length;
      await logAuditAction({
        actorUid: currentUser.uid,
        actorEmail: currentUser.email,
        actorRole: currentUser.role,
        action: 'BULK_UPDATE_STUDENTS',
        targetCollection: 'students_skm',
        targetId: `${eligible.length}_TRAINEES`,
        summary: `Bulk mapped ${eligible.length} SKM trainee(s) to ${prog.code} (${prog.name})${skippedQuitCount > 0 ? ` (${skippedQuitCount} QUIT skipped)` : ''}.`,
      });
      setMsg(
        `Mapped ${eligible.length} SKM trainee(s) to ${prog.code} — ${prog.name}${skippedQuitCount > 0 ? ` (${skippedQuitCount} QUIT record(s) skipped)` : ''}.`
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

  const handleBulkDeleteConfirm = async () => {
    if (!canBulkDelete || selectedIds.length === 0) return;
    setApplyingBulk(true);
    setErr('');
    setMsg('');
    try {
      const count = selectedIds.length;
      await bulkDeleteSkmTrainees(selectedIds);
      await logAuditAction({
        actorUid: currentUser.uid,
        actorEmail: currentUser.email,
        actorRole: currentUser.role,
        action: 'BULK_DELETE_STUDENTS',
        targetCollection: 'students_skm',
        targetId: `${count}_TRAINEES`,
        summary: `Bulk deleted ${count} SKM trainee record(s).`,
      });
      setMsg(`Deleted ${count} SKM trainee record(s).`);
      setSelectedIds([]);
      setConfirmBulkDelete(false);
      await onRefresh();
    } catch (error) {
      setErr(error instanceof Error ? error.message : 'Bulk delete failed.');
    } finally {
      setApplyingBulk(false);
    }
  };

  const bulkTargetBatch =
    bulkBatchLabel !== '__KEEP__'
      ? skmBatches.find((b) => b.batchLabel === bulkBatchLabel)
      : undefined;
  const bulkTargetCurrentCount = bulkTargetBatch
    ? countBatchEnrolled(trainees, bulkTargetBatch.batchLabel)
    : 0;
  const bulkNewlyAddedCount = bulkTargetBatch
    ? selectedIds.filter((id) => {
        const tr = trainees.find((x) => x.id === id);
        return (
          tr &&
          tr.trainingStatus !== 'QUIT' &&
          tr.batchNumber.trim().toLowerCase() !== bulkTargetBatch.batchLabel.trim().toLowerCase()
        );
      }).length
    : 0;
  const bulkProjectedCount = bulkTargetCurrentCount + bulkNewlyAddedCount;
  const bulkQuotaExceeded = Boolean(
    bulkTargetBatch &&
      (bulkProjectedCount > bulkTargetBatch.quota ||
        (bulkTargetBatch.status === 'FULL' && bulkNewlyAddedCount > 0))
  );

  return (
    <div className="space-y-5">
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">SKM Trainee Registry (MySPIKE &amp; X+Y LI)</h1>
          <p className="text-sm text-slate-600 mt-0.5">
            Track JPK NOSS cohorts, seat quotas, Pegawai Penilai (PP) assignments, X+Y timelines, and MySPIKE exports.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-md">
            <button
              type="button"
              onClick={() => setActiveTab('TRAINEES')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded cursor-pointer ${
                activeTab === 'TRAINEES'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Users className="w-3.5 h-3.5" /> Trainee Registry ({trainees.length})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('BATCHES')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded cursor-pointer ${
                activeTab === 'BATCHES'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Layers className="w-3.5 h-3.5" /> Batch &amp; PP Cohorts ({skmBatches.length})
            </button>
          </div>
          <button
            type="button"
            disabled={refreshing}
            onClick={() => void handleManualRefresh()}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded hover:bg-slate-50 disabled:opacity-60 cursor-pointer whitespace-nowrap"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            {refreshing ? 'Refreshing...' : 'Refresh Records'}
          </button>
          {activeTab === 'TRAINEES' && (
            <button
              type="button"
              onClick={() => exportSkmMyspikeExcel(filtered)}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded hover:bg-slate-50 cursor-pointer whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" /> Export MySPIKE (.xlsx)
            </button>
          )}
        </div>
      </div>

      {activeTab === 'BATCHES' ? (
        <SkmBatchCohortsPanel
          currentUser={currentUser}
          skmBatches={skmBatches}
          trainees={trainees}
          programmes={programmes}
          ppCandidates={ppCandidates}
          canManageBatches={canManageBatchAndPp}
          onRefresh={onRefresh}
          onViewBatchTrainees={(label) => {
            setBatchFilter(label);
            setActiveTab('TRAINEES');
          }}
        />
      ) : (
        <>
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
                { id: 'ALL', label: `All (${trainees.length})` },
                { id: 'ACTIVE', label: `Active (${countActive})` },
                { id: 'STAGING', label: `Migration Staging (${countStaging})` },
                { id: 'COMPLETED', label: `Completed / Ended (${countCompleted})` },
                { id: 'QUIT_MIA', label: `Quit / MIA (${countQuitMia})` },
              ] as Array<{ id: SkmQuickTab; label: string }>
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

          <div className="flex flex-wrap items-center gap-2.5">
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
              <input
                type="text"
                placeholder="Search name, ID, MySPIKE, batch, PP..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="pl-9 pr-3 py-1.5 text-sm border border-slate-300 rounded bg-white w-64"
              />
            </div>
            <select value={yearFilter} onChange={(e) => setYearFilter(e.target.value)} className="px-3 py-1.5 text-xs border border-slate-300 rounded bg-white">
              <option value="ALL">All Intake Years</option>
              {years.map((y) => <option key={y} value={String(y)}>{y} Intake</option>)}
            </select>
            <select value={batchFilter} onChange={(e) => setBatchFilter(e.target.value)} className="px-3 py-1.5 text-xs border border-slate-300 rounded bg-white">
              <option value="ALL">All Batches</option>
              <option value="UNASSIGNED_BATCH">No Batch Label</option>
              {batchFilterOptions.map((label) => (
                <option key={label} value={label}>{label}</option>
              ))}
            </select>
            <select value={ppFilter} onChange={(e) => setPpFilter(e.target.value)} className="px-3 py-1.5 text-xs border border-slate-300 rounded bg-white">
              <option value="ALL">All Assigned PPs</option>
              <option value="UNASSIGNED_PP">Unassigned PP</option>
              {Array.from(ppFilterMap.entries()).map(([uid, label]) => (
                <option key={uid} value={uid}>{label}</option>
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
              <option value="ALL">All Training Statuses</option>
              {SKM_STATUS_OPTIONS.map((st) => <option key={st} value={st}>{st}</option>)}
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
                  Bulk Management — {selectedIds.length} SKM trainee(s) selected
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
                    onChange={(e) => setBulkStatus(e.target.value as SkmTrainingStatus)}
                    className="px-2 py-1 rounded bg-white border border-slate-300 text-xs"
                  >
                    {SKM_STATUS_OPTIONS.map((st) => (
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
                      <option key={p.code} value={p.code}>
                        {p.code} — {p.name}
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
                  <select
                    value={bulkBatchLabel}
                    onChange={(e) => {
                      const val = e.target.value;
                      setBulkBatchLabel(val);
                      const matched = skmBatches.find((b) => b.batchLabel === val);
                      if (matched) {
                        setBulkPpUid(matched.leadPpUid || '');
                      }
                    }}
                    className="px-2 py-1 rounded bg-white border border-slate-300 text-xs"
                  >
                    <option value="__KEEP__">Keep Current Batch</option>
                    {skmBatches.map((b) => {
                      const enrolled = countBatchEnrolled(trainees, b.batchLabel);
                      return (
                        <option key={b.id} value={b.batchLabel}>
                          {b.batchLabel} — {b.programmeCode} ({enrolled}/{b.quota})
                        </option>
                      );
                    })}
                  </select>

                  <select
                    value={bulkPpUid}
                    onChange={(e) => setBulkPpUid(e.target.value)}
                    className="px-2 py-1 rounded bg-white border border-slate-300 text-xs"
                  >
                    <option value="__KEEP__">Keep Current PP</option>
                    <option value="">-- Unassigned PP --</option>
                    {ppCandidates.map((u) => (
                      <option key={u.uid} value={u.uid}>
                        {u.displayName} ({u.role === 'PP' ? 'PP' : 'Coord'})
                      </option>
                    ))}
                  </select>

                  <button
                    type="button"
                    disabled={applyingBulk}
                    onClick={handleBulkAssignSubmit}
                    className="px-2.5 py-1 font-medium bg-slate-600 text-white rounded hover:bg-slate-500 disabled:opacity-60 cursor-pointer whitespace-nowrap"
                  >
                    Assign Batch / PP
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

              {bulkQuotaExceeded && bulkTargetBatch && (
                <div className="px-2.5 py-1.5 rounded bg-amber-500/20 border border-amber-400 text-[11px] text-amber-200 flex items-center gap-1.5">
                  <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                  <span>
                    Quota Warning: {bulkTargetBatch.batchLabel} currently has {bulkTargetCurrentCount}/{bulkTargetBatch.quota} seats filled. Adding {bulkNewlyAddedCount} trainee(s) brings it to {bulkProjectedCount}/{bulkTargetBatch.quota}.
                  </span>
                </div>
              )}
            </div>
          )}

          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-xs border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-left text-slate-600">
                    {canBulkManage && (
                      <th className="py-2.5 px-3 w-9">
                        <input
                          type="checkbox"
                          aria-label="Select all visible SKM trainees"
                          checked={filtered.length > 0 && filtered.every((t) => selectedIds.includes(t.id))}
                          onChange={(e) => handleToggleSelectAll(e.target.checked)}
                        />
                      </th>
                    )}
                    <th className="py-2.5 px-3">Trainee ID / MySPIKE</th>
                    <th className="py-2.5 px-3">Full Name &amp; NRIC</th>
                    <th className="py-2.5 px-3">Programme (NOSS)</th>
                    <th className="py-2.5 px-3">Batch &amp; Assigned PP</th>
                    <th className="py-2.5 px-3">X+Y Timeline &amp; Deferral</th>
                    <th className="py-2.5 px-3">Funding &amp; Status</th>
                    <th className="py-2.5 px-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((t) => {
                    const missingFields = getMissingProfileFields(t);
                    const isSelected = selectedIds.includes(t.id);
                    return (
                    <tr key={t.id} className={`border-b border-slate-100 hover:bg-slate-50 ${isSelected ? 'bg-blue-50/40' : ''}`}>
                      {canBulkManage && (
                        <td className="py-2.5 px-3">
                          <input
                            type="checkbox"
                            aria-label={`Select ${t.fullName}`}
                            checked={isSelected}
                            onChange={(e) => handleToggleSelectOne(t.id, e.target.checked)}
                          />
                        </td>
                      )}
                      <td className="py-2.5 px-3">
                        <div className="font-mono font-semibold text-slate-900">{t.studentId}</div>
                        <div className={`text-[11px] font-mono ${t.myspikeStatus === 'REGISTERED' ? 'text-emerald-700' : 'text-amber-700'}`}>
                          {t.myspikeStatus === 'REGISTERED' ? t.myspikeId : 'UNREGISTERED'}
                        </div>
                      </td>
                      <td className="py-2.5 px-3">
                        <div className="font-medium text-slate-900">{t.fullName}</div>
                        <div className="text-[11px] font-mono text-slate-500">{t.nricOrPassport} · {t.gender}</div>
                        {(t.programmeNeedsReview || missingFields.length > 0) && (
                          <div className="mt-1 flex flex-wrap gap-1">
                            {t.programmeNeedsReview && (
                              <span
                                title={t.programmeReviewNote || 'Programme requires verification'}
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
                        <div className={`font-semibold ${t.programmeCode === 'UNASSIGNED' ? 'text-amber-800' : 'text-slate-900'}`} title={t.programmeReviewNote || t.programmeName}>
                          {t.programmeCode} · Tahap {t.tahap}
                        </div>
                        <div className="text-[11px] font-mono text-slate-500 truncate max-w-[180px]">{t.nossCode}</div>
                      </td>
                      <td className="py-2.5 px-3">
                        <div className="font-medium text-slate-900">
                          {t.batchNumber || '-'} <span className="text-slate-400">· {t.intakeYear}</span>
                        </div>
                        <div className={`text-[11px] ${t.assignedPpName ? 'text-slate-600' : 'text-amber-700'}`}>
                          PP: {t.assignedPpName || 'Unassigned'}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 font-mono text-[11px]">
                        <div className="text-slate-700">LI: {t.industrialTrainingStart || '-'}</div>
                        <div className="text-slate-500">End: {t.projectedDateEnd || '-'}</div>
                        {t.deferredFinalExamDate && (
                          <div className="text-amber-700">Exam Def: {t.deferredFinalExamDate}</div>
                        )}
                      </td>
                      <td className="py-2.5 px-3">
                        <div className="font-medium text-slate-900">{t.ptpkStatus} · {formatRM(t.balances.tuitionFee)}</div>
                        {t.trainingStatus === 'MIGRATION_STAGING' ? (
                          <span className="mt-0.5 inline-flex items-center px-1.5 py-0.5 rounded bg-slate-100 border border-amber-300 text-[10px] font-semibold text-amber-900">
                            STAGING (INACTIVE)
                          </span>
                        ) : (
                          <div className={`text-[11px] font-medium ${t.trainingStatus === 'MIA' || t.trainingStatus === 'QUIT' ? 'text-rose-700' : t.trainingStatus === 'COMPLETE' ? 'text-emerald-700' : 'text-slate-600'}`}>
                            {t.trainingStatus}
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => onOpenDocument('SKM', t.id, 'OFFER_LETTER_SKM')}
                            className="px-2 py-1 text-[11px] font-medium text-slate-700 border border-slate-300 rounded hover:bg-slate-100 cursor-pointer inline-flex items-center gap-1"
                          >
                            <Printer className="w-3 h-3" /> Docs
                          </button>
                          {(canEditSkmIntakeOrContact(currentUser.role) || canEditSkmCoordinatorFields(currentUser.role)) && (
                            <button
                              type="button"
                              onClick={() => void openEditTrainee(t)}
                              className="px-2 py-1 text-[11px] font-medium text-blue-700 border border-blue-200 rounded hover:bg-blue-50 cursor-pointer inline-flex items-center gap-1"
                            >
                              <Edit3 className="w-3 h-3" /> Edit
                            </button>
                          )}
                          {canEditSkmCore(currentUser.role) && (
                            <button
                              type="button"
                              onClick={() => handleDelete(t)}
                              className="p-1 text-rose-600 hover:bg-rose-50 rounded cursor-pointer"
                              title="Delete Trainee"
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
                        No SKM trainee records found. Use &ldquo;Student Registration&rdquo; to enroll trainees or Master Admin&apos;s &ldquo;Load Demo GIS Data&rdquo;.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}

      {/* Modal with Departmental Field Separation & Section I Vault */}
      {editing && (() => {
        const canCore = canEditSkmCore(currentUser.role) || isNewRecord;
        const canDemographicsContact =
          ['MASTER_ADMIN', 'SKM_ADMIN', 'FRONT_OFFICE'].includes(currentUser.role) || isNewRecord;
        const canPlacement = canManageSkmPlacementAndNoss(currentUser.role) || isNewRecord;
        const canLoan = canManageLoanDetails(currentUser.role, 'SKM') || isNewRecord;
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
                    {isNewRecord ? 'New SKM Trainee Intake' : `Edit SKM Trainee — ${editing.studentId}`}
                  </h2>
                  <p className="text-[11px] text-slate-500">
                    Departmental permissions active: Front Office (Contact/Guardian/Section I Docs), SKM Coordinator (MySPIKE/Batch/LI Host), SKM Admin (Core &amp; PTPK Loan).
                  </p>
                </div>
                <button type="button" onClick={closeEditModal} className="text-xs text-slate-500 hover:text-slate-900 cursor-pointer">
                  Close
                </button>
              </div>

              {err && <div className="p-2.5 bg-rose-50 border border-rose-200 rounded text-xs text-rose-900">{err}</div>}

              {/* Identity & Demographics / Contact */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Student ID</label>
                  <input required disabled={!canCore} value={editing.studentId} onChange={(e) => setEditing({ ...editing, studentId: e.target.value })} className={`w-full px-2.5 py-1.5 border border-slate-300 rounded font-mono ${lockedClass}`} />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">NRIC / Passport</label>
                  <input required disabled={!canCore} value={editing.nricOrPassport} onChange={(e) => handleNricChange(e.target.value)} className={`w-full px-2.5 py-1.5 border border-slate-300 rounded font-mono ${lockedClass}`} />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Gender</label>
                  <select disabled={!canDemographicsContact} value={editing.gender} onChange={(e) => setEditing({ ...editing, gender: e.target.value as 'MALE' | 'FEMALE' })} className={`w-full px-2.5 py-1.5 border border-slate-300 rounded bg-white ${lockedClass}`}>
                    <option value="MALE">MALE</option>
                    <option value="FEMALE">FEMALE</option>
                  </select>
                </div>
                <div className="sm:col-span-2">
                  <label className="block font-medium text-slate-700 mb-1">Full Name</label>
                  <input required disabled={!canDemographicsContact} value={editing.fullName} onChange={(e) => setEditing({ ...editing, fullName: e.target.value.toUpperCase() })} className={`w-full px-2.5 py-1.5 border border-slate-300 rounded ${lockedClass}`} />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Date of Birth (Age: {computeAge(editing.dob, editing.nricOrPassport) || '-'})</label>
                  <input type="date" disabled={!canDemographicsContact} value={editing.dob} onChange={(e) => setEditing({ ...editing, dob: e.target.value })} className={`w-full px-2.5 py-1.5 border border-slate-300 rounded font-mono ${lockedClass}`} />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Race</label>
                  <input disabled={!canDemographicsContact} value={editing.race} onChange={(e) => setEditing({ ...editing, race: e.target.value })} className={`w-full px-2.5 py-1.5 border border-slate-300 rounded ${lockedClass}`} />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Phone</label>
                  <input disabled={!canDemographicsContact} value={editing.phone} onChange={(e) => setEditing({ ...editing, phone: e.target.value })} className={`w-full px-2.5 py-1.5 border border-slate-300 rounded font-mono ${lockedClass}`} />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Email</label>
                  <input type="email" disabled={!canDemographicsContact} value={editing.email} onChange={(e) => setEditing({ ...editing, email: e.target.value })} className={`w-full px-2.5 py-1.5 border border-slate-300 rounded ${lockedClass}`} />
                </div>
                <div className="sm:col-span-2">
                  <label className="block font-medium text-slate-700 mb-1">Home Address</label>
                  <input disabled={!canDemographicsContact} value={editing.homeAddress} onChange={(e) => setEditing({ ...editing, homeAddress: e.target.value })} className={`w-full px-2.5 py-1.5 border border-slate-300 rounded ${lockedClass}`} />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Hostel Status</label>
                  <select disabled={!canDemographicsContact} value={editing.hostel.status} onChange={(e) => setEditing({ ...editing, hostel: { ...editing.hostel, status: e.target.value as HostelInfo['status'] } })} className={`w-full px-2.5 py-1.5 border border-slate-300 rounded bg-white ${lockedClass}`}>
                    <option value="OWN_ACCOMMODATION">Own Accommodation</option>
                    <option value="IN_HOSTEL">GIS Hostel</option>
                    <option value="CHECKED_OUT">Checked Out</option>
                  </select>
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">OKU Status</label>
                  <select disabled={!canCore} value={editing.okuStatus} onChange={(e) => setEditing({ ...editing, okuStatus: e.target.value as 'NO' | 'YES' })} className={`w-full px-2.5 py-1.5 border border-slate-300 rounded bg-white ${lockedClass}`}>
                    <option value="NO">NO (Non-OKU)</option>
                    <option value="YES">YES (Disclose Condition)</option>
                  </select>
                </div>
                <div className="sm:col-span-2">
                  <label className="block font-medium text-slate-700 mb-1">OKU Condition Details</label>
                  <input disabled={!canCore} value={editing.okuDetails} onChange={(e) => setEditing({ ...editing, okuDetails: e.target.value })} placeholder="Required if OKU = YES" className={`w-full px-2.5 py-1.5 border border-slate-300 rounded ${lockedClass}`} />
                </div>
              </div>

              {/* SKM Placement, MySPIKE & X+Y Timeline (SKM Coordinator / Admin) */}
              <div className="border-t border-slate-200 pt-4 space-y-2">
                <div className="text-xs font-semibold text-slate-800">
                  MySPIKE, Batch, LI Host Company &amp; Training Status {!canPlacement && <span className="font-normal text-slate-500">(SKM Coordinator / Admin Only)</span>}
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
                  <div className="sm:col-span-2">
                    <label className="block font-medium text-slate-700 mb-1">SKM Programme</label>
                    <select disabled={!canCore} value={editing.programmeCode} onChange={(e) => handleProgrammeChange(e.target.value)} className={`w-full px-2.5 py-1.5 border border-slate-300 rounded bg-white ${lockedClass}`}>
                      {editing.programmeCode === 'UNASSIGNED' && (
                        <option value="UNASSIGNED" disabled>UNASSIGNED — Select Verified Programme</option>
                      )}
                      {editing.programmeCode !== 'UNASSIGNED' &&
                        !programmes.some((p) => p.code === editing.programmeCode) && (
                          <option value={editing.programmeCode} disabled>
                            {editing.programmeCode} — {editing.programmeName} (Legacy / Unmapped)
                          </option>
                        )}
                      {programmes.map((p) => (
                        <option key={p.code} value={p.code}>
                          {p.code} — {p.name} ({p.classroomMonths}+{p.liMonths} mos){p.isLegacy ? ' (Legacy / Closed)' : ''}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="sm:col-span-3 grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <div className="flex items-center justify-between mb-1">
                        <label className="block font-medium text-slate-700">Cohort Batch</label>
                        {canPlacement && skmBatches.length > 0 && (
                          <button
                            type="button"
                            onClick={() => setCustomBatchMode((prev) => !prev)}
                            className="text-[11px] text-blue-700 hover:underline cursor-pointer"
                          >
                            {customBatchMode ? 'Use Configured Batch' : 'Enter Custom Batch'}
                          </button>
                        )}
                      </div>
                      {!customBatchMode && skmBatches.length > 0 ? (
                        <select
                          disabled={!canPlacement}
                          value={editing.batchNumber}
                          onChange={(e) => {
                            const val = e.target.value;
                            const chosen = skmBatches.find((b) => b.batchLabel === val);
                            if (chosen) {
                              setEditing({
                                ...editing,
                                batchNumber: chosen.batchLabel,
                                assignedPpUid: chosen.leadPpUid || editing.assignedPpUid || '',
                                assignedPpName: chosen.leadPpName || editing.assignedPpName || '',
                              });
                            } else {
                              setEditing({ ...editing, batchNumber: val });
                            }
                          }}
                          className={`w-full px-2.5 py-1.5 border border-slate-300 rounded bg-white ${lockedClass}`}
                        >
                          <option value="">-- Select Cohort Batch --</option>
                          {editing.batchNumber &&
                            !skmBatches.some(
                              (b) => b.batchLabel.toLowerCase() === editing.batchNumber.trim().toLowerCase()
                            ) && (
                              <option value={editing.batchNumber}>
                                {editing.batchNumber} (Legacy Label)
                              </option>
                            )}
                          {skmBatches.map((b) => {
                            const enrolled = countBatchEnrolled(trainees, b.batchLabel, editing.id);
                            return (
                              <option key={b.id} value={b.batchLabel}>
                                {b.batchLabel} — {b.programmeCode} · {b.leadPpName || 'No PP'} ({enrolled}/{b.quota} seats)
                              </option>
                            );
                          })}
                        </select>
                      ) : (
                        <input
                          disabled={!canPlacement}
                          value={editing.batchNumber}
                          onChange={(e) => setEditing({ ...editing, batchNumber: e.target.value })}
                          placeholder="e.g. Batch 1 or 7th Batch"
                          className={`w-full px-2.5 py-1.5 border border-slate-300 rounded ${lockedClass}`}
                        />
                      )}
                      {(() => {
                        const matchedBatch = skmBatches.find(
                          (b) => b.batchLabel.trim().toLowerCase() === editing.batchNumber.trim().toLowerCase()
                        );
                        if (!matchedBatch) return null;
                        const otherEnrolled = countBatchEnrolled(trainees, matchedBatch.batchLabel, editing.id);
                        if (otherEnrolled >= matchedBatch.quota || matchedBatch.status === 'FULL') {
                          return (
                            <p className="mt-1 text-[11px] text-rose-700 font-medium">
                              Quota Warning: {matchedBatch.batchLabel} is at/above capacity ({otherEnrolled}/{matchedBatch.quota} seats).
                            </p>
                          );
                        }
                        return null;
                      })()}
                    </div>

                    <div>
                      <label className="block font-medium text-slate-700 mb-1">
                        Assigned PP (Pegawai Penilai)
                      </label>
                      <select
                        disabled={!canPlacement}
                        value={editing.assignedPpUid || ''}
                        onChange={(e) => {
                          const uid = e.target.value;
                          const found = ppCandidates.find((u) => u.uid === uid);
                          setEditing({
                            ...editing,
                            assignedPpUid: uid,
                            assignedPpName: found?.displayName || '',
                          });
                        }}
                        className={`w-full px-2.5 py-1.5 border border-slate-300 rounded bg-white ${lockedClass}`}
                      >
                        <option value="">-- Unassigned --</option>
                        {editing.assignedPpUid &&
                          !ppCandidates.some((u) => u.uid === editing.assignedPpUid) && (
                            <option value={editing.assignedPpUid}>
                              {editing.assignedPpName || editing.assignedPpUid}
                            </option>
                          )}
                        {ppCandidates.map((u) => (
                          <option key={u.uid} value={u.uid}>
                            {u.displayName} ({u.role === 'PP' ? 'PP' : 'SKM Coord'})
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">MySPIKE Status</label>
                    <select disabled={!canPlacement} value={editing.myspikeStatus} onChange={(e) => setEditing({ ...editing, myspikeStatus: e.target.value as 'REGISTERED' | 'UNREGISTERED' })} className={`w-full px-2.5 py-1.5 border border-slate-300 rounded bg-white ${lockedClass}`}>
                      <option value="REGISTERED">REGISTERED</option>
                      <option value="UNREGISTERED">UNREGISTERED</option>
                    </select>
                  </div>
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">MySPIKE ID</label>
                    <input disabled={!canPlacement} value={editing.myspikeId} onChange={(e) => setEditing({ ...editing, myspikeId: e.target.value })} className={`w-full px-2.5 py-1.5 border border-slate-300 rounded font-mono ${lockedClass}`} />
                  </div>
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">Training Status</label>
                    <select disabled={!canPlacement} value={editing.trainingStatus} onChange={(e) => setEditing({ ...editing, trainingStatus: e.target.value as SkmTrainingStatus })} className={`w-full px-2.5 py-1.5 border border-slate-300 rounded bg-white ${lockedClass}`}>
                      {SKM_STATUS_OPTIONS.map((st) => <option key={st} value={st}>{st}</option>)}
                    </select>
                  </div>
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">Date Start (Auto computes X+Y)</label>
                    <input type="date" disabled={!canCore} value={editing.dateStart} onChange={(e) => handleDateStartChange(e.target.value)} className={`w-full px-2.5 py-1.5 border border-slate-300 rounded font-mono ${lockedClass}`} />
                  </div>
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">LI Start (+{editing.classroomMonths} mos)</label>
                    <input type="date" disabled={!canPlacement} value={editing.industrialTrainingStart} onChange={(e) => setEditing({ ...editing, industrialTrainingStart: e.target.value })} className={`w-full px-2.5 py-1.5 border border-slate-300 rounded font-mono bg-slate-50 ${lockedClass}`} />
                  </div>
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">Projected Date End (+{editing.classroomMonths + editing.liMonths} mos)</label>
                    <input type="date" disabled={!canPlacement} value={editing.projectedDateEnd} onChange={(e) => setEditing({ ...editing, projectedDateEnd: e.target.value })} className={`w-full px-2.5 py-1.5 border border-slate-300 rounded font-mono bg-slate-50 ${lockedClass}`} />
                  </div>
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">Final Exam Deferral Date (JPK)</label>
                    <input type="date" disabled={!canPlacement} value={editing.deferredFinalExamDate} onChange={(e) => setEditing({ ...editing, deferredFinalExamDate: e.target.value })} className={`w-full px-2.5 py-1.5 border border-slate-300 rounded font-mono ${lockedClass}`} />
                  </div>
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">LI Host Company Name</label>
                    <input disabled={!canPlacement} value={editing.hostCompany.name} onChange={(e) => setEditing({ ...editing, hostCompany: { ...editing.hostCompany, name: e.target.value } })} className={`w-full px-2.5 py-1.5 border border-slate-300 rounded ${lockedClass}`} />
                  </div>
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">Host Supervisor</label>
                    <input disabled={!canPlacement} value={editing.hostCompany.supervisor} onChange={(e) => setEditing({ ...editing, hostCompany: { ...editing.hostCompany, supervisor: e.target.value } })} className={`w-full px-2.5 py-1.5 border border-slate-300 rounded ${lockedClass}`} />
                  </div>
                </div>
              </div>

              {/* PTPK Loan Unit */}
              <div className="border-t border-slate-200 pt-4 space-y-2">
                <div className="text-xs font-semibold text-slate-800">
                  PTPK Loan &amp; Funding {!canLoan && <span className="font-normal text-slate-500">(Loan / SKM Admin Only)</span>}
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">Funding (PTPK / CASH)</label>
                    <select disabled={!canLoan} value={editing.ptpkStatus} onChange={(e) => setEditing({ ...editing, ptpkStatus: e.target.value as 'PTPK' | 'CASH' })} className={`w-full px-2.5 py-1.5 border border-slate-300 rounded bg-white ${lockedClass}`}>
                      <option value="PTPK">PTPK Loan</option>
                      <option value="CASH">Cash / Self-Finance</option>
                    </select>
                  </div>
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">Approved PTPK Amount (RM)</label>
                    <input type="number" min={0} disabled={!canLoan} value={editing.approvedPtpkAmount} onChange={(e) => setEditing({ ...editing, approvedPtpkAmount: Number(e.target.value) })} className={`w-full px-2.5 py-1.5 border border-slate-300 rounded font-mono ${lockedClass}`} />
                  </div>
                </div>
              </div>

              {/* Guardian Details */}
              <div className="border-t border-slate-200 pt-4 grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Guardian Name</label>
                  <input disabled={!canDemographicsContact} value={editing.guardian.name} onChange={(e) => setEditing({ ...editing, guardian: { ...editing.guardian, name: e.target.value.toUpperCase() } })} className={`w-full px-2.5 py-1.5 border border-slate-300 rounded ${lockedClass}`} />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Guardian NRIC</label>
                  <input disabled={!canDemographicsContact} value={editing.guardian.nric} onChange={(e) => setEditing({ ...editing, guardian: { ...editing.guardian, nric: e.target.value } })} className={`w-full px-2.5 py-1.5 border border-slate-300 rounded font-mono ${lockedClass}`} />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Guardian Phone</label>
                  <input disabled={!canDemographicsContact} value={editing.guardian.phone} onChange={(e) => setEditing({ ...editing, guardian: { ...editing.guardian, phone: e.target.value } })} className={`w-full px-2.5 py-1.5 border border-slate-300 rounded font-mono ${lockedClass}`} />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Relationship</label>
                  <input disabled={!canDemographicsContact} value={editing.guardian.relationship} onChange={(e) => setEditing({ ...editing, guardian: { ...editing.guardian, relationship: e.target.value } })} className={`w-full px-2.5 py-1.5 border border-slate-300 rounded ${lockedClass}`} />
                </div>
                <div className="sm:col-span-2">
                  <label className="block font-medium text-slate-700 mb-1">Guardian Address</label>
                  <input disabled={!canDemographicsContact} value={editing.guardian.address} onChange={(e) => setEditing({ ...editing, guardian: { ...editing.guardian, address: e.target.value } })} className={`w-full px-2.5 py-1.5 border border-slate-300 rounded ${lockedClass}`} />
                </div>
              </div>

              {/* Section I Document Checklist & Digital File Vault */}
              <SectionOneVaultPanel
                studentDocId={editing.id}
                track="SKM"
                checklist={createDefaultDocumentChecklist(editing.documentChecklist)}
                actorEmail={currentUser.email}
                canEdit={canDocs}
                canFillProfileFields={canDemographicsContact}
                studentName={editing.fullName}
                studentId={editing.studentId}
                nricOrPassport={editing.nricOrPassport}
                programmeLabel={`${editing.programmeCode} - ${editing.programmeName}`}
                intakeLabel={`${editing.intakeYear} (${editing.batchNumber})`}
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
                  {saving ? 'Saving...' : 'Save SKM Trainee'}
                </button>
              </div>
            </form>
          </div>
        );
      })()}
    </div>
  );
};
