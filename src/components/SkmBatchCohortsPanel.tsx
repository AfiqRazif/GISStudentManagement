import React, { useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Edit3,
  Layers,
  Plus,
  Trash2,
  UserCheck,
  Users,
} from 'lucide-react';
import { deleteSkmBatch, logAuditAction, upsertSkmBatch } from '../services/firestoreService';
import {
  SkmCohortBatch,
  SkmCohortBatchStatus,
  SkmProgrammeRule,
  SkmTrainee,
  UserAccount,
} from '../types/gis';

interface SkmBatchCohortsPanelProps {
  currentUser: UserAccount;
  skmBatches: SkmCohortBatch[];
  trainees: SkmTrainee[];
  programmes: SkmProgrammeRule[];
  ppCandidates: UserAccount[];
  canManageBatches: boolean;
  onRefresh: () => Promise<void>;
  onViewBatchTrainees: (batchLabel: string) => void;
}

const BATCH_STATUS_OPTIONS: SkmCohortBatchStatus[] = [
  'OPEN',
  'FULL',
  'IN_PROGRESS',
  'COMPLETED',
];

function getNextBatchNumber(batches: SkmCohortBatch[]): number {
  if (batches.length === 0) return 1;
  return Math.max(...batches.map((b) => b.batchNumber || 0)) + 1;
}

export function countBatchEnrolled(
  trainees: SkmTrainee[],
  batchLabel: string,
  excludeTraineeId?: string
): number {
  const norm = batchLabel.trim().toLowerCase();
  if (!norm) return 0;
  return trainees.filter(
    (t) =>
      t.id !== excludeTraineeId &&
      t.trainingStatus !== 'QUIT' &&
      t.trainingStatus !== 'MIGRATION_STAGING' &&
      t.batchNumber.trim().toLowerCase() === norm
  ).length;
}

