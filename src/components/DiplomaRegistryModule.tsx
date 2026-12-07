import React, { useState } from 'react';
import { Download, FileSpreadsheet, Plus, Printer, Search, Edit3, CheckCircle2, AlertCircle, Trash2 } from 'lucide-react';
import { DIPLOMA_PROGRAMMES_SEED } from '../data/seedDefaults';
import { formatRM, inferDobFromNric, inferGenderFromNric } from '../lib/formatters';
import { canApproveAppealsOrQuit, canEditDiplomaCore, canEditDiplomaIntakeOrContact } from '../lib/rbac';
import { exportDiplomaEiptsExcel, parseSpreadsheetFile } from '../services/excelService';
import { deleteDiplomaStudent, logAuditAction, upsertDiplomaStudent } from '../services/firestoreService';
import {
  DiplomaAcademicStatus,
  DiplomaProgrammeRule,
  DiplomaStudent,
  DocumentTemplateKey,
  FeeScheduleConfig,
  UserAccount,
} from '../types/gis';

interface DiplomaRegistryModuleProps {
  currentUser: UserAccount;
  students: DiplomaStudent[];
  activeFeeSchedule?: FeeScheduleConfig;
  onRefresh: () => Promise<void>;
  onOpenDocument: (track: 'DIPLOMA', studentDocId: string, template: DocumentTemplateKey) => void;
}

const STATUS_OPTIONS: DiplomaAcademicStatus[] = [
  'ACTIVE_GIS',
  'ACTIVE_PRACTICAL',
  'COMPLETED_PRACTICAL',
  'DEFERRED',
  'ITQ',
  'QUIT',
  'MIA',
  'COMPLETED',
];

