import React, { useState } from 'react';
import { Calendar, Upload, CheckCircle2, FileText, Plus, Trash2, AlertCircle } from 'lucide-react';
import { auth } from '../lib/firebase';
import { formatRM } from '../lib/formatters';
import { logAuditAction, publishAcademicCalendar, publishFeeSchedule, updateFeeScheduleProgrammes } from '../services/firestoreService';
import {
  AcademicCalendarConfig,
  CalendarSemesterBlock,
  DiplomaProgrammeRule,
  FeeScheduleConfig,
  SkmProgrammeRule,
  UserAccount,
} from '../types/gis';

interface AdminRulesModuleProps {
  currentUser: UserAccount;
  calendars: AcademicCalendarConfig[];
  feeSchedules: FeeScheduleConfig[];
  onRefresh: () => Promise<void>;
}

type RuleTab = 'CALENDAR' | 'DIPLOMA_FEE' | 'SKM_FEE';

export const AdminRulesModule: React.FC<AdminRulesModuleProps> = ({
  currentUser,
  calendars,
  feeSchedules,
  onRefresh,
}) => {
  const [activeTab, setActiveTab] = useState<RuleTab>('CALENDAR');
  const [extracting, setExtracting] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [togglingLegacyKey, setTogglingLegacyKey] = useState<string | null>(null);
  const [addingLegacyScheduleId, setAddingLegacyScheduleId] = useState<string | null>(null);
  const [savingLegacy, setSavingLegacy] = useState(false);
  const [legacyDipDraft, setLegacyDipDraft] = useState<DiplomaProgrammeRule>({
    code: '',
    shortCode: '',
    name: '',
    mqaCode: '',
    originalTuition: 0,
    promoTuition: 0,
    semesters: 9,
    uniformFee: 0,
    minSpmCredits: 3,
    isLegacy: true,
  });
  const [legacySkmDraft, setLegacySkmDraft] = useState<SkmProgrammeRule>({
    code: '',
    name: '',
    nossCode: '',
    tahap: '3',
    tuitionFee: 0,
    classroomMonths: 9,
    liMonths: 3,
    uniformFee: 0,
    minAge: 15,
    requireNonOku: false,
    isLegacy: true,
  });
  const [errorMsg, setErrorMsg] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  // Staging state for AI extracted data
  const [stagedCalendar, setStagedCalendar] = useState<Omit<AcademicCalendarConfig, 'id' | 'createdBy' | 'createdAt' | 'updatedAt'> | null>(null);
  const [stagedFee, setStagedFee] = useState<Omit<FeeScheduleConfig, 'id' | 'createdBy' | 'createdAt' | 'updatedAt'> | null>(null);
  const isMasterAdmin = currentUser.role === 'MASTER_ADMIN';

  const handlePdfUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.type !== 'application/pdf') {
      setErrorMsg('Please select a valid PDF file.');
      return;
    }

    setErrorMsg('');
    setSuccessMsg('');
    setExtracting(true);

    try {
      const idToken = await auth.currentUser?.getIdToken();
      if (!idToken) {
        throw new Error('Verified staff session required to invoke PDF rule extraction.');
      }

      const base64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(new Error('Failed to read PDF file.'));
        reader.readAsDataURL(file);
      });

      const ruleType =
        activeTab === 'CALENDAR'
          ? 'ACADEMIC_CALENDAR'
          : activeTab === 'DIPLOMA_FEE'
            ? 'DIPLOMA_FEE'
            : 'SKM_FEE';

      const resp = await fetch('/api/extract-rules', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          ruleType,
          pdfBase64: base64,
          fileName: file.name,
        }),
      });

      const json = (await resp.json()) as { extracted?: Record<string, unknown>; error?: string };
      if (!resp.ok || !json.extracted) {
        throw new Error(json.error || 'Failed to extract rules from PDF.');
      }

      if (activeTab === 'CALENDAR') {
        const cal = json.extracted as unknown as Omit<AcademicCalendarConfig, 'id' | 'createdBy' | 'createdAt' | 'updatedAt'>;
        setStagedCalendar({
          academicYear: cal.academicYear || '2026/2027',
          issuedDate: cal.issuedDate || '',
          versionTag: cal.versionTag || `CAL-${Date.now()}`,
          isActive: true,
          semesters: Array.isArray(cal.semesters) ? cal.semesters : [],
        });
      } else {
        const fee = json.extracted as unknown as Omit<FeeScheduleConfig, 'id' | 'createdBy' | 'createdAt' | 'updatedAt'>;
        setStagedFee({
          track: activeTab === 'DIPLOMA_FEE' ? 'DIPLOMA' : 'SKM',
          versionCode: fee.versionCode || `GIS/SY/V-${Date.now()}`,
          effectiveLabel: fee.effectiveLabel || '',
          registrationFee: Number(fee.registrationFee || 0),
          incentiveName: fee.incentiveName || '',
          incentiveAmount: Number(fee.incentiveAmount || 0),
          incentiveNotes: fee.incentiveNotes || '',
          isActive: true,
          programmes: Array.isArray(fee.programmes) ? fee.programmes : [],
        });
      }
      setSuccessMsg(`Extracted structured rules from "${file.name}". Review and edit below before publishing.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'PDF extraction failed.');
    } finally {
      setExtracting(false);
      e.target.value = '';
    }
  };

  const handlePublishCalendar = async () => {
    if (!stagedCalendar) return;
    setPublishing(true);
    setErrorMsg('');
    try {
      const safeId = `cal_${stagedCalendar.versionTag.replace(/[^a-zA-Z0-9_-]/g, '_')}_${Date.now()}`;
      await publishAcademicCalendar({
        id: safeId,
        ...stagedCalendar,
        createdBy: currentUser.uid,
      });
      await logAuditAction({
        actorUid: currentUser.uid,
        actorEmail: currentUser.email,
        actorRole: currentUser.role,
        action: 'PUBLISH_ACADEMIC_CALENDAR',
        targetCollection: 'config_academic_calendars',
        targetId: safeId,
        summary: `Published calendar version ${stagedCalendar.versionTag} (${stagedCalendar.academicYear})`,
      });
      setStagedCalendar(null);
      setSuccessMsg('Published new Academic Calendar version without altering historical contracts.');
      await onRefresh();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to publish calendar.');
    } finally {
      setPublishing(false);
    }
  };

  const handlePublishFeeSchedule = async () => {
    if (!stagedFee) return;
    setPublishing(true);
    setErrorMsg('');
    try {
      const safeId = `fee_${stagedFee.track.toLowerCase()}_${stagedFee.versionCode.replace(/[^a-zA-Z0-9_-]/g, '_')}_${Date.now()}`;
      await publishFeeSchedule({
        id: safeId,
        ...stagedFee,
        createdBy: currentUser.uid,
      });
      await logAuditAction({
        actorUid: currentUser.uid,
        actorEmail: currentUser.email,
        actorRole: currentUser.role,
        action: 'PUBLISH_FEE_SCHEDULE',
        targetCollection: 'config_fee_schedules',
        targetId: safeId,
        summary: `Published ${stagedFee.track} fee schedule ${stagedFee.versionCode}`,
      });
      setStagedFee(null);
      setSuccessMsg(`Published new ${stagedFee.track} fee schedule version (${stagedFee.versionCode}).`);
      await onRefresh();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to publish fee schedule.');
    } finally {
      setPublishing(false);
    }
  };

  const diplomaSchedules = feeSchedules.filter((f) => f.track === 'DIPLOMA');
  const skmSchedules = feeSchedules.filter((f) => f.track === 'SKM');

  const handleTogglePublishedLegacy = async (
    sched: FeeScheduleConfig,
    progCode: string,
    nextLegacy: boolean
  ) => {
    const toggleKey = `${sched.id}:${progCode}`;
    setTogglingLegacyKey(toggleKey);
    setErrorMsg('');
    setSuccessMsg('');
    try {
      const nextProgrammes =
        sched.track === 'DIPLOMA'
          ? (sched.programmes as DiplomaProgrammeRule[]).map((p) =>
              p.code === progCode ? { ...p, isLegacy: nextLegacy } : p
            )
          : (sched.programmes as SkmProgrammeRule[]).map((p) =>
              p.code === progCode ? { ...p, isLegacy: nextLegacy } : p
            );
      await updateFeeScheduleProgrammes(sched.id, nextProgrammes);
      await logAuditAction({
        actorUid: currentUser.uid,
        actorEmail: currentUser.email,
        actorRole: currentUser.role,
        action: 'UPDATE_PROGRAMME_LEGACY_FLAG',
        targetCollection: 'config_fee_schedules',
        targetId: sched.id,
        summary: `${nextLegacy ? 'Marked' : 'Unmarked'} ${sched.track} programme ${progCode} as Legacy / Closed in ${sched.versionCode}.`,
      });
      setSuccessMsg(
        `${progCode} ${nextLegacy ? 'marked as Legacy / Closed (hidden from new intake dropdowns)' : 'restored as an Active intake programme'}.`
      );
      await onRefresh();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to update Legacy / Closed status.');
    } finally {
      setTogglingLegacyKey(null);
    }
  };

  const openLegacyForm = (sched: FeeScheduleConfig) => {
    setErrorMsg('');
    setSuccessMsg('');
    setAddingLegacyScheduleId(sched.id);
    if (sched.track === 'DIPLOMA') {
      setLegacyDipDraft({
        code: '',
        shortCode: '',
        name: '',
        mqaCode: '',
        originalTuition: 0,
        promoTuition: 0,
        semesters: 9,
        uniformFee: 0,
        minSpmCredits: 3,
        isLegacy: true,
      });
    } else {
      setLegacySkmDraft({
        code: '',
        name: '',
        nossCode: '',
        tahap: '3',
        tuitionFee: 0,
        classroomMonths: 9,
        liMonths: 3,
        uniformFee: 0,
        minAge: 15,
        requireNonOku: false,
        isLegacy: true,
      });
    }
  };

  const handleSaveLegacyDiploma = async (sched: FeeScheduleConfig) => {
    if (!isMasterAdmin) return;
    const code = legacyDipDraft.code.trim().toUpperCase();
    const shortCode = legacyDipDraft.shortCode.trim().toUpperCase();
    const name = legacyDipDraft.name.trim();
    const mqaCode = legacyDipDraft.mqaCode.trim();

    if (!code || !shortCode || !name) {
      setErrorMsg('Please fill in Code, Short Acronym, and Programme Name for the legacy Diploma programme.');
      return;
    }

    const existing = sched.programmes as DiplomaProgrammeRule[];
    if (existing.length >= 50) {
      setErrorMsg('This fee schedule has reached the maximum of 50 programmes.');
      return;
    }
    if (existing.some((p) => p.code.trim().toUpperCase() === code)) {
      setErrorMsg(`Programme code "${code}" already exists in ${sched.versionCode}.`);
      return;
    }
    if (existing.some((p) => p.shortCode.trim().toUpperCase() === shortCode)) {
      setErrorMsg(`Short acronym "${shortCode}" already exists in ${sched.versionCode}.`);
      return;
    }

    const newProg: DiplomaProgrammeRule = {
      code,
      shortCode,
      name,
      mqaCode,
      originalTuition: Math.max(0, Number(legacyDipDraft.originalTuition) || 0),
      promoTuition: Math.max(0, Number(legacyDipDraft.promoTuition) || 0),
      semesters: Math.max(1, Math.round(Number(legacyDipDraft.semesters) || 9)),
      uniformFee: Math.max(0, Number(legacyDipDraft.uniformFee) || 0),
      minSpmCredits: Math.max(0, Math.round(Number(legacyDipDraft.minSpmCredits) || 3)),
      isLegacy: true,
    };

    setSavingLegacy(true);
    setErrorMsg('');
    setSuccessMsg('');
    try {
      const nextProgrammes = [...existing, newProg];
      await updateFeeScheduleProgrammes(sched.id, nextProgrammes);
      await logAuditAction({
        actorUid: currentUser.uid,
        actorEmail: currentUser.email,
        actorRole: currentUser.role,
        action: 'ADD_LEGACY_PROGRAMME',
        targetCollection: 'config_fee_schedules',
        targetId: sched.id,
        summary: `Added legacy Diploma programme ${code} (${shortCode} — ${name}) to ${sched.versionCode}.`,
      });
      setAddingLegacyScheduleId(null);
      setSuccessMsg(
        `Added legacy Diploma programme ${code} (${shortCode} — ${name}) as LEGACY / CLOSED. It is now available for migration and bulk mapping.`
      );
      await onRefresh();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to add legacy Diploma programme.');
    } finally {
      setSavingLegacy(false);
    }
  };

  const handleSaveLegacySkm = async (sched: FeeScheduleConfig) => {
    if (!isMasterAdmin) return;
    const code = legacySkmDraft.code.trim().toUpperCase();
    const name = legacySkmDraft.name.trim();
    const nossCode = legacySkmDraft.nossCode.trim();
    const tahap = legacySkmDraft.tahap.trim() || '3';

    if (!code || !name) {
      setErrorMsg('Please fill in Code and Programme Name for the legacy SKM programme.');
      return;
    }

    const existing = sched.programmes as SkmProgrammeRule[];
    if (existing.length >= 50) {
      setErrorMsg('This fee schedule has reached the maximum of 50 programmes.');
      return;
    }
    if (existing.some((p) => p.code.trim().toUpperCase() === code)) {
      setErrorMsg(`Programme code "${code}" already exists in ${sched.versionCode}.`);
      return;
    }

    const newProg: SkmProgrammeRule = {
      code,
      name,
      nossCode,
      tahap,
      tuitionFee: Math.max(0, Number(legacySkmDraft.tuitionFee) || 0),
      classroomMonths: Math.max(0, Math.round(Number(legacySkmDraft.classroomMonths) || 0)),
      liMonths: Math.max(0, Math.round(Number(legacySkmDraft.liMonths) || 0)),
      uniformFee: Math.max(0, Number(legacySkmDraft.uniformFee) || 0),
      minAge: Math.max(13, Math.round(Number(legacySkmDraft.minAge) || 15)),
      requireNonOku: Boolean(legacySkmDraft.requireNonOku),
      isLegacy: true,
    };

    setSavingLegacy(true);
    setErrorMsg('');
    setSuccessMsg('');
    try {
      const nextProgrammes = [...existing, newProg];
      await updateFeeScheduleProgrammes(sched.id, nextProgrammes);
      await logAuditAction({
        actorUid: currentUser.uid,
        actorEmail: currentUser.email,
        actorRole: currentUser.role,
        action: 'ADD_LEGACY_PROGRAMME',
        targetCollection: 'config_fee_schedules',
        targetId: sched.id,
        summary: `Added legacy SKM programme ${code} (${name}) to ${sched.versionCode}.`,
      });
      setAddingLegacyScheduleId(null);
      setSuccessMsg(
        `Added legacy SKM programme ${code} (${name}) as LEGACY / CLOSED. It is now available for migration and bulk mapping.`
      );
      await onRefresh();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to add legacy SKM programme.');
    } finally {
      setSavingLegacy(false);
    }
  };

  const updateStagedSemester = (idx: number, field: keyof CalendarSemesterBlock, val: string) => {
    if (!stagedCalendar) return;
    const next = [...stagedCalendar.semesters];
    next[idx] = { ...next[idx], [field]: val };
    setStagedCalendar({ ...stagedCalendar, semesters: next });
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">Reference Rules &amp; Calendars</h1>
          <p className="text-sm text-slate-600 mt-0.5">
            Upload official GIS PDF circulars for Gemini structured extraction, review in staging, and publish versioned configs.
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-md self-start">
          <button
            type="button"
            onClick={() => { setActiveTab('CALENDAR'); setStagedFee(null); setAddingLegacyScheduleId(null); setErrorMsg(''); setSuccessMsg(''); }}
            className={`px-3 py-1.5 text-xs font-medium rounded whitespace-nowrap cursor-pointer ${
              activeTab === 'CALENDAR' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Academic Calendar
          </button>
          <button
            type="button"
            onClick={() => { setActiveTab('DIPLOMA_FEE'); setStagedCalendar(null); setStagedFee(null); setAddingLegacyScheduleId(null); setErrorMsg(''); setSuccessMsg(''); }}
            className={`px-3 py-1.5 text-xs font-medium rounded whitespace-nowrap cursor-pointer ${
              activeTab === 'DIPLOMA_FEE' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Diploma Fees
          </button>
          <button
            type="button"
            onClick={() => { setActiveTab('SKM_FEE'); setStagedCalendar(null); setStagedFee(null); setAddingLegacyScheduleId(null); setErrorMsg(''); setSuccessMsg(''); }}
            className={`px-3 py-1.5 text-xs font-medium rounded whitespace-nowrap cursor-pointer ${
              activeTab === 'SKM_FEE' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            SKM Fees &amp; X+Y
          </button>
        </div>
      </div>

      {errorMsg && (
        <div className="p-3 bg-rose-50 border border-rose-200 rounded-md flex items-start gap-2 text-xs text-rose-900">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
          <span>{errorMsg}</span>
        </div>
      )}

      {successMsg && (
        <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-md flex items-start gap-2 text-xs text-emerald-900">
          <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-600" />
          <span>{successMsg}</span>
        </div>
      )}

      {/* AI PDF Extraction Bar */}
      <div className="bg-white border border-slate-200 rounded-lg p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded bg-slate-900 text-white flex items-center justify-center shrink-0">
            <FileText className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              AI PDF Rule Extractor ({activeTab === 'CALENDAR' ? 'Academic Calendar' : activeTab === 'DIPLOMA_FEE' ? 'Diploma Fee Schedule' : 'SKM Fee & Duration Schedule'})
            </h2>
            <p className="text-xs text-slate-600 mt-0.5">
              Uploads PDF to the server-side Gemini structured JSON parser (`responseSchema`) and populates an editable staging table.
            </p>
          </div>
        </div>

        <label className="inline-flex items-center gap-2 px-4 py-2 bg-slate-900 text-white text-xs font-medium rounded hover:bg-slate-800 cursor-pointer whitespace-nowrap shrink-0">
          <Upload className="w-4 h-4" />
          <span>{extracting ? 'Extracting PDF...' : 'Upload PDF & Extract'}</span>
          <input
            type="file"
            accept="application/pdf"
            onChange={handlePdfUpload}
            disabled={extracting}
            className="hidden"
          />
        </label>
      </div>

      {/* Staging Editor: Calendar */}
      {stagedCalendar && activeTab === 'CALENDAR' && (
        <div className="bg-white border border-blue-200 rounded-lg p-5 space-y-4">
          <div className="flex items-center justify-between border-b border-slate-200 pb-3">
            <h3 className="text-sm font-semibold text-slate-900">Staging Table — Academic Calendar Preview</h3>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setStagedCalendar(null)}
                className="px-3 py-1.5 text-xs font-medium text-slate-600 border border-slate-200 rounded hover:bg-slate-50 cursor-pointer"
              >
                Discard
              </button>
              <button
                type="button"
                onClick={handlePublishCalendar}
                disabled={publishing}
                className="px-4 py-1.5 text-xs font-medium text-white bg-blue-700 rounded hover:bg-blue-800 disabled:opacity-60 cursor-pointer"
              >
                {publishing ? 'Publishing...' : 'Publish New Calendar Version'}
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Academic Year</label>
              <input
                type="text"
                value={stagedCalendar.academicYear}
                onChange={(e) => setStagedCalendar({ ...stagedCalendar, academicYear: e.target.value })}
                className="w-full px-3 py-1.5 text-sm border border-slate-300 rounded"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Issued Date</label>
              <input
                type="text"
                value={stagedCalendar.issuedDate}
                onChange={(e) => setStagedCalendar({ ...stagedCalendar, issuedDate: e.target.value })}
                className="w-full px-3 py-1.5 text-sm border border-slate-300 rounded"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Version Tag</label>
              <input
                type="text"
                value={stagedCalendar.versionTag}
                onChange={(e) => setStagedCalendar({ ...stagedCalendar, versionTag: e.target.value })}
                className="w-full px-3 py-1.5 text-sm border border-slate-300 rounded font-mono"
              />
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs border-collapse">
              <thead>
                <tr className="bg-slate-50 border-y border-slate-200 text-left text-slate-600">
                  <th className="py-2 px-2">Semester</th>
                  <th className="py-2 px-2">Registration</th>
                  <th className="py-2 px-2">Lecture Part 1</th>
                  <th className="py-2 px-2">Mid-Break</th>
                  <th className="py-2 px-2">Lecture Part 2</th>
                  <th className="py-2 px-2">Study Week</th>
                  <th className="py-2 px-2">Exam</th>
                  <th className="py-2 px-2">Sem Break</th>
                </tr>
              </thead>
              <tbody>
                {stagedCalendar.semesters.map((sem, idx) => (
                  <tr key={idx} className="border-b border-slate-200">
                    <td className="py-2 px-2">
                      <input value={sem.name} onChange={(e) => updateStagedSemester(idx, 'name', e.target.value)} className="w-40 px-2 py-1 border border-slate-200 rounded" />
                    </td>
                    <td className="py-2 px-2">
                      <input value={sem.registrationDay} onChange={(e) => updateStagedSemester(idx, 'registrationDay', e.target.value)} className="w-28 px-2 py-1 border border-slate-200 rounded" />
                    </td>
                    <td className="py-2 px-2">
                      <input value={sem.lecturePart1} onChange={(e) => updateStagedSemester(idx, 'lecturePart1', e.target.value)} className="w-32 px-2 py-1 border border-slate-200 rounded" />
                    </td>
                    <td className="py-2 px-2">
                      <input value={sem.midSemesterBreak} onChange={(e) => updateStagedSemester(idx, 'midSemesterBreak', e.target.value)} className="w-28 px-2 py-1 border border-slate-200 rounded" />
                    </td>
                    <td className="py-2 px-2">
                      <input value={sem.lecturePart2} onChange={(e) => updateStagedSemester(idx, 'lecturePart2', e.target.value)} className="w-32 px-2 py-1 border border-slate-200 rounded" />
                    </td>
                    <td className="py-2 px-2">
                      <input value={sem.studyWeek} onChange={(e) => updateStagedSemester(idx, 'studyWeek', e.target.value)} className="w-28 px-2 py-1 border border-slate-200 rounded" />
                    </td>
                    <td className="py-2 px-2">
                      <input value={sem.examination} onChange={(e) => updateStagedSemester(idx, 'examination', e.target.value)} className="w-28 px-2 py-1 border border-slate-200 rounded" />
                    </td>
                    <td className="py-2 px-2">
                      <input value={sem.semesterBreak} onChange={(e) => updateStagedSemester(idx, 'semesterBreak', e.target.value)} className="w-28 px-2 py-1 border border-slate-200 rounded" />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Staging Editor: Fee Schedules */}
      {stagedFee && activeTab !== 'CALENDAR' && (
        <div className="bg-white border border-blue-200 rounded-lg p-5 space-y-4">
          <div className="flex items-center justify-between border-b border-slate-200 pb-3">
            <h3 className="text-sm font-semibold text-slate-900">
              Staging Table — {stagedFee.track} Fee Schedule Preview
            </h3>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setStagedFee(null)}
                className="px-3 py-1.5 text-xs font-medium text-slate-600 border border-slate-200 rounded hover:bg-slate-50 cursor-pointer"
              >
                Discard
              </button>
              <button
                type="button"
                onClick={handlePublishFeeSchedule}
                disabled={publishing}
                className="px-4 py-1.5 text-xs font-medium text-white bg-blue-700 rounded hover:bg-blue-800 disabled:opacity-60 cursor-pointer"
              >
                {publishing ? 'Publishing...' : 'Publish New Fee Version'}
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Version Code</label>
              <input
                type="text"
                value={stagedFee.versionCode}
                onChange={(e) => setStagedFee({ ...stagedFee, versionCode: e.target.value })}
                className="w-full px-3 py-1.5 text-xs border border-slate-300 rounded font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Registration Fee (RM)</label>
              <input
                type="number"
                value={stagedFee.registrationFee}
                onChange={(e) => setStagedFee({ ...stagedFee, registrationFee: Number(e.target.value) })}
                className="w-full px-3 py-1.5 text-xs border border-slate-300 rounded font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Incentive Name</label>
              <input
                type="text"
                value={stagedFee.incentiveName}
                onChange={(e) => setStagedFee({ ...stagedFee, incentiveName: e.target.value })}
                className="w-full px-3 py-1.5 text-xs border border-slate-300 rounded"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Incentive Amount (RM)</label>
              <input
                type="number"
                value={stagedFee.incentiveAmount}
                onChange={(e) => setStagedFee({ ...stagedFee, incentiveAmount: Number(e.target.value) })}
                className="w-full px-3 py-1.5 text-xs border border-slate-300 rounded font-mono"
              />
            </div>
          </div>

          <div className="overflow-x-auto">
            {stagedFee.track === 'DIPLOMA' ? (
              <table className="w-full text-xs border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-y border-slate-200 text-left">
                    <th className="py-2 px-2">Code</th>
                    <th className="py-2 px-2">Short</th>
                    <th className="py-2 px-2">Programme Name</th>
                    <th className="py-2 px-2">MQA</th>
                    <th className="py-2 px-2 text-right">Orig (RM)</th>
                    <th className="py-2 px-2 text-right">Promo (RM)</th>
                    <th className="py-2 px-2 text-right">Sems</th>
                    <th className="py-2 px-2 text-right">Uniform</th>
                    <th className="py-2 px-2 text-center">Legacy / Closed</th>
                    <th className="py-2 px-2"></th>
                  </tr>
                </thead>
                <tbody>
                  {(stagedFee.programmes as DiplomaProgrammeRule[]).map((p, idx) => (
                    <tr key={idx} className="border-b border-slate-200">
                      <td className="py-1.5 px-2"><input value={p.code} onChange={(e) => { const next = [...stagedFee.programmes] as DiplomaProgrammeRule[]; next[idx] = { ...p, code: e.target.value }; setStagedFee({ ...stagedFee, programmes: next }); }} className="w-12 px-1.5 py-1 border border-slate-200 rounded" /></td>
                      <td className="py-1.5 px-2"><input value={p.shortCode} onChange={(e) => { const next = [...stagedFee.programmes] as DiplomaProgrammeRule[]; next[idx] = { ...p, shortCode: e.target.value }; setStagedFee({ ...stagedFee, programmes: next }); }} className="w-16 px-1.5 py-1 border border-slate-200 rounded" /></td>
                      <td className="py-1.5 px-2"><input value={p.name} onChange={(e) => { const next = [...stagedFee.programmes] as DiplomaProgrammeRule[]; next[idx] = { ...p, name: e.target.value }; setStagedFee({ ...stagedFee, programmes: next }); }} className="w-56 px-1.5 py-1 border border-slate-200 rounded" /></td>
                      <td className="py-1.5 px-2"><input value={p.mqaCode} onChange={(e) => { const next = [...stagedFee.programmes] as DiplomaProgrammeRule[]; next[idx] = { ...p, mqaCode: e.target.value }; setStagedFee({ ...stagedFee, programmes: next }); }} className="w-28 px-1.5 py-1 border border-slate-200 rounded font-mono" /></td>
                      <td className="py-1.5 px-2 text-right"><input type="number" value={p.originalTuition} onChange={(e) => { const next = [...stagedFee.programmes] as DiplomaProgrammeRule[]; next[idx] = { ...p, originalTuition: Number(e.target.value) }; setStagedFee({ ...stagedFee, programmes: next }); }} className="w-24 px-1.5 py-1 border border-slate-200 rounded text-right font-mono" /></td>
                      <td className="py-1.5 px-2 text-right"><input type="number" value={p.promoTuition} onChange={(e) => { const next = [...stagedFee.programmes] as DiplomaProgrammeRule[]; next[idx] = { ...p, promoTuition: Number(e.target.value) }; setStagedFee({ ...stagedFee, programmes: next }); }} className="w-24 px-1.5 py-1 border border-slate-200 rounded text-right font-mono" /></td>
                      <td className="py-1.5 px-2 text-right"><input type="number" value={p.semesters} onChange={(e) => { const next = [...stagedFee.programmes] as DiplomaProgrammeRule[]; next[idx] = { ...p, semesters: Number(e.target.value) }; setStagedFee({ ...stagedFee, programmes: next }); }} className="w-14 px-1.5 py-1 border border-slate-200 rounded text-right font-mono" /></td>
                      <td className="py-1.5 px-2 text-right"><input type="number" value={p.uniformFee} onChange={(e) => { const next = [...stagedFee.programmes] as DiplomaProgrammeRule[]; next[idx] = { ...p, uniformFee: Number(e.target.value) }; setStagedFee({ ...stagedFee, programmes: next }); }} className="w-20 px-1.5 py-1 border border-slate-200 rounded text-right font-mono" /></td>
                      <td className="py-1.5 px-2 text-center">
                        <input
                          type="checkbox"
                          checked={Boolean(p.isLegacy)}
                          onChange={(e) => {
                            const next = [...stagedFee.programmes] as DiplomaProgrammeRule[];
                            next[idx] = { ...p, isLegacy: e.target.checked };
                            setStagedFee({ ...stagedFee, programmes: next });
                          }}
                          title="Mark as Legacy / Closed (hidden from new intake dropdowns)"
                        />
                      </td>
                      <td className="py-1.5 px-2">
                        <button type="button" onClick={() => setStagedFee({ ...stagedFee, programmes: stagedFee.programmes.filter((_, i) => i !== idx) })} className="text-rose-600 hover:text-rose-800 p-1 cursor-pointer">
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <table className="w-full text-xs border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-y border-slate-200 text-left">
                    <th className="py-2 px-2">Code</th>
                    <th className="py-2 px-2">Programme Name</th>
                    <th className="py-2 px-2">NOSS</th>
                    <th className="py-2 px-2">Tahap</th>
                    <th className="py-2 px-2 text-right">Tuition (RM)</th>
                    <th className="py-2 px-2 text-right">X (Class)</th>
                    <th className="py-2 px-2 text-right">Y (LI)</th>
                    <th className="py-2 px-2 text-right">Uniform</th>
                    <th className="py-2 px-2 text-center">Legacy / Closed</th>
                    <th className="py-2 px-2"></th>
                  </tr>
                </thead>
                <tbody>
                  {(stagedFee.programmes as SkmProgrammeRule[]).map((p, idx) => (
                    <tr key={idx} className="border-b border-slate-200">
                      <td className="py-1.5 px-2"><input value={p.code} onChange={(e) => { const next = [...stagedFee.programmes] as SkmProgrammeRule[]; next[idx] = { ...p, code: e.target.value }; setStagedFee({ ...stagedFee, programmes: next }); }} className="w-14 px-1.5 py-1 border border-slate-200 rounded" /></td>
                      <td className="py-1.5 px-2"><input value={p.name} onChange={(e) => { const next = [...stagedFee.programmes] as SkmProgrammeRule[]; next[idx] = { ...p, name: e.target.value }; setStagedFee({ ...stagedFee, programmes: next }); }} className="w-64 px-1.5 py-1 border border-slate-200 rounded" /></td>
                      <td className="py-1.5 px-2"><input value={p.nossCode} onChange={(e) => { const next = [...stagedFee.programmes] as SkmProgrammeRule[]; next[idx] = { ...p, nossCode: e.target.value }; setStagedFee({ ...stagedFee, programmes: next }); }} className="w-32 px-1.5 py-1 border border-slate-200 rounded font-mono" /></td>
                      <td className="py-1.5 px-2"><input value={p.tahap} onChange={(e) => { const next = [...stagedFee.programmes] as SkmProgrammeRule[]; next[idx] = { ...p, tahap: e.target.value }; setStagedFee({ ...stagedFee, programmes: next }); }} className="w-16 px-1.5 py-1 border border-slate-200 rounded" /></td>
                      <td className="py-1.5 px-2 text-right"><input type="number" value={p.tuitionFee} onChange={(e) => { const next = [...stagedFee.programmes] as SkmProgrammeRule[]; next[idx] = { ...p, tuitionFee: Number(e.target.value) }; setStagedFee({ ...stagedFee, programmes: next }); }} className="w-24 px-1.5 py-1 border border-slate-200 rounded text-right font-mono" /></td>
                      <td className="py-1.5 px-2 text-right"><input type="number" value={p.classroomMonths} onChange={(e) => { const next = [...stagedFee.programmes] as SkmProgrammeRule[]; next[idx] = { ...p, classroomMonths: Number(e.target.value) }; setStagedFee({ ...stagedFee, programmes: next }); }} className="w-14 px-1.5 py-1 border border-slate-200 rounded text-right font-mono" /></td>
                      <td className="py-1.5 px-2 text-right"><input type="number" value={p.liMonths} onChange={(e) => { const next = [...stagedFee.programmes] as SkmProgrammeRule[]; next[idx] = { ...p, liMonths: Number(e.target.value) }; setStagedFee({ ...stagedFee, programmes: next }); }} className="w-14 px-1.5 py-1 border border-slate-200 rounded text-right font-mono" /></td>
                      <td className="py-1.5 px-2 text-right"><input type="number" value={p.uniformFee} onChange={(e) => { const next = [...stagedFee.programmes] as SkmProgrammeRule[]; next[idx] = { ...p, uniformFee: Number(e.target.value) }; setStagedFee({ ...stagedFee, programmes: next }); }} className="w-20 px-1.5 py-1 border border-slate-200 rounded text-right font-mono" /></td>
                      <td className="py-1.5 px-2 text-center">
                        <input
                          type="checkbox"
                          checked={Boolean(p.isLegacy)}
                          onChange={(e) => {
                            const next = [...stagedFee.programmes] as SkmProgrammeRule[];
                            next[idx] = { ...p, isLegacy: e.target.checked };
                            setStagedFee({ ...stagedFee, programmes: next });
                          }}
                          title="Mark as Legacy / Closed (hidden from new intake dropdowns)"
                        />
                      </td>
                      <td className="py-1.5 px-2">
                        <button type="button" onClick={() => setStagedFee({ ...stagedFee, programmes: stagedFee.programmes.filter((_, i) => i !== idx) })} className="text-rose-600 hover:text-rose-800 p-1 cursor-pointer">
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
          <button
            type="button"
            onClick={() => {
              if (stagedFee.track === 'DIPLOMA') {
                const blank: DiplomaProgrammeRule = { code: 'D8', shortCode: 'NEW', name: 'New Diploma Programme', mqaCode: 'MQA/FA0000', originalTuition: 24000, promoTuition: 20000, semesters: 9, uniformFee: 0, minSpmCredits: 3 };
                setStagedFee({ ...stagedFee, programmes: [...stagedFee.programmes, blank] });
              } else {
                const blank: SkmProgrammeRule = { code: 'S11', name: 'New SKM Programme', nossCode: '', tahap: '3', tuitionFee: 10000, classroomMonths: 9, liMonths: 3, uniformFee: 0, minAge: 15, requireNonOku: false };
                setStagedFee({ ...stagedFee, programmes: [...stagedFee.programmes, blank] });
              }
            }}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-700 hover:text-blue-800 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" /> Add Programme Row
          </button>
        </div>
      )}

      {/* Published Versions Display */}
      {activeTab === 'CALENDAR' && (
        <div className="space-y-4">
          {calendars.map((cal) => (
            <div key={cal.id} className="bg-white border border-slate-200 rounded-lg p-5">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-200">
                <div className="flex items-center gap-2.5">
                  <Calendar className="w-4 h-4 text-slate-700" />
                  <span className="font-semibold text-sm text-slate-900">
                    Academic Calendar {cal.academicYear}
                  </span>
                  <span className="text-xs text-slate-500">·</span>
                  <span className="text-xs font-mono text-slate-600">{cal.versionTag}</span>
                  <span className="text-xs text-slate-500">· Issued {cal.issuedDate}</span>
                </div>
                <span className={`text-xs font-medium ${cal.isActive ? 'text-emerald-700' : 'text-slate-500'}`}>
                  {cal.isActive ? 'Active Schedule' : 'Archived Version'}
                </span>
              </div>

              <div className="mt-4 overflow-x-auto">
                <table className="w-full text-xs border-collapse">
                  <thead>
                    <tr className="bg-slate-50 border-y border-slate-200 text-left text-slate-600">
                      <th className="py-2 px-3">Semester</th>
                      <th className="py-2 px-3">Registration</th>
                      <th className="py-2 px-3">Lecture Part 1</th>
                      <th className="py-2 px-3">Mid-Sem Break</th>
                      <th className="py-2 px-3">Lecture Part 2</th>
                      <th className="py-2 px-3">Study Week</th>
                      <th className="py-2 px-3">Examination</th>
                      <th className="py-2 px-3">Sem Break</th>
                    </tr>
                  </thead>
                  <tbody>
                    {cal.semesters.map((s, i) => (
                      <tr key={i} className="border-b border-slate-100">
                        <td className="py-2.5 px-3 font-medium text-slate-900">{s.name}</td>
                        <td className="py-2.5 px-3 tabular-nums text-slate-700">{s.registrationDay}</td>
                        <td className="py-2.5 px-3 tabular-nums text-slate-700">{s.lecturePart1}</td>
                        <td className="py-2.5 px-3 tabular-nums text-slate-700">{s.midSemesterBreak || '-'}</td>
                        <td className="py-2.5 px-3 tabular-nums text-slate-700">{s.lecturePart2 || '-'}</td>
                        <td className="py-2.5 px-3 tabular-nums text-slate-700">{s.studyWeek}</td>
                        <td className="py-2.5 px-3 tabular-nums text-slate-700">{s.examination}</td>
                        <td className="py-2.5 px-3 tabular-nums text-slate-700">{s.semesterBreak}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="mt-3 pt-3 border-t border-slate-100 text-xs text-slate-600">
                <span className="font-medium text-slate-800">Gazetted &amp; Tentative (*) Holidays: </span>
                {cal.semesters.flatMap((s) => s.holidays || []).map((h, i) => (
                  <span key={i} className="inline-block mr-3">
                    {h.date} — {h.name}{h.isTentative ? '*' : ''}
                  </span>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}

      {activeTab === 'DIPLOMA_FEE' && (
        <div className="space-y-4">
          {diplomaSchedules.map((sched) => (
            <div key={sched.id} className="bg-white border border-slate-200 rounded-lg p-5">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-200">
                <div>
                  <span className="font-semibold text-sm text-slate-900 font-mono">{sched.versionCode}</span>
                  <span className="text-xs text-slate-500 ml-2">· {sched.effectiveLabel}</span>
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  <div className="text-xs text-slate-700 tabular-nums">
                    Reg Fee: <span className="font-semibold">{formatRM(sched.registrationFee)}</span>
                    <span className="mx-2 text-slate-300">|</span>
                    {sched.incentiveName}: <span className="font-semibold">{formatRM(sched.incentiveAmount)}</span>
                  </div>
                  {isMasterAdmin && (
                    <button
                      type="button"
                      onClick={() => openLegacyForm(sched)}
                      disabled={savingLegacy}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-800 bg-slate-100 border border-slate-300 rounded hover:bg-slate-200 disabled:opacity-60 cursor-pointer whitespace-nowrap"
                    >
                      <Plus className="w-3.5 h-3.5" /> Add Legacy / Historical Programme
                    </button>
                  )}
                </div>
              </div>
              <p className="text-xs text-slate-600 mt-2">{sched.incentiveNotes}</p>

              <div className="mt-3 overflow-x-auto">
                <table className="w-full text-xs border-collapse">
                  <thead>
                    <tr className="bg-slate-50 border-y border-slate-200 text-left text-slate-600">
                      <th className="py-2 px-3">Code</th>
                      <th className="py-2 px-3">Acronym</th>
                      <th className="py-2 px-3">Programme</th>
                      <th className="py-2 px-3">MQA Code</th>
                      <th className="py-2 px-3 text-right">Original Fee</th>
                      <th className="py-2 px-3 text-right">Promo 2026</th>
                      <th className="py-2 px-3 text-right">Semesters</th>
                      <th className="py-2 px-3 text-right">Uniform</th>
                      <th className="py-2 px-3 text-center">Legacy / Closed</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(sched.programmes as DiplomaProgrammeRule[]).map((p) => {
                      const toggleKey = `${sched.id}:${p.code}`;
                      return (
                        <tr key={p.code} className={`border-b border-slate-100 ${p.isLegacy ? 'bg-slate-50/70' : ''}`}>
                          <td className="py-2 px-3 font-mono">{p.code}</td>
                          <td className="py-2 px-3 font-semibold text-slate-900">{p.shortCode}</td>
                          <td className="py-2 px-3 text-slate-800">
                            <span>{p.name}</span>
                            {p.isLegacy && (
                              <span className="ml-2 inline-flex items-center px-1.5 py-0.5 rounded bg-slate-200 text-slate-700 text-[10px] font-semibold">
                                LEGACY / CLOSED
                              </span>
                            )}
                          </td>
                          <td className="py-2 px-3 font-mono text-slate-600">{p.mqaCode}</td>
                          <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-600">{formatRM(p.originalTuition)}</td>
                          <td className="py-2 px-3 text-right font-mono tabular-nums font-semibold text-slate-900">{formatRM(p.promoTuition)}</td>
                          <td className="py-2 px-3 text-right tabular-nums">{p.semesters}</td>
                          <td className="py-2 px-3 text-right font-mono tabular-nums">{formatRM(p.uniformFee)}</td>
                          <td className="py-2 px-3 text-center">
                            <label className="inline-flex items-center gap-1.5 cursor-pointer text-[11px] text-slate-700">
                              <input
                                type="checkbox"
                                checked={Boolean(p.isLegacy)}
                                disabled={togglingLegacyKey === toggleKey}
                                onChange={(e) => handleTogglePublishedLegacy(sched, p.code, e.target.checked)}
                              />
                              <span>{p.isLegacy ? 'Closed' : 'Active'}</span>
                            </label>
                          </td>
                        </tr>
                      );
                    })}
                    {isMasterAdmin && addingLegacyScheduleId === sched.id && (
                      <>
                        <tr className="bg-amber-50/70 border-t border-amber-200">
                          <td className="py-2 px-2">
                            <input
                              type="text"
                              placeholder="D-OLD1"
                              value={legacyDipDraft.code}
                              onChange={(e) => setLegacyDipDraft({ ...legacyDipDraft, code: e.target.value })}
                              className="w-20 px-2 py-1 border border-slate-300 rounded font-mono bg-white"
                            />
                          </td>
                          <td className="py-2 px-2">
                            <input
                              type="text"
                              placeholder="DLM"
                              value={legacyDipDraft.shortCode}
                              onChange={(e) => setLegacyDipDraft({ ...legacyDipDraft, shortCode: e.target.value })}
                              className="w-16 px-2 py-1 border border-slate-300 rounded font-mono bg-white"
                            />
                          </td>
                          <td className="py-2 px-2">
                            <input
                              type="text"
                              placeholder="Historical Diploma Programme Name"
                              value={legacyDipDraft.name}
                              onChange={(e) => setLegacyDipDraft({ ...legacyDipDraft, name: e.target.value })}
                              className="w-56 px-2 py-1 border border-slate-300 rounded bg-white"
                            />
                          </td>
                          <td className="py-2 px-2">
                            <input
                              type="text"
                              placeholder="MQA/FA0000"
                              value={legacyDipDraft.mqaCode}
                              onChange={(e) => setLegacyDipDraft({ ...legacyDipDraft, mqaCode: e.target.value })}
                              className="w-28 px-2 py-1 border border-slate-300 rounded font-mono bg-white"
                            />
                          </td>
                          <td className="py-2 px-2 text-right">
                            <input
                              type="number"
                              min={0}
                              value={legacyDipDraft.originalTuition}
                              onChange={(e) => setLegacyDipDraft({ ...legacyDipDraft, originalTuition: Number(e.target.value) })}
                              className="w-24 px-2 py-1 border border-slate-300 rounded text-right font-mono bg-white"
                            />
                          </td>
                          <td className="py-2 px-2 text-right">
                            <input
                              type="number"
                              min={0}
                              value={legacyDipDraft.promoTuition}
                              onChange={(e) => setLegacyDipDraft({ ...legacyDipDraft, promoTuition: Number(e.target.value) })}
                              className="w-24 px-2 py-1 border border-slate-300 rounded text-right font-mono bg-white"
                            />
                          </td>
                          <td className="py-2 px-2 text-right">
                            <input
                              type="number"
                              min={1}
                              value={legacyDipDraft.semesters}
                              onChange={(e) => setLegacyDipDraft({ ...legacyDipDraft, semesters: Number(e.target.value) })}
                              className="w-14 px-2 py-1 border border-slate-300 rounded text-right font-mono bg-white"
                            />
                          </td>
                          <td className="py-2 px-2 text-right">
                            <input
                              type="number"
                              min={0}
                              value={legacyDipDraft.uniformFee}
                              onChange={(e) => setLegacyDipDraft({ ...legacyDipDraft, uniformFee: Number(e.target.value) })}
                              className="w-20 px-2 py-1 border border-slate-300 rounded text-right font-mono bg-white"
                            />
                          </td>
                          <td className="py-2 px-2 text-center">
                            <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-slate-200 text-slate-700 text-[10px] font-semibold whitespace-nowrap">
                              LEGACY / CLOSED
                            </span>
                          </td>
                        </tr>
                        <tr className="bg-amber-50/70 border-b border-amber-200">
                          <td colSpan={9} className="py-2 px-3">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="text-[11px] text-slate-600">
                                Locked as <strong>LEGACY / CLOSED</strong> — available for Excel migration and bulk mapping, hidden from new intake registration.
                              </span>
                              <div className="flex items-center gap-2">
                                <button
                                  type="button"
                                  onClick={() => setAddingLegacyScheduleId(null)}
                                  disabled={savingLegacy}
                                  className="px-3 py-1 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded hover:bg-slate-50 cursor-pointer"
                                >
                                  Cancel
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleSaveLegacyDiploma(sched)}
                                  disabled={savingLegacy}
                                  className="px-3.5 py-1 text-xs font-medium text-white bg-slate-900 rounded hover:bg-slate-800 disabled:opacity-60 cursor-pointer"
                                >
                                  {savingLegacy ? 'Saving...' : 'Save Legacy Programme'}
                                </button>
                              </div>
                            </div>
                          </td>
                        </tr>
                      </>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          ))}
        </div>
      )}

      {activeTab === 'SKM_FEE' && (
        <div className="space-y-4">
          {skmSchedules.map((sched) => (
            <div key={sched.id} className="bg-white border border-slate-200 rounded-lg p-5">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-200">
                <div>
                  <span className="font-semibold text-sm text-slate-900 font-mono">{sched.versionCode}</span>
                  <span className="text-xs text-slate-500 ml-2">· {sched.effectiveLabel}</span>
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  <div className="text-xs text-slate-700 tabular-nums">
                    One-time Reg Fee: <span className="font-semibold">{formatRM(sched.registrationFee)}</span>
                  </div>
                  {isMasterAdmin && (
                    <button
                      type="button"
                      onClick={() => openLegacyForm(sched)}
                      disabled={savingLegacy}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-800 bg-slate-100 border border-slate-300 rounded hover:bg-slate-200 disabled:opacity-60 cursor-pointer whitespace-nowrap"
                    >
                      <Plus className="w-3.5 h-3.5" /> Add Legacy / Historical Programme
                    </button>
                  )}
                </div>
              </div>
              <p className="text-xs text-slate-600 mt-2">{sched.incentiveNotes}</p>

              <div className="mt-3 overflow-x-auto">
                <table className="w-full text-xs border-collapse">
                  <thead>
                    <tr className="bg-slate-50 border-y border-slate-200 text-left text-slate-600">
                      <th className="py-2 px-3">Code</th>
                      <th className="py-2 px-3">Programme</th>
                      <th className="py-2 px-3">NOSS</th>
                      <th className="py-2 px-3">Tahap</th>
                      <th className="py-2 px-3 text-right">Tuition Fee</th>
                      <th className="py-2 px-3 text-right">X + Y Mos</th>
                      <th className="py-2 px-3 text-right">Uniform</th>
                      <th className="py-2 px-3">Entry Gate</th>
                      <th className="py-2 px-3 text-center">Legacy / Closed</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(sched.programmes as SkmProgrammeRule[]).map((p) => {
                      const toggleKey = `${sched.id}:${p.code}`;
                      return (
                        <tr key={p.code} className={`border-b border-slate-100 ${p.isLegacy ? 'bg-slate-50/70' : ''}`}>
                          <td className="py-2 px-3 font-mono font-semibold">{p.code}</td>
                          <td className="py-2 px-3 text-slate-900">
                            <span>{p.name}</span>
                            {p.isLegacy && (
                              <span className="ml-2 inline-flex items-center px-1.5 py-0.5 rounded bg-slate-200 text-slate-700 text-[10px] font-semibold">
                                LEGACY / CLOSED
                              </span>
                            )}
                          </td>
                          <td className="py-2 px-3 font-mono text-slate-600">{p.nossCode}</td>
                          <td className="py-2 px-3">{p.tahap}</td>
                          <td className="py-2 px-3 text-right font-mono tabular-nums font-semibold">{formatRM(p.tuitionFee)}</td>
                          <td className="py-2 px-3 text-right font-mono tabular-nums">{p.classroomMonths} + {p.liMonths} mos</td>
                          <td className="py-2 px-3 text-right font-mono tabular-nums">{formatRM(p.uniformFee)}</td>
                          <td className="py-2 px-3 text-slate-600">
                            Age &ge; {p.minAge}{p.requireNonOku ? ', Non-OKU' : ', OKU disclosure'}
                          </td>
                          <td className="py-2 px-3 text-center">
                            <label className="inline-flex items-center gap-1.5 cursor-pointer text-[11px] text-slate-700">
                              <input
                                type="checkbox"
                                checked={Boolean(p.isLegacy)}
                                disabled={togglingLegacyKey === toggleKey}
                                onChange={(e) => handleTogglePublishedLegacy(sched, p.code, e.target.checked)}
                              />
                              <span>{p.isLegacy ? 'Closed' : 'Active'}</span>
                            </label>
                          </td>
                        </tr>
                      );
                    })}
                    {isMasterAdmin && addingLegacyScheduleId === sched.id && (
                      <>
                        <tr className="bg-amber-50/70 border-t border-amber-200">
                          <td className="py-2 px-2">
                            <input
                              type="text"
                              placeholder="S-OLD1"
                              value={legacySkmDraft.code}
                              onChange={(e) => setLegacySkmDraft({ ...legacySkmDraft, code: e.target.value })}
                              className="w-20 px-2 py-1 border border-slate-300 rounded font-mono bg-white"
                            />
                          </td>
                          <td className="py-2 px-2">
                            <input
                              type="text"
                              placeholder="Historical SKM Programme Name"
                              value={legacySkmDraft.name}
                              onChange={(e) => setLegacySkmDraft({ ...legacySkmDraft, name: e.target.value })}
                              className="w-56 px-2 py-1 border border-slate-300 rounded bg-white"
                            />
                          </td>
                          <td className="py-2 px-2">
                            <input
                              type="text"
                              placeholder="NOSS Code"
                              value={legacySkmDraft.nossCode}
                              onChange={(e) => setLegacySkmDraft({ ...legacySkmDraft, nossCode: e.target.value })}
                              className="w-28 px-2 py-1 border border-slate-300 rounded font-mono bg-white"
                            />
                          </td>
                          <td className="py-2 px-2">
                            <input
                              type="text"
                              placeholder="3"
                              value={legacySkmDraft.tahap}
                              onChange={(e) => setLegacySkmDraft({ ...legacySkmDraft, tahap: e.target.value })}
                              className="w-16 px-2 py-1 border border-slate-300 rounded bg-white"
                            />
                          </td>
                          <td className="py-2 px-2 text-right">
                            <input
                              type="number"
                              min={0}
                              value={legacySkmDraft.tuitionFee}
                              onChange={(e) => setLegacySkmDraft({ ...legacySkmDraft, tuitionFee: Number(e.target.value) })}
                              className="w-24 px-2 py-1 border border-slate-300 rounded text-right font-mono bg-white"
                            />
                          </td>
                          <td className="py-2 px-2 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1">
                              <input
                                type="number"
                                min={0}
                                title="Classroom Months (X)"
                                aria-label="Classroom Months (X)"
                                value={legacySkmDraft.classroomMonths}
                                onChange={(e) => setLegacySkmDraft({ ...legacySkmDraft, classroomMonths: Number(e.target.value) })}
                                className="w-12 px-1.5 py-1 border border-slate-300 rounded text-right font-mono bg-white"
                              />
                              <span className="text-slate-400">+</span>
                              <input
                                type="number"
                                min={0}
                                title="LI Months (Y)"
                                aria-label="LI Months (Y)"
                                value={legacySkmDraft.liMonths}
                                onChange={(e) => setLegacySkmDraft({ ...legacySkmDraft, liMonths: Number(e.target.value) })}
                                className="w-12 px-1.5 py-1 border border-slate-300 rounded text-right font-mono bg-white"
                              />
                            </div>
                          </td>
                          <td className="py-2 px-2 text-right">
                            <input
                              type="number"
                              min={0}
                              value={legacySkmDraft.uniformFee}
                              onChange={(e) => setLegacySkmDraft({ ...legacySkmDraft, uniformFee: Number(e.target.value) })}
                              className="w-20 px-2 py-1 border border-slate-300 rounded text-right font-mono bg-white"
                            />
                          </td>
                          <td className="py-2 px-2 whitespace-nowrap">
                            <div className="flex items-center gap-2">
                              <label className="inline-flex items-center gap-1 text-[11px] text-slate-600">
                                <span>Age</span>
                                <input
                                  type="number"
                                  min={13}
                                  value={legacySkmDraft.minAge}
                                  onChange={(e) => setLegacySkmDraft({ ...legacySkmDraft, minAge: Number(e.target.value) })}
                                  className="w-12 px-1.5 py-1 border border-slate-300 rounded text-right font-mono bg-white"
                                />
                              </label>
                              <label className="inline-flex items-center gap-1 text-[11px] text-slate-700 cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={legacySkmDraft.requireNonOku}
                                  onChange={(e) => setLegacySkmDraft({ ...legacySkmDraft, requireNonOku: e.target.checked })}
                                />
                                <span>Non-OKU</span>
                              </label>
                            </div>
                          </td>
                          <td className="py-2 px-2 text-center">
                            <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-slate-200 text-slate-700 text-[10px] font-semibold whitespace-nowrap">
                              LEGACY / CLOSED
                            </span>
                          </td>
                        </tr>
                        <tr className="bg-amber-50/70 border-b border-amber-200">
                          <td colSpan={9} className="py-2 px-3">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="text-[11px] text-slate-600">
                                Locked as <strong>LEGACY / CLOSED</strong> — available for Excel migration and bulk mapping, hidden from new intake registration.
                              </span>
                              <div className="flex items-center gap-2">
                                <button
                                  type="button"
                                  onClick={() => setAddingLegacyScheduleId(null)}
                                  disabled={savingLegacy}
                                  className="px-3 py-1 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded hover:bg-slate-50 cursor-pointer"
                                >
                                  Cancel
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleSaveLegacySkm(sched)}
                                  disabled={savingLegacy}
                                  className="px-3.5 py-1 text-xs font-medium text-white bg-slate-900 rounded hover:bg-slate-800 disabled:opacity-60 cursor-pointer"
                                >
                                  {savingLegacy ? 'Saving...' : 'Save Legacy Programme'}
                                </button>
                              </div>
                            </div>
                          </td>
                        </tr>
                      </>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