export const SkmBatchCohortsPanel: React.FC<SkmBatchCohortsPanelProps> = ({
  currentUser,
  skmBatches,
  trainees,
  programmes,
  ppCandidates,
  canManageBatches,
  onRefresh,
  onViewBatchTrainees,
}) => {
  const [editingBatch, setEditingBatch] = useState<Omit<SkmCohortBatch, 'createdAt' | 'updatedAt'> | null>(null);
  const [isNewBatch, setIsNewBatch] = useState(false);
  const [saving, setSaving] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  const openCreateModal = () => {
    const nextNum = getNextBatchNumber(skmBatches);
    const defaultProg = programmes[0];
    const defaultPp = ppCandidates[0];
    setIsNewBatch(true);
    setErr('');
    setEditingBatch({
      id: `batch_${nextNum}_${Date.now().toString(36)}`,
      batchNumber: nextNum,
      batchLabel: `Batch ${nextNum}`,
      programmeCode: defaultProg?.code || 'S1',
      programmeName: defaultProg?.name || '',
      intakeYear: new Date().getFullYear(),
      quota: 25,
      leadPpUid: defaultPp?.uid || '',
      leadPpName: defaultPp?.displayName || '',
      coInstructors: [],
      status: 'OPEN',
      createdBy: currentUser.uid,
    });
  };

  const openEditModal = (batch: SkmCohortBatch) => {
    setIsNewBatch(false);
    setErr('');
    setEditingBatch({
      id: batch.id,
      batchNumber: batch.batchNumber,
      batchLabel: batch.batchLabel,
      programmeCode: batch.programmeCode,
      programmeName: batch.programmeName,
      intakeYear: batch.intakeYear,
      quota: batch.quota,
      leadPpUid: batch.leadPpUid,
      leadPpName: batch.leadPpName,
      coInstructors: batch.coInstructors ? [...batch.coInstructors] : [],
      status: batch.status,
      createdBy: batch.createdBy,
    });
  };

  const handleSaveBatch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingBatch) return;
    if (!editingBatch.batchLabel.trim()) {
      setErr('Batch Label is required (e.g. Batch 1).');
      return;
    }
    if (editingBatch.quota < 1 || editingBatch.quota > 500) {
      setErr('Cohort Quota must be between 1 and 500 seats.');
      return;
    }

    const duplicateLabel = skmBatches.some(
      (b) =>
        b.id !== editingBatch.id &&
        b.batchLabel.trim().toLowerCase() === editingBatch.batchLabel.trim().toLowerCase()
    );
    if (duplicateLabel) {
      setErr(`Batch label "${editingBatch.batchLabel.trim()}" already exists.`);
      return;
    }

    const cleanBatch: Omit<SkmCohortBatch, 'createdAt' | 'updatedAt'> = {
      ...editingBatch,
      batchLabel: editingBatch.batchLabel.trim(),
      coInstructors: editingBatch.coInstructors.filter((c) => c.uid !== editingBatch.leadPpUid),
    };

    setSaving(true);
    setErr('');
    try {
      await upsertSkmBatch(cleanBatch, isNewBatch);
      await logAuditAction({
        actorUid: currentUser.uid,
        actorEmail: currentUser.email,
        actorRole: currentUser.role,
        action: isNewBatch ? 'CREATE_SKM_BATCH' : 'UPDATE_SKM_BATCH',
        targetCollection: 'skm_batches',
        targetId: cleanBatch.id,
        summary: `${isNewBatch ? 'Created' : 'Updated'} ${cleanBatch.batchLabel} (${cleanBatch.programmeCode}, quota ${cleanBatch.quota}, Lead PP: ${cleanBatch.leadPpName || 'Unassigned'})`,
      });
      setEditingBatch(null);
      setMsg(`Saved cohort ${cleanBatch.batchLabel} (${cleanBatch.programmeCode}).`);
      await onRefresh();
    } catch (error) {
      setErr(error instanceof Error ? error.message : 'Failed to save SKM cohort batch.');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteBatch = async (batch: SkmCohortBatch) => {
    if (!canManageBatches) return;
    setErr('');
    try {
      await deleteSkmBatch(batch.id);
      await logAuditAction({
        actorUid: currentUser.uid,
        actorEmail: currentUser.email,
        actorRole: currentUser.role,
        action: 'DELETE_SKM_BATCH',
        targetCollection: 'skm_batches',
        targetId: batch.id,
        summary: `Deleted SKM cohort ${batch.batchLabel} (${batch.programmeCode})`,
      });
      setConfirmDeleteId(null);
      setMsg(`Deleted cohort ${batch.batchLabel}.`);
      await onRefresh();
    } catch (error) {
      setErr(error instanceof Error ? error.message : 'Failed to delete batch.');
    }
  };

  const totalQuota = skmBatches.reduce((sum, b) => sum + (b.quota || 0), 0);
  const totalAssigned = skmBatches.reduce(
    (sum, b) => sum + countBatchEnrolled(trainees, b.batchLabel),
    0
  );

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 bg-white border border-slate-200 rounded-lg p-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
            <Layers className="w-4 h-4 text-slate-700" />
            <span>SKM Cohort Batches, Quota Governance &amp; PP Assignment</span>
          </div>
          <p className="text-xs text-slate-600">
            Configure numbered cohorts (Batch 1, Batch 2, ...), enforce intake seat quotas (default 25), and assign Lead Pegawai Penilai (PP) &amp; co-instructors.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3 shrink-0">
          <div className="text-xs font-mono text-slate-600 bg-slate-50 border border-slate-200 rounded px-3 py-1.5">
            {skmBatches.length} Cohorts · {totalAssigned} / {totalQuota} Seats Filled
          </div>
          {canManageBatches && (
            <button
              type="button"
              onClick={openCreateModal}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-slate-900 rounded hover:bg-slate-800 cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" /> Create Batch Cohort
            </button>
          )}
        </div>
      </div>

      {ppCandidates.length === 0 && (
        <div className="p-3 bg-amber-50 border border-amber-200 rounded flex items-center gap-2 text-xs text-amber-900">
          <AlertCircle className="w-4 h-4 text-amber-600 shrink-0" />
          <span>
            No active staff with role <strong>Pegawai Penilai (PP)</strong> or <strong>SKM Coordinator</strong> found yet. Assign PP roles under Admin Settings &gt; User &amp; Role Management to populate PP selectors.
          </span>
        </div>
      )}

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

      {skmBatches.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-lg p-10 text-center space-y-3">
          <Layers className="w-8 h-8 text-slate-400 mx-auto" />
          <div className="text-sm font-medium text-slate-900">No SKM Cohort Batches Configured Yet</div>
          <p className="text-xs text-slate-500 max-w-md mx-auto">
            Create Batch 1, Batch 2, and subsequent cohorts to govern seat quotas and automatically assign Lead Pegawai Penilai (PP) instructors during registration or bulk migration.
          </p>
          {canManageBatches && (
            <button
              type="button"
              onClick={openCreateModal}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-slate-900 rounded hover:bg-slate-800 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" /> Create Batch 1
            </button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {skmBatches.map((b) => {
            const enrolled = countBatchEnrolled(trainees, b.batchLabel);
            const quota = Math.max(1, b.quota || 25);
            const ratio = enrolled / quota;
            const pct = Math.min(100, Math.round(ratio * 100));
            const isFull = enrolled >= quota || b.status === 'FULL';
            const isNearFull = !isFull && ratio >= 0.9;

            const barColor = isFull
              ? 'bg-rose-600'
              : isNearFull
                ? 'bg-amber-500'
                : 'bg-emerald-600';
            const countTextColor = isFull
              ? 'text-rose-700'
              : isNearFull
                ? 'text-amber-700'
                : 'text-slate-900';

            const statusClasses: Record<SkmCohortBatchStatus, string> = {
              OPEN: 'bg-emerald-50 border-emerald-200 text-emerald-800',
              FULL: 'bg-rose-50 border-rose-200 text-rose-800',
              IN_PROGRESS: 'bg-blue-50 border-blue-200 text-blue-800',
              COMPLETED: 'bg-slate-100 border-slate-200 text-slate-700',
            };

            return (
              <div
                key={b.id}
                className="bg-white border border-slate-200 rounded-lg p-4 flex flex-col justify-between gap-4"
              >
                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-semibold text-slate-900">{b.batchLabel}</span>
                        <span className="text-[11px] font-mono text-slate-500">#{b.batchNumber}</span>
                      </div>
                      <div className="text-xs font-medium text-slate-700 mt-0.5">
                        {b.programmeCode} — {b.programmeName}
                      </div>
                      <div className="text-[11px] text-slate-500 font-mono">
                        Intake Year: {b.intakeYear}
                      </div>
                    </div>
                    <span
                      className={`px-2 py-0.5 text-[10px] font-semibold rounded border shrink-0 ${statusClasses[b.status]}`}
                    >
                      {b.status}
                    </span>
                  </div>

                  {/* Live Capacity Bar */}
                  <div className="space-y-1.5 bg-slate-50 border border-slate-200 rounded p-2.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-slate-600 font-medium">Seat Capacity</span>
                      <span className={`font-mono font-semibold tabular-nums ${countTextColor}`}>
                        {enrolled} / {quota} ({pct}%)
                        {isFull ? ' · FULL' : isNearFull ? ' · Near Quota' : ''}
                      </span>
                    </div>
                    <div className="w-full h-2 bg-slate-200 rounded-full overflow-hidden">
                      <div
                        className={`h-full transition-all duration-300 ${barColor}`}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>

                  {/* Assigned PP Instructors */}
                  <div className="space-y-1 text-xs border-t border-slate-100 pt-2.5">
                    <div className="flex items-center gap-1.5 text-slate-700">
                      <UserCheck className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                      <span className="font-medium">Lead PP:</span>
                      <span className={b.leadPpName ? 'text-slate-900 font-semibold' : 'text-amber-700'}>
                        {b.leadPpName || 'Unassigned'}
                      </span>
                    </div>
                    {b.coInstructors && b.coInstructors.length > 0 && (
                      <div className="text-[11px] text-slate-600 pl-5">
                        Co-Instructors: {b.coInstructors.map((c) => c.name).join(', ')}
                      </div>
                    )}
                  </div>
                </div>

                {/* Footer Actions */}
                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
                  <button
                    type="button"
                    onClick={() => onViewBatchTrainees(b.batchLabel)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-slate-700 border border-slate-300 rounded hover:bg-slate-50 cursor-pointer"
                  >
                    <Users className="w-3 h-3" /> View Trainees ({enrolled})
                  </button>

                  {canManageBatches && (
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => openEditModal(b)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-blue-700 border border-blue-200 rounded hover:bg-blue-50 cursor-pointer"
                      >
                        <Edit3 className="w-3 h-3" /> Edit
                      </button>

                      {confirmDeleteId === b.id ? (
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => handleDeleteBatch(b)}
                            className="px-2 py-1 text-[11px] font-medium text-white bg-rose-600 rounded hover:bg-rose-700 cursor-pointer"
                          >
                            Confirm
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(null)}
                            className="px-2 py-1 text-[11px] text-slate-600 border border-slate-200 rounded hover:bg-slate-50 cursor-pointer"
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(b.id)}
                          className="p-1 text-rose-600 hover:bg-rose-50 rounded cursor-pointer"
                          title="Delete Batch"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Create / Edit Batch Modal */}
      {editingBatch && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4 overflow-y-auto">
          <form
            onSubmit={handleSaveBatch}
            className="bg-white border border-slate-200 rounded-lg w-full max-w-2xl max-h-[90vh] overflow-y-auto p-6 space-y-5"
          >
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <div>
                <h2 className="text-base font-semibold text-slate-900">
                  {isNewBatch ? 'Create SKM Cohort Batch' : `Edit Cohort — ${editingBatch.batchLabel}`}
                </h2>
                <p className="text-[11px] text-slate-500">
                  Configure programme, seat quota, and Lead Pegawai Penilai (PP) assignment.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditingBatch(null)}
                className="text-xs text-slate-500 hover:text-slate-900 cursor-pointer"
              >
                Close
              </button>
            </div>

            {err && (
              <div className="p-2.5 bg-rose-50 border border-rose-200 rounded text-xs text-rose-900">
                {err}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
              <div>
                <label className="block font-medium text-slate-700 mb-1">Batch Number *</label>
                <input
                  type="number"
                  min={1}
                  max={999}
                  required
                  value={editingBatch.batchNumber}
                  onChange={(e) => {
                    const num = Math.max(1, Number(e.target.value) || 1);
                    const autoLabel =
                      isNewBatch && /^Batch \d+$/i.test(editingBatch.batchLabel.trim())
                        ? `Batch ${num}`
                        : editingBatch.batchLabel;
                    setEditingBatch({ ...editingBatch, batchNumber: num, batchLabel: autoLabel });
                  }}
                  className="w-full px-2.5 py-1.5 border border-slate-300 rounded font-mono"
                />
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">Batch Label *</label>
                <input
                  required
                  maxLength={40}
                  value={editingBatch.batchLabel}
                  onChange={(e) => setEditingBatch({ ...editingBatch, batchLabel: e.target.value })}
                  placeholder="e.g. Batch 1"
                  className="w-full px-2.5 py-1.5 border border-slate-300 rounded"
                />
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">Intake Year *</label>
                <input
                  type="number"
                  min={2020}
                  max={2040}
                  required
                  value={editingBatch.intakeYear}
                  onChange={(e) =>
                    setEditingBatch({ ...editingBatch, intakeYear: Number(e.target.value) || 2026 })
                  }
                  className="w-full px-2.5 py-1.5 border border-slate-300 rounded font-mono"
                />
              </div>

              <div className="sm:col-span-2">
                <label className="block font-medium text-slate-700 mb-1">SKM Programme *</label>
                <select
                  value={editingBatch.programmeCode}
                  onChange={(e) => {
                    const prog = programmes.find((p) => p.code === e.target.value);
                    setEditingBatch({
                      ...editingBatch,
                      programmeCode: e.target.value,
                      programmeName: prog?.name || editingBatch.programmeName,
                    });
                  }}
                  className="w-full px-2.5 py-1.5 border border-slate-300 rounded bg-white"
                >
                  {programmes.map((p) => (
                    <option key={p.code} value={p.code}>
                      {p.code} — {p.name} (Tahap {p.tahap})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">Cohort Quota (Seats) *</label>
                <input
                  type="number"
                  min={1}
                  max={500}
                  required
                  value={editingBatch.quota}
                  onChange={(e) =>
                    setEditingBatch({ ...editingBatch, quota: Number(e.target.value) || 25 })
                  }
                  className="w-full px-2.5 py-1.5 border border-slate-300 rounded font-mono"
                />
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">Cohort Status</label>
                <select
                  value={editingBatch.status}
                  onChange={(e) =>
                    setEditingBatch({ ...editingBatch, status: e.target.value as SkmCohortBatchStatus })
                  }
                  className="w-full px-2.5 py-1.5 border border-slate-300 rounded bg-white"
                >
                  {BATCH_STATUS_OPTIONS.map((st) => (
                    <option key={st} value={st}>
                      {st}
                    </option>
                  ))}
                </select>
              </div>

              <div className="sm:col-span-2">
                <label className="block font-medium text-slate-700 mb-1">
                  Lead Pegawai Penilai (PP)
                </label>
                <select
                  value={editingBatch.leadPpUid}
                  onChange={(e) => {
                    const uid = e.target.value;
                    const found = ppCandidates.find((u) => u.uid === uid);
                    setEditingBatch({
                      ...editingBatch,
                      leadPpUid: uid,
                      leadPpName: found?.displayName || '',
                    });
                  }}
                  className="w-full px-2.5 py-1.5 border border-slate-300 rounded bg-white"
                >
                  <option value="">-- Unassigned --</option>
                  {editingBatch.leadPpUid &&
                    !ppCandidates.some((u) => u.uid === editingBatch.leadPpUid) && (
                      <option value={editingBatch.leadPpUid}>
                        {editingBatch.leadPpName || editingBatch.leadPpUid}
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

            {/* Optional Co-Instructors */}
            <div className="border-t border-slate-200 pt-3 space-y-2 text-xs">
              <div className="font-medium text-slate-700">
                Optional Co-Instructors (PP / SKM Coordinator)
              </div>
              {ppCandidates.filter((u) => u.uid !== editingBatch.leadPpUid).length === 0 ? (
                <p className="text-[11px] text-slate-500">
                  No additional PP or SKM Coordinator accounts available for co-instruction.
                </p>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {ppCandidates
                    .filter((u) => u.uid !== editingBatch.leadPpUid)
                    .map((u) => {
                      const checked = editingBatch.coInstructors.some((c) => c.uid === u.uid);
                      return (
                        <label
                          key={u.uid}
                          className="flex items-center gap-2 px-2.5 py-1.5 border border-slate-200 rounded bg-slate-50 cursor-pointer"
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={(e) => {
                              const next = e.target.checked
                                ? [...editingBatch.coInstructors, { uid: u.uid, name: u.displayName }]
                                : editingBatch.coInstructors.filter((c) => c.uid !== u.uid);
                              setEditingBatch({ ...editingBatch, coInstructors: next });
                            }}
                          />
                          <span className="text-slate-800 truncate">
                            {u.displayName}{' '}
                            <span className="text-[10px] font-mono text-slate-500">
                              ({u.role === 'PP' ? 'PP' : 'Coord'})
                            </span>
                          </span>
                        </label>
                      );
                    })}
                </div>
              )}
            </div>

            <div className="flex justify-end gap-3 pt-3 border-t border-slate-200">
              <button
                type="button"
                onClick={() => setEditingBatch(null)}
                className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded hover:bg-slate-50 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="px-5 py-2 text-xs font-medium text-white bg-slate-900 rounded hover:bg-slate-800 disabled:opacity-60 cursor-pointer"
              >
                {saving ? 'Saving...' : isNewBatch ? 'Create Batch Cohort' : 'Save Batch Changes'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