export const DiplomaRegistryModule: React.FC<DiplomaRegistryModuleProps> = ({
  currentUser,
  students,
  activeFeeSchedule,
  onRefresh,
  onOpenDocument,
}) => {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [programmeFilter, setProgrammeFilter] = useState<string>('ALL');
  const [editing, setEditing] = useState<Omit<DiplomaStudent, 'createdAt' | 'updatedAt'> | null>(null);
  const [isNewRecord, setIsNewRecord] = useState(false);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  const programmes = (activeFeeSchedule?.programmes as DiplomaProgrammeRule[] | undefined) || DIPLOMA_PROGRAMMES_SEED;
  const regFeeDefault = activeFeeSchedule?.registrationFee ?? 2000;
  const incentiveNameDefault = activeFeeSchedule?.incentiveName || 'Biasiswa Sara Hidup';
  const incentiveAmountDefault = activeFeeSchedule?.incentiveAmount ?? 4000;
  const scheduleVer = activeFeeSchedule?.versionCode || 'GIS/SY/V-OCT25';

  const filtered = students.filter((s) => {
    if (statusFilter !== 'ALL' && s.academicStatus !== statusFilter) return false;
    if (programmeFilter !== 'ALL' && s.programmeCode !== programmeFilter) return false;
    if (!search.trim()) return true;
    const q = search.toLowerCase();
    return (
      s.fullName.toLowerCase().includes(q) ||
      s.studentId.toLowerCase().includes(q) ||
      s.nricOrPassport.toLowerCase().includes(q)
    );
  });

  const openNewModal = () => {
    const firstProg = programmes[0];
    setIsNewRecord(true);
    setErr('');
    setEditing({
      id: `dip_${Date.now()}`,
      studentId: `${new Date().getFullYear().toString().slice(-2)}04D${Math.floor(1000 + Math.random() * 8999)}`,
      idSuffix: '/31',
      fullName: '',
      nricOrPassport: '',
      gender: 'MALE',
      dob: '',
      nationality: 'Malaysian',
      race: 'Melayu',
      religion: 'Islam',
      okuStatus: 'NO',
      phone: '',
      email: '',
      homeAddress: '',
      spmCredits: 3,
      programmeCode: firstProg.shortCode,
      programmeName: firstProg.name,
      mqaCode: firstProg.mqaCode,
      intakeSession: 'APRIL 2026',
      dateStart: '2026-04-20',
      expectedEndDate: '2029-04-20',
      currentPart: 1,
      academicStatus: 'ACTIVE_GIS',
      eiptsSyncStatus: 'PENDING_QUARTERLY_UPDATE',
      feeScheduleVersion: scheduleVer,
      guardian: { name: '', nric: '', relationship: 'Father', phone: '', homePhone: '', email: '', address: '' },
      fundingMode: 'PTPTN',
      ptptnStatus: 'NEW',
      approvedLoanAmount: 0,
      scholarshipName: incentiveNameDefault,
      scholarshipAmount: incentiveAmountDefault,
      balances: {
        registrationFee: regFeeDefault,
        registrationPaid: 0,
        uniformFee: firstProg.uniformFee,
        uniformPaid: 0,
        tuitionFee: firstProg.promoTuition,
        tuitionPaid: 0,
        resitRedoArrears: 0,
        repeatArrears: 0,
        hostelArrears: 0,
      },
      appeals: {
        academicAppeal: false,
        academicAppealApproved: false,
        financeAppeal: false,
        financeAppealApproved: false,
        financeRemarks: '',
      },
      hostel: { status: 'OWN_ACCOMMODATION', deposit: 0, outstanding: 0, monthsOutstanding: 0 },
      subjects: [],
      createdBy: currentUser.uid,
    });
  };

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
      balances: {
        ...editing.balances,
        uniformFee: prog.uniformFee,
        tuitionFee: prog.promoTuition,
      },
    });
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editing) return;
    if (editing.spmCredits < 3) {
      setErr('Diploma entry requires minimum SPM pass with >= 3 credits.');
      return;
    }
    setSaving(true);
    setErr('');
    try {
      await upsertDiplomaStudent(editing, isNewRecord);
      await logAuditAction({
        actorUid: currentUser.uid,
        actorEmail: currentUser.email,
        actorRole: currentUser.role,
        action: isNewRecord ? 'CREATE_DIPLOMA_STUDENT' : 'UPDATE_DIPLOMA_STUDENT',
        targetCollection: 'students_diploma',
        targetId: editing.id,
        summary: `${isNewRecord ? 'Enrolled' : 'Updated'} ${editing.studentId} — ${editing.fullName} (${editing.programmeCode})`,
      });
      setEditing(null);
      setMsg(`Saved Diploma record for ${editing.fullName}.`);
      await onRefresh();
    } catch (error) {
      setErr(error instanceof Error ? error.message : 'Failed to save student.');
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
        const pCode = String(r['Programme Code'] || r['programmeCode'] || 'DBA').trim();
        const prog = programmes.find((p) => p.shortCode === pCode) || programmes[0];
        await upsertDiplomaStudent(
          {
            id: `dip_${sid.replace(/[^a-zA-Z0-9_-]/g, '')}`,
            studentId: sid,
            idSuffix: String(r['Suffix'] || '/31'),
            fullName: name.toUpperCase(),
            nricOrPassport: ic,
            gender: inferGenderFromNric(ic) || 'MALE',
            dob: inferDobFromNric(ic) || '',
            nationality: String(r['Nationality'] || 'Malaysian'),
            race: String(r['Race'] || 'Melayu'),
            religion: String(r['Religion'] || 'Islam'),
            okuStatus: 'NO',
            phone: String(r['Phone'] || ''),
            email: String(r['Email'] || ''),
            homeAddress: String(r['Home Address'] || ''),
            spmCredits: Number(r['SPM Credits'] || 3),
            programmeCode: prog.shortCode,
            programmeName: prog.name,
            mqaCode: prog.mqaCode,
            intakeSession: String(r['Intake Session'] || 'APRIL 2026'),
            dateStart: '2026-04-20',
            expectedEndDate: '2029-04-20',
            currentPart: Number(r['Current Part'] || 1),
            academicStatus: 'ACTIVE_GIS',
            eiptsSyncStatus: 'PENDING_QUARTERLY_UPDATE',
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
            fundingMode: 'PTPTN',
            ptptnStatus: 'NEW',
            approvedLoanAmount: 0,
            scholarshipName: incentiveNameDefault,
            scholarshipAmount: incentiveAmountDefault,
            balances: {
              registrationFee: regFeeDefault,
              registrationPaid: 0,
              uniformFee: prog.uniformFee,
              uniformPaid: 0,
              tuitionFee: prog.promoTuition,
              tuitionPaid: 0,
              resitRedoArrears: 0,
              repeatArrears: 0,
              hostelArrears: 0,
            },
            appeals: { academicAppeal: false, academicAppealApproved: false, financeAppeal: false, financeAppealApproved: false, financeRemarks: '' },
            hostel: { status: 'OWN_ACCOMMODATION', deposit: 0, outstanding: 0, monthsOutstanding: 0 },
            subjects: [],
            createdBy: currentUser.uid,
          },
          true
        );
        imported++;
      }
      setMsg(`Imported ${imported} Diploma records from "${file.name}".`);
      await onRefresh();
    } catch (error) {
      setErr(error instanceof Error ? error.message : 'Bulk import failed.');
    } finally {
      e.target.value = '';
    }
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
            onClick={() => exportDiplomaEiptsExcel(filtered)}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded hover:bg-slate-50 cursor-pointer whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" /> Export e-IPTS (.xlsx)
          </button>

          {canEditDiplomaIntakeOrContact(currentUser.role) && (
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
                <Plus className="w-3.5 h-3.5" /> New Diploma Intake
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
          {programmes.map((p) => (
            <option key={p.shortCode} value={p.shortCode}>{p.shortCode} — {p.name}</option>
          ))}
        </select>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="px-3 py-1.5 text-xs border border-slate-300 rounded bg-white"
        >
          <option value="ALL">All Academic Statuses</option>
          {STATUS_OPTIONS.map((st) => (
            <option key={st} value={st}>{st}</option>
          ))}
        </select>
      </div>

      {/* Data Grid */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs border-collapse">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-left text-slate-600">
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
              {filtered.map((s) => (
                <tr key={s.id} className="border-b border-slate-100 hover:bg-slate-50">
                  <td className="py-2.5 px-3 font-mono font-semibold text-slate-900">
                    {s.studentId}<span className="text-slate-400">{s.idSuffix}</span>
                  </td>
                  <td className="py-2.5 px-3">
                    <div className="font-medium text-slate-900">{s.fullName}</div>
                    <div className="text-[11px] font-mono text-slate-500">{s.nricOrPassport} · {s.gender}</div>
                  </td>
                  <td className="py-2.5 px-3">
                    <div className="font-semibold text-slate-900">{s.programmeCode}</div>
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
                    <div className={`font-medium ${s.academicStatus === 'QUIT' || s.academicStatus === 'MIA' ? 'text-rose-700' : s.academicStatus === 'COMPLETED' ? 'text-emerald-700' : 'text-slate-900'}`}>
                      {s.academicStatus}
                    </div>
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
                          onClick={() => { setIsNewRecord(false); setErr(''); setEditing({ ...s }); }}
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
              ))}
              {filtered.length === 0 && (
                <tr>
                  <td colSpan={7} className="py-8 text-center text-slate-500">
                    No Diploma student records found. Use &ldquo;New Diploma Intake&rdquo; or Master Admin&apos;s &ldquo;Load Demo GIS Data&rdquo;.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Edit / Create Modal */}
      {editing && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4 overflow-y-auto">
          <form
            onSubmit={handleSave}
            className="bg-white border border-slate-200 rounded-lg w-full max-w-4xl max-h-[90vh] overflow-y-auto p-6 space-y-5"
          >
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <h2 className="text-base font-semibold text-slate-900">
                {isNewRecord ? 'New Diploma Student Intake' : `Edit Diploma Record — ${editing.studentId}`}
              </h2>
              <button type="button" onClick={() => setEditing(null)} className="text-xs text-slate-500 hover:text-slate-900 cursor-pointer">
                Close
              </button>
            </div>

            {err && (
              <div className="p-2.5 bg-rose-50 border border-rose-200 rounded text-xs text-rose-900">{err}</div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
              <div>
                <label className="block font-medium text-slate-700 mb-1">Student ID</label>
                <input required value={editing.studentId} onChange={(e) => setEditing({ ...editing, studentId: e.target.value })} className="w-full px-2.5 py-1.5 border border-slate-300 rounded font-mono" />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Batch Suffix (e.g. /28)</label>
                <input value={editing.idSuffix} onChange={(e) => setEditing({ ...editing, idSuffix: e.target.value })} className="w-full px-2.5 py-1.5 border border-slate-300 rounded font-mono" />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">NRIC / Passport</label>
                <input required value={editing.nricOrPassport} onChange={(e) => handleNricChange(e.target.value)} className="w-full px-2.5 py-1.5 border border-slate-300 rounded font-mono" />
              </div>
              <div className="sm:col-span-2">
                <label className="block font-medium text-slate-700 mb-1">Full Name (As Per IC)</label>
                <input required value={editing.fullName} onChange={(e) => setEditing({ ...editing, fullName: e.target.value.toUpperCase() })} className="w-full px-2.5 py-1.5 border border-slate-300 rounded" />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Gender</label>
                <select value={editing.gender} onChange={(e) => setEditing({ ...editing, gender: e.target.value as 'MALE' | 'FEMALE' })} className="w-full px-2.5 py-1.5 border border-slate-300 rounded bg-white">
                  <option value="MALE">MALE</option>
                  <option value="FEMALE">FEMALE</option>
                </select>
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Date of Birth</label>
                <input type="date" value={editing.dob} onChange={(e) => setEditing({ ...editing, dob: e.target.value })} className="w-full px-2.5 py-1.5 border border-slate-300 rounded font-mono" />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">SPM Credits (&ge; 3)</label>
                <input type="number" min={0} max={15} value={editing.spmCredits} onChange={(e) => setEditing({ ...editing, spmCredits: Number(e.target.value) })} className="w-full px-2.5 py-1.5 border border-slate-300 rounded font-mono" />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Phone</label>
                <input value={editing.phone} onChange={(e) => setEditing({ ...editing, phone: e.target.value })} className="w-full px-2.5 py-1.5 border border-slate-300 rounded font-mono" />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Email</label>
                <input type="email" value={editing.email} onChange={(e) => setEditing({ ...editing, email: e.target.value })} className="w-full px-2.5 py-1.5 border border-slate-300 rounded" />
              </div>
              <div className="sm:col-span-2">
                <label className="block font-medium text-slate-700 mb-1">Home Address</label>
                <input value={editing.homeAddress} onChange={(e) => setEditing({ ...editing, homeAddress: e.target.value })} className="w-full px-2.5 py-1.5 border border-slate-300 rounded" />
              </div>
            </div>

            <div className="border-t border-slate-200 pt-4 grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
              <div>
                <label className="block font-medium text-slate-700 mb-1">Programme</label>
                <select value={editing.programmeCode} onChange={(e) => handleProgrammeChange(e.target.value)} disabled={!canEditDiplomaCore(currentUser.role) && !isNewRecord} className="w-full px-2.5 py-1.5 border border-slate-300 rounded bg-white">
                  {programmes.map((p) => (
                    <option key={p.shortCode} value={p.shortCode}>{p.shortCode} — {p.name}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Intake Session</label>
                <input value={editing.intakeSession} onChange={(e) => setEditing({ ...editing, intakeSession: e.target.value })} className="w-full px-2.5 py-1.5 border border-slate-300 rounded" />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Current Part (1–11)</label>
                <input type="number" min={1} max={11} value={editing.currentPart} onChange={(e) => setEditing({ ...editing, currentPart: Number(e.target.value) })} className="w-full px-2.5 py-1.5 border border-slate-300 rounded font-mono" />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Academic Status</label>
                <select value={editing.academicStatus} onChange={(e) => setEditing({ ...editing, academicStatus: e.target.value as DiplomaAcademicStatus })} disabled={!canEditDiplomaCore(currentUser.role) && !isNewRecord} className="w-full px-2.5 py-1.5 border border-slate-300 rounded bg-white">
                  {STATUS_OPTIONS.map((st) => <option key={st} value={st}>{st}</option>)}
                </select>
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">e-IPTS Sync</label>
                <select value={editing.eiptsSyncStatus} onChange={(e) => setEditing({ ...editing, eiptsSyncStatus: e.target.value as 'SYNCED' | 'PENDING_QUARTERLY_UPDATE' })} className="w-full px-2.5 py-1.5 border border-slate-300 rounded bg-white">
                  <option value="SYNCED">SYNCED</option>
                  <option value="PENDING_QUARTERLY_UPDATE">PENDING_QUARTERLY_UPDATE</option>
                </select>
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Funding Mode</label>
                <select value={editing.fundingMode} onChange={(e) => setEditing({ ...editing, fundingMode: e.target.value as DiplomaStudent['fundingMode'] })} className="w-full px-2.5 py-1.5 border border-slate-300 rounded bg-white">
                  <option value="PTPTN">PTPTN Loan</option>
                  <option value="CASH_FULL">Cash (Full Payment)</option>
                  <option value="CASH_INSTALLMENT">Cash (Installment)</option>
                  <option value="SPONSORED">Sponsored</option>
                </select>
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">PTPTN Status</label>
                <select value={editing.ptptnStatus} onChange={(e) => setEditing({ ...editing, ptptnStatus: e.target.value as DiplomaStudent['ptptnStatus'] })} className="w-full px-2.5 py-1.5 border border-slate-300 rounded bg-white">
                  <option value="NEW">NEW</option>
                  <option value="EXISTING">EXISTING</option>
                  <option value="FULLY_RECEIVED">FULLY_RECEIVED</option>
                  <option value="FAILED">FAILED</option>
                  <option value="INACTIVE">INACTIVE</option>
                </select>
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Approved PTPTN Loan (RM)</label>
                <input type="number" value={editing.approvedLoanAmount} onChange={(e) => setEditing({ ...editing, approvedLoanAmount: Number(e.target.value) })} className="w-full px-2.5 py-1.5 border border-slate-300 rounded font-mono" />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Scholarship ({editing.scholarshipName || 'Grant'})</label>
                <input type="number" value={editing.scholarshipAmount} onChange={(e) => setEditing({ ...editing, scholarshipAmount: Number(e.target.value) })} className="w-full px-2.5 py-1.5 border border-slate-300 rounded font-mono" />
              </div>
            </div>

            <div className="border-t border-slate-200 pt-4 grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
              <div>
                <label className="block font-medium text-slate-700 mb-1">Guardian Name</label>
                <input required value={editing.guardian.name} onChange={(e) => setEditing({ ...editing, guardian: { ...editing.guardian, name: e.target.value.toUpperCase() } })} className="w-full px-2.5 py-1.5 border border-slate-300 rounded" />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Guardian NRIC</label>
                <input value={editing.guardian.nric} onChange={(e) => setEditing({ ...editing, guardian: { ...editing.guardian, nric: e.target.value } })} className="w-full px-2.5 py-1.5 border border-slate-300 rounded font-mono" />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Guardian Phone</label>
                <input value={editing.guardian.phone} onChange={(e) => setEditing({ ...editing, guardian: { ...editing.guardian, phone: e.target.value } })} className="w-full px-2.5 py-1.5 border border-slate-300 rounded font-mono" />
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

            <div className="flex justify-end gap-3 pt-3 border-t border-slate-200">
              <button type="button" onClick={() => setEditing(null)} className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded hover:bg-slate-50 cursor-pointer">
                Cancel
              </button>
              <button type="submit" disabled={saving} className="px-5 py-2 text-xs font-medium text-white bg-slate-900 rounded hover:bg-slate-800 disabled:opacity-60 cursor-pointer">
                {saving ? 'Saving...' : 'Save Diploma Record'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
