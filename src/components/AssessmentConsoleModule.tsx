import React, { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, ClipboardCheck, Plus, Save } from 'lucide-react';
import { gradeToPoint } from '../lib/formatters';
import { canEditDiplomaGrades, canEditSkmMarks } from '../lib/rbac';
import { logAuditAction, updateDiplomaStudentPartial, updateSkmTraineePartial } from '../services/firestoreService';
import {
  DiplomaStudent,
  DiplomaSubjectEnrollment,
  DocumentTemplateKey,
  SkmCompetencyModule,
  SkmTrainee,
  UserAccount,
} from '../types/gis';

interface AssessmentConsoleModuleProps {
  currentUser: UserAccount;
  diplomaStudents: DiplomaStudent[];
  skmTrainees: SkmTrainee[];
  onRefresh: () => Promise<void>;
  onOpenDocument: (track: 'DIPLOMA' | 'SKM', studentDocId: string, template: DocumentTemplateKey) => void;
}

const GRADES = ['A', 'A-', 'B+', 'B', 'B-', 'C+', 'C', 'C-', 'D+', 'D', 'F'];

export const AssessmentConsoleModule: React.FC<AssessmentConsoleModuleProps> = ({
  currentUser,
  diplomaStudents,
  skmTrainees,
  onRefresh,
  onOpenDocument,
}) => {
  const defaultTrack = currentUser.role === 'PP' ? 'SKM' : 'DIPLOMA';
  const [track, setTrack] = useState<'DIPLOMA' | 'SKM'>(defaultTrack);
  const [myAssignedOnly, setMyAssignedOnly] = useState<boolean>(currentUser.role === 'PP');
  const [selectedId, setSelectedId] = useState<string>('');
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  useEffect(() => {
    setMyAssignedOnly(currentUser.role === 'PP');
    if (currentUser.role === 'PP') {
      setTrack('SKM');
    }
  }, [currentUser.role]);

  const myAssignedSkmCount = skmTrainees.filter((t) => t.assignedPpUid === currentUser.uid).length;
  const visibleSkmTrainees = myAssignedOnly
    ? skmTrainees.filter((t) => t.assignedPpUid === currentUser.uid)
    : skmTrainees;

  const selectedDip = diplomaStudents.find((s) => s.id === selectedId) || diplomaStudents[0] || null;
  const selectedSkm = visibleSkmTrainees.find((t) => t.id === selectedId) || visibleSkmTrainees[0] || null;

  const [dipSubjects, setDipSubjects] = useState<DiplomaSubjectEnrollment[]>(selectedDip?.subjects || []);
  const [skmModules, setSkmModules] = useState<SkmCompetencyModule[]>(selectedSkm?.competencies || []);

  useEffect(() => {
    setDipSubjects(selectedDip ? selectedDip.subjects.map((sub) => ({ ...sub })) : []);
  }, [selectedDip]);

  useEffect(() => {
    setSkmModules(selectedSkm ? selectedSkm.competencies.map((c) => ({ ...c })) : []);
  }, [selectedSkm]);

  const selectDiploma = (s: DiplomaStudent) => {
    setSelectedId(s.id);
    setDipSubjects(s.subjects.map((sub) => ({ ...sub })));
    setMsg('');
    setErr('');
  };

  const selectSkm = (t: SkmTrainee) => {
    setSelectedId(t.id);
    setSkmModules(t.competencies.map((c) => ({ ...c })));
    setMsg('');
    setErr('');
  };

  const handleSaveDiplomaMarks = async () => {
    if (!selectedDip) return;
    setSaving(true);
    setErr('');
    setMsg('');
    try {
      await updateDiplomaStudentPartial(selectedDip.id, { subjects: dipSubjects });
      await logAuditAction({
        actorUid: currentUser.uid,
        actorEmail: currentUser.email,
        actorRole: currentUser.role,
        action: 'UPDATE_DIPLOMA_GRADES',
        targetCollection: 'students_diploma',
        targetId: selectedDip.id,
        summary: `Updated attendance & grades for ${selectedDip.studentId} (${dipSubjects.length} subjects)`,
      });
      setMsg(`Saved subject attendance & grades for ${selectedDip.fullName}.`);
      await onRefresh();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Failed to save Diploma marks.');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveSkmCompetencies = async (flagMia = false) => {
    if (!selectedSkm) return;
    setSaving(true);
    setErr('');
    setMsg('');
    try {
      const normalized = skmModules.map((m) => ({
        ...m,
        warningIssued: m.attendancePct < 80 ? true : m.warningIssued,
      }));
      await updateSkmTraineePartial(selectedSkm.id, {
        competencies: normalized,
        ...(flagMia ? { trainingStatus: 'MIA' } : {}),
      });
      await logAuditAction({
        actorUid: currentUser.uid,
        actorEmail: currentUser.email,
        actorRole: currentUser.role,
        action: flagMia ? 'FLAG_SKM_MIA' : 'UPDATE_SKM_COMPETENCIES',
        targetCollection: 'students_skm',
        targetId: selectedSkm.id,
        summary: `${flagMia ? 'Flagged MIA & updated' : 'Updated'} competencies for ${selectedSkm.studentId}`,
      });
      setSkmModules(normalized);
      setMsg(flagMia ? `Flagged ${selectedSkm.fullName} as MIA and saved competencies.` : `Saved competency marks for ${selectedSkm.fullName}.`);
      await onRefresh();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Failed to save SKM competencies.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">Marks, Competency &amp; Attendance Console</h1>
          <p className="text-sm text-slate-600 mt-0.5">
            Key in Diploma coursework/exam grades (Lecturer) or SKM NOSS competency marks &amp; &lt;80% attendance warnings (Pegawai Penilai).
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-md self-start">
          {canEditDiplomaGrades(currentUser.role) && (
            <button
              type="button"
              onClick={() => { setTrack('DIPLOMA'); setSelectedId(''); }}
              className={`px-3 py-1.5 text-xs font-medium rounded cursor-pointer ${
                track === 'DIPLOMA' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
              }`}
            >
              Diploma (Lecturer)
            </button>
          )}
          {canEditSkmMarks(currentUser.role) && (
            <button
              type="button"
              onClick={() => { setTrack('SKM'); setSelectedId(''); }}
              className={`px-3 py-1.5 text-xs font-medium rounded cursor-pointer ${
                track === 'SKM' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
              }`}
            >
              SKM Competency (PP)
            </button>
          )}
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
          <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
          <span>{err}</span>
        </div>
      )}

      {track === 'DIPLOMA' ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <div className="lg:col-span-4 bg-white border border-slate-200 rounded-lg divide-y divide-slate-100 max-h-[600px] overflow-y-auto">
            {diplomaStudents.map((s) => (
              <button
                key={s.id}
                type="button"
                onClick={() => selectDiploma(s)}
                className={`w-full text-left px-4 py-3 hover:bg-slate-50 cursor-pointer ${
                  selectedDip?.id === s.id ? 'bg-blue-50/70' : ''
                }`}
              >
                <div className="text-xs font-semibold text-slate-900">{s.fullName}</div>
                <div className="text-[11px] font-mono text-slate-500 mt-0.5">
                  {s.studentId} · {s.programmeCode} · Part {s.currentPart}
                </div>
              </button>
            ))}
          </div>

          <div className="lg:col-span-8 bg-white border border-slate-200 rounded-lg p-5 space-y-4">
            {selectedDip ? (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3">
                  <div>
                    <h2 className="text-sm font-semibold text-slate-900">{selectedDip.fullName}</h2>
                    <p className="text-xs font-mono text-slate-500">{selectedDip.studentId} · {selectedDip.programmeName}</p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => onOpenDocument('DIPLOMA', selectedDip.id, 'DIPLOMA_MARKSHEET')}
                      className="px-3 py-1.5 text-xs font-medium text-slate-700 border border-slate-300 rounded hover:bg-slate-50 cursor-pointer"
                    >
                      Preview Marksheet
                    </button>
                    <button
                      type="button"
                      onClick={() => setDipSubjects([...dipSubjects, {
                        code: 'NEW1013', name: 'New Subject', creditHours: 3, examDate: '2026-10-30', examTime: '09:00 AM',
                        attendancePct: 100, courseworkMark: 50, examMark: 30, grade: 'A', gradePoint: 4.0,
                      }])}
                      className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-blue-700 border border-blue-200 rounded hover:bg-blue-50 cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" /> Add Subject
                    </button>
                  </div>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-xs border-collapse">
                    <thead>
                      <tr className="bg-slate-50 border-y border-slate-200 text-left text-slate-600">
                        <th className="py-2 px-2">Code &amp; Subject</th>
                        <th className="py-2 px-2 text-right">Cr</th>
                        <th className="py-2 px-2 text-right">Att %</th>
                        <th className="py-2 px-2 text-right">CW</th>
                        <th className="py-2 px-2 text-right">Exam</th>
                        <th className="py-2 px-2">Grade</th>
                        <th className="py-2 px-2">Gate Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {dipSubjects.map((sub, i) => (
                        <tr key={i} className="border-b border-slate-100">
                          <td className="py-2 px-2">
                            <input value={sub.code} onChange={(e) => { const next = [...dipSubjects]; next[i] = { ...sub, code: e.target.value }; setDipSubjects(next); }} className="w-20 px-1.5 py-1 border border-slate-200 rounded font-mono mb-1 block" />
                            <input value={sub.name} onChange={(e) => { const next = [...dipSubjects]; next[i] = { ...sub, name: e.target.value }; setDipSubjects(next); }} className="w-44 px-1.5 py-1 border border-slate-200 rounded" />
                          </td>
                          <td className="py-2 px-2 text-right">
                            <input type="number" min={1} max={8} value={sub.creditHours} onChange={(e) => { const next = [...dipSubjects]; next[i] = { ...sub, creditHours: Number(e.target.value) }; setDipSubjects(next); }} className="w-12 px-1.5 py-1 border border-slate-200 rounded text-right font-mono" />
                          </td>
                          <td className="py-2 px-2 text-right">
                            <input type="number" min={0} max={100} value={sub.attendancePct} onChange={(e) => { const next = [...dipSubjects]; next[i] = { ...sub, attendancePct: Number(e.target.value) }; setDipSubjects(next); }} className={`w-14 px-1.5 py-1 border rounded text-right font-mono ${sub.attendancePct < 80 ? 'border-rose-300 bg-rose-50 text-rose-800' : 'border-slate-200'}`} />
                          </td>
                          <td className="py-2 px-2 text-right">
                            <input type="number" min={0} max={100} value={sub.courseworkMark} onChange={(e) => { const next = [...dipSubjects]; next[i] = { ...sub, courseworkMark: Number(e.target.value) }; setDipSubjects(next); }} className="w-14 px-1.5 py-1 border border-slate-200 rounded text-right font-mono" />
                          </td>
                          <td className="py-2 px-2 text-right">
                            <input type="number" min={0} max={100} value={sub.examMark} onChange={(e) => { const next = [...dipSubjects]; next[i] = { ...sub, examMark: Number(e.target.value) }; setDipSubjects(next); }} className="w-14 px-1.5 py-1 border border-slate-200 rounded text-right font-mono" />
                          </td>
                          <td className="py-2 px-2">
                            <select
                              value={sub.grade}
                              onChange={(e) => {
                                const g = e.target.value;
                                const next = [...dipSubjects];
                                next[i] = { ...sub, grade: g, gradePoint: gradeToPoint(g) };
                                setDipSubjects(next);
                              }}
                              className="px-2 py-1 border border-slate-200 rounded bg-white font-mono"
                            >
                              {GRADES.map((g) => <option key={g} value={g}>{g}</option>)}
                            </select>
                          </td>
                          <td className="py-2 px-2">
                            {sub.attendancePct >= 80 ? (
                              <span className="text-emerald-700 font-medium">Cleared (&ge;80%)</span>
                            ) : (
                              <span className="text-rose-700 font-medium">Barred (&lt;80%)</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div className="flex justify-end pt-2">
                  <button
                    type="button"
                    onClick={handleSaveDiplomaMarks}
                    disabled={saving}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-slate-900 rounded hover:bg-slate-800 disabled:opacity-60 cursor-pointer"
                  >
                    <Save className="w-3.5 h-3.5" /> {saving ? 'Saving...' : 'Save Diploma Grades & Attendance'}
                  </button>
                </div>
              </>
            ) : (
              <p className="text-sm text-slate-500 py-8 text-center">No Diploma students available.</p>
            )}
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <div className="lg:col-span-4 bg-white border border-slate-200 rounded-lg overflow-hidden">
            {(currentUser.role === 'PP' || myAssignedSkmCount > 0) && (
              <div className="p-2.5 bg-slate-50 border-b border-slate-200 flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => { setMyAssignedOnly(true); setSelectedId(''); }}
                  className={`flex-1 px-2.5 py-1.5 text-[11px] font-medium rounded border cursor-pointer ${
                    myAssignedOnly
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                  }`}
                >
                  My Trainees ({myAssignedSkmCount})
                </button>
                <button
                  type="button"
                  onClick={() => { setMyAssignedOnly(false); setSelectedId(''); }}
                  className={`flex-1 px-2.5 py-1.5 text-[11px] font-medium rounded border cursor-pointer ${
                    !myAssignedOnly
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                  }`}
                >
                  All Trainees ({skmTrainees.length})
                </button>
              </div>
            )}
            <div className="divide-y divide-slate-100 max-h-[600px] overflow-y-auto">
              {visibleSkmTrainees.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => selectSkm(t)}
                  className={`w-full text-left px-4 py-3 hover:bg-slate-50 cursor-pointer ${
                    selectedSkm?.id === t.id ? 'bg-blue-50/70' : ''
                  }`}
                >
                  <div className="text-xs font-semibold text-slate-900">{t.fullName}</div>
                  <div className="text-[11px] font-mono text-slate-500 mt-0.5">
                    {t.studentId} · {t.programmeCode} · {t.batchNumber || 'No Batch'}
                  </div>
                  <div className="text-[11px] text-slate-600 mt-0.5">
                    PP: {t.assignedPpName || 'Unassigned'}
                  </div>
                </button>
              ))}
              {visibleSkmTrainees.length === 0 && (
                <div className="p-6 text-center space-y-2 text-xs text-slate-500">
                  <div>
                    {myAssignedOnly
                      ? 'No SKM trainees are currently assigned to you.'
                      : 'No SKM trainees available.'}
                  </div>
                  {myAssignedOnly && skmTrainees.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setMyAssignedOnly(false)}
                      className="px-3 py-1.5 text-[11px] font-medium text-blue-700 border border-blue-200 rounded hover:bg-blue-50 cursor-pointer"
                    >
                      View All Trainees ({skmTrainees.length})
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>

          <div className="lg:col-span-8 bg-white border border-slate-200 rounded-lg p-5 space-y-4">
            {selectedSkm ? (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3">
                  <div>
                    <h2 className="text-sm font-semibold text-slate-900">{selectedSkm.fullName}</h2>
                    <p className="text-xs font-mono text-slate-500">
                      {selectedSkm.studentId} · Batch: {selectedSkm.batchNumber || '-'} · PP: {selectedSkm.assignedPpName || 'Unassigned'} · Status: {selectedSkm.trainingStatus}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setSkmModules([...skmModules, {
                      code: `CU0${skmModules.length + 1}`, title: 'New NOSS Competency Unit',
                      attendancePct: 100, theoryMark: 75, practicalMark: 80, status: 'IN_PROGRESS', warningIssued: false,
                    }])}
                    className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-blue-700 border border-blue-200 rounded hover:bg-blue-50 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" /> Add Competency Unit
                  </button>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-xs border-collapse">
                    <thead>
                      <tr className="bg-slate-50 border-y border-slate-200 text-left text-slate-600">
                        <th className="py-2 px-2">CU Code &amp; Title</th>
                        <th className="py-2 px-2 text-right">Att %</th>
                        <th className="py-2 px-2 text-right">Theory</th>
                        <th className="py-2 px-2 text-right">Practical</th>
                        <th className="py-2 px-2">Competency Status</th>
                        <th className="py-2 px-2">Warning</th>
                      </tr>
                    </thead>
                    <tbody>
                      {skmModules.map((m, i) => (
                        <tr key={i} className="border-b border-slate-100">
                          <td className="py-2 px-2">
                            <input value={m.code} onChange={(e) => { const next = [...skmModules]; next[i] = { ...m, code: e.target.value }; setSkmModules(next); }} className="w-16 px-1.5 py-1 border border-slate-200 rounded font-mono mb-1 block" />
                            <input value={m.title} onChange={(e) => { const next = [...skmModules]; next[i] = { ...m, title: e.target.value }; setSkmModules(next); }} className="w-48 px-1.5 py-1 border border-slate-200 rounded" />
                          </td>
                          <td className="py-2 px-2 text-right">
                            <input type="number" min={0} max={100} value={m.attendancePct} onChange={(e) => { const next = [...skmModules]; next[i] = { ...m, attendancePct: Number(e.target.value) }; setSkmModules(next); }} className={`w-14 px-1.5 py-1 border rounded text-right font-mono ${m.attendancePct < 80 ? 'border-rose-300 bg-rose-50 text-rose-800' : 'border-slate-200'}`} />
                          </td>
                          <td className="py-2 px-2 text-right">
                            <input type="number" min={0} max={100} value={m.theoryMark} onChange={(e) => { const next = [...skmModules]; next[i] = { ...m, theoryMark: Number(e.target.value) }; setSkmModules(next); }} className="w-14 px-1.5 py-1 border border-slate-200 rounded text-right font-mono" />
                          </td>
                          <td className="py-2 px-2 text-right">
                            <input type="number" min={0} max={100} value={m.practicalMark} onChange={(e) => { const next = [...skmModules]; next[i] = { ...m, practicalMark: Number(e.target.value) }; setSkmModules(next); }} className="w-14 px-1.5 py-1 border border-slate-200 rounded text-right font-mono" />
                          </td>
                          <td className="py-2 px-2">
                            <select value={m.status} onChange={(e) => { const next = [...skmModules]; next[i] = { ...m, status: e.target.value as SkmCompetencyModule['status'] }; setSkmModules(next); }} className="px-2 py-1 border border-slate-200 rounded bg-white">
                              <option value="COMPETENT">COMPETENT</option>
                              <option value="IN_PROGRESS">IN_PROGRESS</option>
                              <option value="NOT_YET_COMPETENT">NOT_YET_COMPETENT</option>
                            </select>
                          </td>
                          <td className="py-2 px-2">
                            {m.attendancePct < 80 || m.warningIssued ? (
                              <span className="text-amber-700 font-medium">&lt;80% Warning</span>
                            ) : (
                              <span className="text-emerald-700">Nominal</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div className="flex flex-wrap justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => handleSaveSkmCompetencies(true)}
                    disabled={saving}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-rose-700 bg-rose-50 border border-rose-200 rounded hover:bg-rose-100 cursor-pointer"
                  >
                    <AlertTriangle className="w-3.5 h-3.5" /> Flag Trainee MIA
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSaveSkmCompetencies(false)}
                    disabled={saving}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-slate-900 rounded hover:bg-slate-800 disabled:opacity-60 cursor-pointer"
                  >
                    <ClipboardCheck className="w-3.5 h-3.5" /> {saving ? 'Saving...' : 'Save Competency Marks'}
                  </button>
                </div>
              </>
            ) : (
              <p className="text-sm text-slate-500 py-8 text-center">No SKM trainees available.</p>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
