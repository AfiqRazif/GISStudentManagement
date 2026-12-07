import React, { useState } from 'react';
import { Download, FileSpreadsheet, Plus, Printer, Search, Edit3, CheckCircle2, AlertCircle, Trash2 } from 'lucide-react';
import { SKM_PROGRAMMES_SEED } from '../data/seedDefaults';
import { addMonthsISO, computeAge, formatRM, inferDobFromNric, inferGenderFromNric } from '../lib/formatters';
import { canEditSkmCoordinatorFields, canEditSkmCore, canEditSkmIntakeOrContact } from '../lib/rbac';
import { exportSkmMyspikeExcel, parseSpreadsheetFile } from '../services/excelService';
import { deleteSkmTrainee, logAuditAction, upsertSkmTrainee } from '../services/firestoreService';
import {
  DocumentTemplateKey,
  FeeScheduleConfig,
  SkmProgrammeRule,
  SkmTrainee,
  SkmTrainingStatus,
  UserAccount,
} from '../types/gis';

interface SkmRegistryModuleProps {
  currentUser: UserAccount;
  trainees: SkmTrainee[];
  activeFeeSchedule?: FeeScheduleConfig;
  onRefresh: () => Promise<void>;
  onOpenDocument: (track: 'SKM', studentDocId: string, template: DocumentTemplateKey) => void;
}

const SKM_STATUS_OPTIONS: SkmTrainingStatus[] = [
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

export const SkmRegistryModule: React.FC<SkmRegistryModuleProps> = ({
  currentUser,
  trainees,
  activeFeeSchedule,
  onRefresh,
  onOpenDocument,
}) => {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [yearFilter, setYearFilter] = useState('ALL');
  const [editing, setEditing] = useState<Omit<SkmTrainee, 'createdAt' | 'updatedAt'> | null>(null);
  const [isNewRecord, setIsNewRecord] = useState(false);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  const programmes = (activeFeeSchedule?.programmes as SkmProgrammeRule[] | undefined) || SKM_PROGRAMMES_SEED;
  const regFeeDefault = activeFeeSchedule?.registrationFee ?? 1500;
  const scheduleVer = activeFeeSchedule?.versionCode || 'GIS/SY/V5- Ogos 2026';

  const years = Array.from(new Set(trainees.map((t) => t.intakeYear))).sort((a, b) => b - a);

  const filtered = trainees.filter((t) => {
    if (statusFilter !== 'ALL' && t.trainingStatus !== statusFilter) return false;
    if (yearFilter !== 'ALL' && String(t.intakeYear) !== yearFilter) return false;
    if (!search.trim()) return true;
    const q = search.toLowerCase();
    return (
      t.fullName.toLowerCase().includes(q) ||
      t.studentId.toLowerCase().includes(q) ||
      t.myspikeId.toLowerCase().includes(q) ||
      t.batchNumber.toLowerCase().includes(q)
    );
  });

  const openNewModal = () => {
    const first = programmes[0];
    const start = '2026-08-03';
    setIsNewRecord(true);
    setErr('');
    setEditing({
      id: `skm_${Date.now()}`,
      studentId: `2608${first.code}${Math.floor(100 + Math.random() * 899)}`,
      myspikeId: '',
      myspikeStatus: 'UNREGISTERED',
      fullName: '',
      nricOrPassport: '',
      gender: 'MALE',
      dob: '',
      race: 'Melayu',
      academicQual: 'SPM',
      okuStatus: 'NO',
      okuDetails: '',
      phone: '',
      email: '',
      homeAddress: '',
      programmeCode: first.code,
      programmeName: first.name,
      nossCode: first.nossCode,
      tahap: first.tahap,
      intakeYear: 2026,
      batchNumber: '7th Batch',
      classroomMonths: first.classroomMonths,
      liMonths: first.liMonths,
      dateStart: start,
      industrialTrainingStart: addMonthsISO(start, first.classroomMonths),
      projectedDateEnd: addMonthsISO(start, first.classroomMonths + first.liMonths),
      deferredFinalExamDate: '',
      hostCompany: { name: '', address: '', supervisor: '', phone: '' },
      ptpkStatus: 'PTPK',
      approvedPtpkAmount: first.tuitionFee,
      trainingStatus: 'ACTIVE_GIS',
      feeScheduleVersion: scheduleVer,
      guardian: { name: '', nric: '', relationship: 'Father', phone: '', homePhone: '', email: '', address: '' },
      balances: {
        registrationFee: regFeeDefault,
        registrationPaid: 0,
        uniformFee: first.uniformFee,
        uniformPaid: 0,
        tuitionFee: first.tuitionFee,
        tuitionPaid: 0,
        resitRedoArrears: 0,
        repeatArrears: 0,
        hostelArrears: 0,
      },
      appeals: { academicAppeal: false, academicAppealApproved: false, financeAppeal: false, financeAppealApproved: false, financeRemarks: '' },
      hostel: { status: 'OWN_ACCOMMODATION', deposit: 0, outstanding: 0, monthsOutstanding: 0 },
      competencies: [],
      createdBy: currentUser.uid,
    });
  };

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
      balances: {
        ...editing.balances,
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
    if (editing.okuStatus === 'YES' && !editing.okuDetails.trim()) {
      setErr('Please provide OKU condition disclosure details.');
      return;
    }

    setSaving(true);
    setErr('');
    try {
      await upsertSkmTrainee(editing, isNewRecord);
      await logAuditAction({
        actorUid: currentUser.uid,
        actorEmail: currentUser.email,
        actorRole: currentUser.role,
        action: isNewRecord ? 'CREATE_SKM_TRAINEE' : 'UPDATE_SKM_TRAINEE',
        targetCollection: 'students_skm',
        targetId: editing.id,
        summary: `${isNewRecord ? 'Enrolled' : 'Updated'} ${editing.studentId} — ${editing.fullName} (${editing.programmeCode}, ${editing.batchNumber})`,
      });
      setEditing(null);
      setMsg(`Saved SKM trainee record for ${editing.fullName}.`);
      await onRefresh();
    } catch (error) {
      setErr(error instanceof Error ? error.message : 'Failed to save SKM trainee.');
    } finally {
      setSaving(false);
    }
  };

  const handleBulkImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setErr('');
    setMsg('');
    try {
      const rows = await parseSpreadsheetFile(file);
      let imported = 0;
      for (const r of rows.slice(0, 50)) {
        const sid = String(r['Student ID'] || r['studentId'] || '').trim();
        const name = String(r['Full Name'] || r['fullName'] || '').trim();
        const ic = String(r['NRIC / Passport'] || r['nricOrPassport'] || '').trim();
        if (!sid || !name || !ic) continue;
        const pCode = String(r['Programme Code'] || r['programmeCode'] || 'S1').trim();
        const prog = programmes.find((p) => p.code === pCode) || programmes[0];
        const start = String(r['Date Start'] || '2026-08-03');
        await upsertSkmTrainee(
          {
            id: `skm_${sid.replace(/[^a-zA-Z0-9_-]/g, '')}`,
            studentId: sid,
            myspikeId: String(r['MySPIKE ID'] || ''),
            myspikeStatus: String(r['MySPIKE ID'] || '').trim() ? 'REGISTERED' : 'UNREGISTERED',
            fullName: name.toUpperCase(),
            nricOrPassport: ic,
            gender: inferGenderFromNric(ic) || 'MALE',
            dob: inferDobFromNric(ic) || '',
            race: String(r['Race'] || 'Melayu'),
            academicQual: String(r['Academic Qual'] || 'SPM'),
            okuStatus: 'NO',
            okuDetails: '',
            phone: String(r['Phone'] || ''),
            email: String(r['Email'] || ''),
            homeAddress: String(r['Home Address'] || ''),
            programmeCode: prog.code,
            programmeName: prog.name,
            nossCode: prog.nossCode,
            tahap: prog.tahap,
            intakeYear: Number(r['Intake Year'] || 2026),
            batchNumber: String(r['Batch'] || '7th Batch'),
            classroomMonths: prog.classroomMonths,
            liMonths: prog.liMonths,
            dateStart: start,
            industrialTrainingStart: addMonthsISO(start, prog.classroomMonths),
            projectedDateEnd: addMonthsISO(start, prog.classroomMonths + prog.liMonths),
            deferredFinalExamDate: '',
            hostCompany: { name: '', address: '', supervisor: '', phone: '' },
            ptpkStatus: String(r['Funding'] || 'PTPK').toUpperCase() === 'CASH' ? 'CASH' : 'PTPK',
            approvedPtpkAmount: prog.tuitionFee,
            trainingStatus: 'ACTIVE_GIS',
            feeScheduleVersion: scheduleVer,
            guardian: {
              name: String(r['Guardian Name'] || 'PARENT/GUARDIAN'),
              nric: '',
              relationship: 'Parent',
              phone: String(r['Guardian Phone'] || ''),
              homePhone: '',
              email: '',
              address: '',
            },
            balances: {
              registrationFee: regFeeDefault,
              registrationPaid: 0,
              uniformFee: prog.uniformFee,
              uniformPaid: 0,
              tuitionFee: prog.tuitionFee,
              tuitionPaid: 0,
              resitRedoArrears: 0,
              repeatArrears: 0,
              hostelArrears: 0,
            },
            appeals: { academicAppeal: false, academicAppealApproved: false, financeAppeal: false, financeAppealApproved: false, financeRemarks: '' },
            hostel: { status: 'OWN_ACCOMMODATION', deposit: 0, outstanding: 0, monthsOutstanding: 0 },
            competencies: [],
            createdBy: currentUser.uid,
          },
          true
        );
        imported++;
      }
      setMsg(`Imported ${imported} SKM trainee records from "${file.name}".`);
      await onRefresh();
    } catch (error) {
      setErr(error instanceof Error ? error.message : 'Bulk import failed.');
    } finally {
      e.target.value = '';
    }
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

  return (
    <div className="space-y-5">
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">SKM Trainee Registry (MySPIKE &amp; X+Y LI)</h1>
          <p className="text-sm text-slate-600 mt-0.5">
            Track JPK NOSS cohorts, X+Y industrial training timelines, exam deferrals, PTPK funding, and MySPIKE exports.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => exportSkmMyspikeExcel(filtered)}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded hover:bg-slate-50 cursor-pointer whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" /> Export MySPIKE (.xlsx)
          </button>

          {canEditSkmIntakeOrContact(currentUser.role) && (
            <>
              <label className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded hover:bg-slate-50 cursor-pointer whitespace-nowrap">
                <FileSpreadsheet className="w-3.5 h-3.5" /> Import CSV/Excel
                <input type="file" accept=".xlsx,.xls,.csv" onChange={handleBulkImport} className="hidden" />
              </label>

              <button
                type="button"
                onClick={openNewModal}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-slate-900 rounded hover:bg-slate-800 cursor-pointer whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" /> New SKM Trainee
              </button>
            </>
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
          <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
          <span>{err}</span>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <div className="relative">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
          <input
            type="text"
            placeholder="Search name, ID, MySPIKE, batch..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="pl-9 pr-3 py-1.5 text-sm border border-slate-300 rounded bg-white w-64"
          />
        </div>
        <select value={yearFilter} onChange={(e) => setYearFilter(e.target.value)} className="px-3 py-1.5 text-xs border border-slate-300 rounded bg-white">
          <option value="ALL">All Intake Years</option>
          {years.map((y) => <option key={y} value={String(y)}>{y} Intake</option>)}
        </select>
        <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className="px-3 py-1.5 text-xs border border-slate-300 rounded bg-white">
          <option value="ALL">All Training Statuses</option>
          {SKM_STATUS_OPTIONS.map((st) => <option key={st} value={st}>{st}</option>)}
        </select>
      </div>

      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs border-collapse">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-left text-slate-600">
                <th className="py-2.5 px-3">Trainee ID / MySPIKE</th>
                <th className="py-2.5 px-3">Full Name &amp; NRIC</th>
                <th className="py-2.5 px-3">Programme (NOSS)</th>
                <th className="py-2.5 px-3">Intake / Batch</th>
                <th className="py-2.5 px-3">X+Y Timeline &amp; Deferral</th>
                <th className="py-2.5 px-3">Funding &amp; Status</th>
                <th className="py-2.5 px-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((t) => (
                <tr key={t.id} className="border-b border-slate-100 hover:bg-slate-50">
                  <td className="py-2.5 px-3">
                    <div className="font-mono font-semibold text-slate-900">{t.studentId}</div>
                    <div className={`text-[11px] font-mono ${t.myspikeStatus === 'REGISTERED' ? 'text-emerald-700' : 'text-amber-700'}`}>
                      {t.myspikeStatus === 'REGISTERED' ? t.myspikeId : 'UNREGISTERED'}
                    </div>
                  </td>
                  <td className="py-2.5 px-3">
                    <div className="font-medium text-slate-900">{t.fullName}</div>
                    <div className="text-[11px] font-mono text-slate-500">{t.nricOrPassport} · {t.gender}</div>
                  </td>
                  <td className="py-2.5 px-3">
                    <div className="font-semibold text-slate-900">{t.programmeCode} · Tahap {t.tahap}</div>
                    <div className="text-[11px] font-mono text-slate-500 truncate max-w-[180px]">{t.nossCode}</div>
                  </td>
                  <td className="py-2.5 px-3">
                    <div className="font-medium text-slate-900">{t.intakeYear}</div>
                    <div className="text-[11px] text-slate-500">{t.batchNumber}</div>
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
                    <div className={`text-[11px] font-medium ${t.trainingStatus === 'MIA' || t.trainingStatus === 'QUIT' ? 'text-rose-700' : t.trainingStatus === 'COMPLETE' ? 'text-emerald-700' : 'text-slate-600'}`}>
                      {t.trainingStatus}
                    </div>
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
                          onClick={() => { setIsNewRecord(false); setErr(''); setEditing({ ...t }); }}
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
              ))}
              {filtered.length === 0 && (
                <tr>
                  <td colSpan={7} className="py-8 text-center text-slate-500">
                    No SKM trainee records found.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Modal */}
      {editing && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4 overflow-y-auto">
          <form onSubmit={handleSave} className="bg-white border border-slate-200 rounded-lg w-full max-w-4xl max-h-[90vh] overflow-y-auto p-6 space-y-5">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <h2 className="text-base font-semibold text-slate-900">
                {isNewRecord ? 'New SKM Trainee Intake' : `Edit SKM Trainee — ${editing.studentId}`}
              </h2>
              <button type="button" onClick={() => setEditing(null)} className="text-xs text-slate-500 hover:text-slate-900 cursor-pointer">
                Close
              </button>
            </div>

            {err && <div className="p-2.5 bg-rose-50 border border-rose-200 rounded text-xs text-rose-900">{err}</div>}

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
              <div>
                <label className="block font-medium text-slate-700 mb-1">Student ID</label>
                <input required value={editing.studentId} onChange={(e) => setEditing({ ...editing, studentId: e.target.value })} className="w-full px-2.5 py-1.5 border border-slate-300 rounded font-mono" />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">MySPIKE Status</label>
                <select value={editing.myspikeStatus} onChange={(e) => setEditing({ ...editing, myspikeStatus: e.target.value as 'REGISTERED' | 'UNREGISTERED' })} className="w-full px-2.5 py-1.5 border border-slate-300 rounded bg-white">
                  <option value="REGISTERED">REGISTERED</option>
                  <option value="UNREGISTERED">UNREGISTERED</option>
                </select>
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">MySPIKE ID</label>
                <input value={editing.myspikeId} onChange={(e) => setEditing({ ...editing, myspikeId: e.target.value })} className="w-full px-2.5 py-1.5 border border-slate-300 rounded font-mono" />
              </div>
              <div className="sm:col-span-2">
                <label className="block font-medium text-slate-700 mb-1">Full Name</label>
                <input required value={editing.fullName} onChange={(e) => setEditing({ ...editing, fullName: e.target.value.toUpperCase() })} className="w-full px-2.5 py-1.5 border border-slate-300 rounded" />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">NRIC / Passport</label>
                <input required value={editing.nricOrPassport} onChange={(e) => handleNricChange(e.target.value)} className="w-full px-2.5 py-1.5 border border-slate-300 rounded font-mono" />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Date of Birth (Age: {computeAge(editing.dob, editing.nricOrPassport) || '-'})</label>
                <input type="date" value={editing.dob} onChange={(e) => setEditing({ ...editing, dob: e.target.value })} className="w-full px-2.5 py-1.5 border border-slate-300 rounded font-mono" />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">OKU Status</label>
                <select value={editing.okuStatus} onChange={(e) => setEditing({ ...editing, okuStatus: e.target.value as 'NO' | 'YES' })} className="w-full px-2.5 py-1.5 border border-slate-300 rounded bg-white">
                  <option value="NO">NO (Non-OKU)</option>
                  <option value="YES">YES (Disclose Condition)</option>
                </select>
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">OKU Condition Details</label>
                <input value={editing.okuDetails} onChange={(e) => setEditing({ ...editing, okuDetails: e.target.value })} placeholder="Required if OKU = YES" className="w-full px-2.5 py-1.5 border border-slate-300 rounded" />
              </div>
            </div>

            <div className="border-t border-slate-200 pt-4 grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
              <div className="sm:col-span-2">
                <label className="block font-medium text-slate-700 mb-1">SKM Programme</label>
                <select value={editing.programmeCode} onChange={(e) => handleProgrammeChange(e.target.value)} className="w-full px-2.5 py-1.5 border border-slate-300 rounded bg-white">
                  {programmes.map((p) => (
                    <option key={p.code} value={p.code}>{p.code} — {p.name} ({p.classroomMonths}+{p.liMonths} mos)</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Batch Number</label>
                <input value={editing.batchNumber} onChange={(e) => setEditing({ ...editing, batchNumber: e.target.value })} className="w-full px-2.5 py-1.5 border border-slate-300 rounded" />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Date Start (Auto computes X+Y)</label>
                <input type="date" value={editing.dateStart} onChange={(e) => handleDateStartChange(e.target.value)} className="w-full px-2.5 py-1.5 border border-slate-300 rounded font-mono" />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">LI Start (+{editing.classroomMonths} mos)</label>
                <input type="date" value={editing.industrialTrainingStart} onChange={(e) => setEditing({ ...editing, industrialTrainingStart: e.target.value })} className="w-full px-2.5 py-1.5 border border-slate-300 rounded font-mono bg-slate-50" />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Projected Date End (+{editing.classroomMonths + editing.liMonths} mos)</label>
                <input type="date" value={editing.projectedDateEnd} onChange={(e) => setEditing({ ...editing, projectedDateEnd: e.target.value })} className="w-full px-2.5 py-1.5 border border-slate-300 rounded font-mono bg-slate-50" />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Final Exam Deferral Date (JPK)</label>
                <input type="date" value={editing.deferredFinalExamDate} onChange={(e) => setEditing({ ...editing, deferredFinalExamDate: e.target.value })} className="w-full px-2.5 py-1.5 border border-slate-300 rounded font-mono" />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Funding (PTPK / CASH)</label>
                <select value={editing.ptpkStatus} onChange={(e) => setEditing({ ...editing, ptpkStatus: e.target.value as 'PTPK' | 'CASH' })} className="w-full px-2.5 py-1.5 border border-slate-300 rounded bg-white">
                  <option value="PTPK">PTPK Loan</option>
                  <option value="CASH">Cash / Self-Finance</option>
                </select>
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Training Status</label>
                <select value={editing.trainingStatus} onChange={(e) => setEditing({ ...editing, trainingStatus: e.target.value as SkmTrainingStatus })} className="w-full px-2.5 py-1.5 border border-slate-300 rounded bg-white">
                  {SKM_STATUS_OPTIONS.map((st) => <option key={st} value={st}>{st}</option>)}
                </select>
              </div>
            </div>

            <div className="border-t border-slate-200 pt-4 grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
              <div>
                <label className="block font-medium text-slate-700 mb-1">LI Host Company Name</label>
                <input value={editing.hostCompany.name} onChange={(e) => setEditing({ ...editing, hostCompany: { ...editing.hostCompany, name: e.target.value } })} className="w-full px-2.5 py-1.5 border border-slate-300 rounded" />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Host Supervisor</label>
                <input value={editing.hostCompany.supervisor} onChange={(e) => setEditing({ ...editing, hostCompany: { ...editing.hostCompany, supervisor: e.target.value } })} className="w-full px-2.5 py-1.5 border border-slate-300 rounded" />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Guardian Name</label>
                <input required value={editing.guardian.name} onChange={(e) => setEditing({ ...editing, guardian: { ...editing.guardian, name: e.target.value.toUpperCase() } })} className="w-full px-2.5 py-1.5 border border-slate-300 rounded" />
              </div>
            </div>

            <div className="flex justify-end gap-3 pt-3 border-t border-slate-200">
              <button type="button" onClick={() => setEditing(null)} className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded hover:bg-slate-50 cursor-pointer">
                Cancel
              </button>
              <button type="submit" disabled={saving} className="px-5 py-2 text-xs font-medium text-white bg-slate-900 rounded hover:bg-slate-800 disabled:opacity-60 cursor-pointer">
                {saving ? 'Saving...' : 'Save SKM Trainee'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
