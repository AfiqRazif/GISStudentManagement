import React, { useEffect, useState } from 'react';
import { Building2, Database, KeyRound, Save, Shield, Trash2, Upload, Users, History, CheckCircle2, AlertCircle } from 'lucide-react';
import { ALL_ROLES, ROLE_LABELS } from '../lib/rbac';
import {
  clearDemoGisData,
  fetchAllUsers,
  fetchAuditLogs,
  logAuditAction,
  saveInstitutionalSettings,
  seedDemoGisData,
  updateUserAccountRole,
  uploadAssetFile,
} from '../services/firestoreService';
import { AuditLog, InstitutionalSettings, PrintSignatureMode, RefCounters, UserAccount, UserRole } from '../types/gis';

interface AdminSettingsModuleProps {
  currentUser: UserAccount;
  settings: InstitutionalSettings;
  refCounters: RefCounters;
  onRefresh: () => Promise<void>;
}

type AdminTab = 'INSTITUTIONAL' | 'USERS' | 'AUDIT';

export const AdminSettingsModule: React.FC<AdminSettingsModuleProps> = ({
  currentUser,
  settings,
  refCounters,
  onRefresh,
}) => {
  const [tab, setTab] = useState<AdminTab>('INSTITUTIONAL');
  const [form, setForm] = useState<InstitutionalSettings>(settings);
  const [users, setUsers] = useState<UserAccount[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);
  const [saving, setSaving] = useState(false);
  const [seeding, setSeeding] = useState(false);
  const [clearingDemo, setClearingDemo] = useState(false);
  const [confirmClearOpen, setConfirmClearOpen] = useState(false);
  const [resetCountersOnClear, setResetCountersOnClear] = useState(true);
  const [uploadingAsset, setUploadingAsset] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  useEffect(() => {
    setForm(settings);
  }, [settings]);

  useEffect(() => {
    if (tab === 'USERS') {
      fetchAllUsers().then(setUsers).catch((e) => setErrorMsg(String(e)));
    } else if (tab === 'AUDIT') {
      fetchAuditLogs().then(setAuditLogs).catch((e) => setErrorMsg(String(e)));
    }
  }, [tab]);

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setStatusMsg('');
    setErrorMsg('');
    try {
      await saveInstitutionalSettings(form, currentUser.uid);
      await logAuditAction({
        actorUid: currentUser.uid,
        actorEmail: currentUser.email,
        actorRole: currentUser.role,
        action: 'UPDATE_INSTITUTIONAL_SETTINGS',
        targetCollection: 'settings',
        targetId: 'institutional',
        summary: 'Updated GIS institutional defaults, signatories, or digital assets.',
      });
      setStatusMsg('Institutional settings saved to Firestore.');
      await onRefresh();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to save institutional settings.');
    } finally {
      setSaving(false);
    }
  };

  const handleUploadAsset = async (
    assetKey: keyof InstitutionalSettings['assets'],
    file: File | undefined
  ) => {
    if (!file) return;
    setUploadingAsset(assetKey);
    setErrorMsg('');
    try {
      let url = '';
      try {
        url = await uploadAssetFile('signatures', file);
      } catch {
        // Fallback to compact PNG data URL if Storage CORS/bucket is unavailable
        url = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result || ''));
          reader.onerror = () => reject(new Error('Failed to read image file.'));
          reader.readAsDataURL(file);
        });
      }
      setForm((prev) => ({
        ...prev,
        assets: { ...prev.assets, [assetKey]: url },
      }));
      setStatusMsg(`Loaded ${assetKey} asset. Click "Save Institutional Settings" to persist.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Asset upload failed.');
    } finally {
      setUploadingAsset(null);
    }
  };

  const handleUpdateUserRole = async (target: UserAccount, nextRole: UserRole, nextStatus: 'ACTIVE' | 'DISABLED') => {
    setErrorMsg('');
    setStatusMsg('');
    try {
      await updateUserAccountRole(target.uid, {
        role: nextRole,
        status: nextStatus,
        assignedProgrammes: target.assignedProgrammes || [],
        assignedBatches: target.assignedBatches || [],
      });
      await logAuditAction({
        actorUid: currentUser.uid,
        actorEmail: currentUser.email,
        actorRole: currentUser.role,
        action: 'UPDATE_USER_ROLE',
        targetCollection: 'users',
        targetId: target.uid,
        summary: `Set ${target.email} role=${nextRole}, status=${nextStatus}`,
      });
      setUsers((prev) => prev.map((u) => (u.uid === target.uid ? { ...u, role: nextRole, status: nextStatus } : u)));
      setStatusMsg(`Updated role for ${target.email} to ${ROLE_LABELS[nextRole]}.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to update user role.');
    }
  };

  const handleSeedDemo = async () => {
    if (currentUser.role !== 'MASTER_ADMIN') return;
    setSeeding(true);
    setErrorMsg('');
    setStatusMsg('');
    try {
      const res = await seedDemoGisData(currentUser.uid, currentUser.email);
      setStatusMsg(`Loaded GIS Demo Data: institutional defaults, 2026/2027 calendar, fee schedules, ${res.diplomaCount} Diploma students, and ${res.skmCount} SKM trainees.`);
      await onRefresh();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to load demo GIS data.');
    } finally {
      setSeeding(false);
    }
  };

  const handleClearDemo = async () => {
    if (currentUser.role !== 'MASTER_ADMIN') return;
    setClearingDemo(true);
    setErrorMsg('');
    setStatusMsg('');
    try {
      const res = await clearDemoGisData(currentUser.uid, currentUser.email, {
        resetRefCounters: resetCountersOnClear,
      });
      setConfirmClearOpen(false);
      setStatusMsg(
        `Cleared demo cohort: ${res.diplomaDeleted} Diploma student(s), ${res.skmDeleted} SKM trainee(s), and ${res.txDeleted} payment transaction(s)${res.countersReset ? ' (reference counters reset to 0)' : ''}. Institutional settings, calendars, and fee schedules were preserved.`
      );
      await onRefresh();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to clear demo students.');
    } finally {
      setClearingDemo(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">Institutional Settings &amp; Administration</h1>
          <p className="text-sm text-slate-600 mt-0.5">
            Manage GIS campus details, signatories, digital stamps, 7-tier staff RBAC, and system audit logs.
          </p>
        </div>

        {currentUser.role === 'MASTER_ADMIN' && (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleSeedDemo}
              disabled={seeding || clearingDemo}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-blue-700 rounded hover:bg-blue-800 disabled:opacity-60 cursor-pointer whitespace-nowrap"
            >
              <Database className="w-3.5 h-3.5" />
              <span>{seeding ? 'Seeding GIS Data...' : 'Load Demo GIS Data'}</span>
            </button>
            <button
              type="button"
              onClick={() => setConfirmClearOpen((prev) => !prev)}
              disabled={seeding || clearingDemo}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-rose-700 bg-rose-50 border border-rose-300 rounded hover:bg-rose-100 disabled:opacity-60 cursor-pointer whitespace-nowrap"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>{clearingDemo ? 'Clearing Demo Students...' : 'Clear Demo Students'}</span>
            </button>
          </div>
        )}
      </div>

      {confirmClearOpen && currentUser.role === 'MASTER_ADMIN' && (
        <div className="p-4 bg-rose-50 border border-rose-200 rounded-lg space-y-3">
          <div className="text-xs text-rose-950 space-y-1">
            <div className="font-semibold">Confirm Clear Demo Students</div>
            <p className="text-rose-800">
              This will permanently delete only the seeded demo Diploma and SKM student records (and any payment transactions under them). Institutional settings, academic calendars, fee schedules, and real student records will not be touched.
            </p>
          </div>
          <label className="inline-flex items-center gap-2 text-xs text-rose-950 cursor-pointer">
            <input
              type="checkbox"
              checked={resetCountersOnClear}
              onChange={(e) => setResetCountersOnClear(e.target.checked)}
            />
            <span>Reset document reference counters (settings/refCounters) back to 0</span>
          </label>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleClearDemo}
              disabled={clearingDemo}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-white bg-rose-700 rounded hover:bg-rose-800 disabled:opacity-60 cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>{clearingDemo ? 'Clearing...' : 'Yes, Delete Demo Students'}</span>
            </button>
            <button
              type="button"
              onClick={() => setConfirmClearOpen(false)}
              disabled={clearingDemo}
              className="px-3.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded hover:bg-slate-50 cursor-pointer"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-md w-fit">
        <button
          type="button"
          onClick={() => setTab('INSTITUTIONAL')}
          className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded cursor-pointer ${
            tab === 'INSTITUTIONAL' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <Building2 className="w-3.5 h-3.5" /> Institutional &amp; Signatories
        </button>
        <button
          type="button"
          onClick={() => setTab('USERS')}
          className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded cursor-pointer ${
            tab === 'USERS' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <Users className="w-3.5 h-3.5" /> User &amp; Role Management
        </button>
        <button
          type="button"
          onClick={() => setTab('AUDIT')}
          className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded cursor-pointer ${
            tab === 'AUDIT' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <History className="w-3.5 h-3.5" /> Audit Logs
        </button>
      </div>

      {statusMsg && (
        <div className="p-3 bg-emerald-50 border border-emerald-200 rounded flex items-center gap-2 text-xs text-emerald-900">
          <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
          <span>{statusMsg}</span>
        </div>
      )}
      {errorMsg && (
        <div className="p-3 bg-rose-50 border border-rose-200 rounded flex items-center gap-2 text-xs text-rose-900">
          <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {tab === 'INSTITUTIONAL' && (
        <form onSubmit={handleSaveSettings} className="space-y-6">
          <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
            <h2 className="text-sm font-semibold text-slate-900 border-b border-slate-200 pb-2">
              Institution Identity &amp; Bank Account
            </h2>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Institution Name</label>
                <input
                  value={form.institutionName}
                  onChange={(e) => setForm({ ...form, institutionName: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">NZ Academy Reg. No.</label>
                <input
                  value={form.registrationNo}
                  onChange={(e) => setForm({ ...form, registrationNo: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded font-mono"
                />
              </div>
              <div className="md:col-span-2">
                <label className="block text-xs font-medium text-slate-700 mb-1">Campus Address</label>
                <input
                  value={form.campusAddress}
                  onChange={(e) => setForm({ ...form, campusAddress: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Tel</label>
                <input value={form.tel} onChange={(e) => setForm({ ...form, tel: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-300 rounded font-mono" />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Fax</label>
                <input value={form.fax} onChange={(e) => setForm({ ...form, fax: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-300 rounded font-mono" />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Website</label>
                <input value={form.website} onChange={(e) => setForm({ ...form, website: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-300 rounded" />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Email</label>
                <input value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-300 rounded" />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Bank Name</label>
                <input value={form.bankName} onChange={(e) => setForm({ ...form, bankName: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-300 rounded" />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Bank Account Number</label>
                <input value={form.bankAccountNo} onChange={(e) => setForm({ ...form, bankAccountNo: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-300 rounded font-mono" />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Account Holder</label>
                <input value={form.bankAccountHolder} onChange={(e) => setForm({ ...form, bankAccountHolder: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-300 rounded" />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Default Document Print Mode</label>
                <select
                  value={form.defaultPrintMode}
                  onChange={(e) => setForm({ ...form, defaultPrintMode: e.target.value as PrintSignatureMode })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded bg-white"
                >
                  <option value="SIGN_AND_STAMP">Digital Sign + Official Stamp</option>
                  <option value="SIGN_ONLY">Digital Sign Only</option>
                  <option value="WET_INK">Blank for Wet-Ink Signature</option>
                </select>
              </div>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
            <h2 className="text-sm font-semibold text-slate-900 border-b border-slate-200 pb-2">
              Official Signatories &amp; Digital Stamp Assets (PNG)
            </h2>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Registrar (Admission &amp; Records)</label>
                <input
                  value={form.signatories.registrar}
                  onChange={(e) => setForm({ ...form, signatories: { ...form.signatories, registrar: e.target.value } })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded"
                />
                <div className="mt-2 flex items-center gap-3">
                  <label className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-slate-300 rounded hover:bg-slate-50 cursor-pointer">
                    <Upload className="w-3.5 h-3.5" />
                    <span>{uploadingAsset === 'registrarSignUrl' ? 'Uploading...' : 'Upload Signature PNG'}</span>
                    <input type="file" accept="image/png,image/webp" onChange={(e) => handleUploadAsset('registrarSignUrl', e.target.files?.[0])} className="hidden" />
                  </label>
                  {form.assets.registrarSignUrl && (
                    <img src={form.assets.registrarSignUrl} alt="Registrar Signature" className="h-9 object-contain border border-slate-200 rounded px-2 bg-white" />
                  )}
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Pegawai Unit Kemasukan dan Rekod Pelajar</label>
                <input
                  value={form.signatories.admissionOfficer}
                  onChange={(e) => setForm({ ...form, signatories: { ...form.signatories, admissionOfficer: e.target.value } })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded"
                />
                <div className="mt-2 flex items-center gap-3">
                  <label className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-slate-300 rounded hover:bg-slate-50 cursor-pointer">
                    <Upload className="w-3.5 h-3.5" />
                    <span>{uploadingAsset === 'admissionOfficerSignUrl' ? 'Uploading...' : 'Upload Signature PNG'}</span>
                    <input type="file" accept="image/png,image/webp" onChange={(e) => handleUploadAsset('admissionOfficerSignUrl', e.target.files?.[0])} className="hidden" />
                  </label>
                  {form.assets.admissionOfficerSignUrl && (
                    <img src={form.assets.admissionOfficerSignUrl} alt="Admission Officer Signature" className="h-9 object-contain border border-slate-200 rounded px-2 bg-white" />
                  )}
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Head of Diploma</label>
                <input
                  value={form.signatories.headOfDiploma}
                  onChange={(e) => setForm({ ...form, signatories: { ...form.signatories, headOfDiploma: e.target.value } })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded"
                />
                <div className="mt-2 flex items-center gap-3">
                  <label className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-slate-300 rounded hover:bg-slate-50 cursor-pointer">
                    <Upload className="w-3.5 h-3.5" />
                    <span>{uploadingAsset === 'headOfDiplomaSignUrl' ? 'Uploading...' : 'Upload Signature PNG'}</span>
                    <input type="file" accept="image/png,image/webp" onChange={(e) => handleUploadAsset('headOfDiplomaSignUrl', e.target.files?.[0])} className="hidden" />
                  </label>
                  {form.assets.headOfDiplomaSignUrl && (
                    <img src={form.assets.headOfDiplomaSignUrl} alt="Head of Diploma Signature" className="h-9 object-contain border border-slate-200 rounded px-2 bg-white" />
                  )}
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Pengurus Pusat Bertauliah (SKM)</label>
                <input
                  value={form.signatories.pengurusPusatBertauliah}
                  onChange={(e) => setForm({ ...form, signatories: { ...form.signatories, pengurusPusatBertauliah: e.target.value } })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded"
                />
                <div className="mt-2 flex items-center gap-3">
                  <label className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-slate-300 rounded hover:bg-slate-50 cursor-pointer">
                    <Upload className="w-3.5 h-3.5" />
                    <span>{uploadingAsset === 'pengurusSkmSignUrl' ? 'Uploading...' : 'Upload Signature PNG'}</span>
                    <input type="file" accept="image/png,image/webp" onChange={(e) => handleUploadAsset('pengurusSkmSignUrl', e.target.files?.[0])} className="hidden" />
                  </label>
                  {form.assets.pengurusSkmSignUrl && (
                    <img src={form.assets.pengurusSkmSignUrl} alt="Pengurus SKM Signature" className="h-9 object-contain border border-slate-200 rounded px-2 bg-white" />
                  )}
                </div>
              </div>

              <div className="md:col-span-2 pt-3 border-t border-slate-200">
                <label className="block text-xs font-medium text-slate-700 mb-1">Official GIS Round Stamp (`519062-A`)</label>
                <div className="flex items-center gap-4">
                  <label className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-slate-300 rounded hover:bg-slate-50 cursor-pointer">
                    <Upload className="w-3.5 h-3.5" />
                    <span>{uploadingAsset === 'roundStampUrl' ? 'Uploading...' : 'Upload Round Stamp PNG'}</span>
                    <input type="file" accept="image/png,image/webp" onChange={(e) => handleUploadAsset('roundStampUrl', e.target.files?.[0])} className="hidden" />
                  </label>
                  {form.assets.roundStampUrl ? (
                    <img src={form.assets.roundStampUrl} alt="GIS Round Stamp" className="h-14 w-14 object-contain border border-slate-200 rounded p-1 bg-white" />
                  ) : (
                    <span className="text-xs text-slate-500">Default institutional vector seal (519062-A) used until custom PNG uploaded.</span>
                  )}
                </div>
              </div>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-lg p-5">
            <h2 className="text-sm font-semibold text-slate-900 border-b border-slate-200 pb-2 mb-3 flex items-center gap-2">
              <KeyRound className="w-4 h-4 text-slate-600" /> Auto-Incrementing Reference Number Counters
            </h2>
            <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-6 gap-3 text-xs">
              {(Object.entries(refCounters) as Array<[string, unknown]>)
                .filter(([k]) => k !== 'docType' && k !== 'updatedAt')
                .map(([key, val]) => (
                  <div key={key} className="p-2.5 bg-slate-50 border border-slate-200 rounded">
                    <div className="text-[11px] text-slate-500 font-mono">{key}</div>
                    <div className="text-sm font-semibold text-slate-900 font-mono tabular-nums mt-0.5">{String(val)}</div>
                  </div>
                ))}
            </div>
          </div>

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-2 px-5 py-2.5 text-xs font-medium text-white bg-slate-900 rounded hover:bg-slate-800 disabled:opacity-60 cursor-pointer"
            >
              <Save className="w-4 h-4" />
              <span>{saving ? 'Saving...' : 'Save Institutional Settings'}</span>
            </button>
          </div>
        </form>
      )}

      {tab === 'USERS' && (
        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <h2 className="text-sm font-semibold text-slate-900 pb-3 border-b border-slate-200 flex items-center gap-2">
            <Shield className="w-4 h-4 text-slate-700" /> 7-Tier Staff Role Assignments
          </h2>
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-xs border-collapse">
              <thead>
                <tr className="bg-slate-50 border-y border-slate-200 text-left text-slate-600">
                  <th className="py-2.5 px-3">Staff Name</th>
                  <th className="py-2.5 px-3">Email</th>
                  <th className="py-2.5 px-3">Assigned Role</th>
                  <th className="py-2.5 px-3">Account Status</th>
                </tr>
              </thead>
              <tbody>
                {users.map((u) => (
                  <tr key={u.uid} className="border-b border-slate-100">
                    <td className="py-2.5 px-3 font-medium text-slate-900">{u.displayName}</td>
                    <td className="py-2.5 px-3 font-mono text-slate-600">{u.email}</td>
                    <td className="py-2.5 px-3">
                      <select
                        value={u.role}
                        onChange={(e) => handleUpdateUserRole(u, e.target.value as UserRole, u.status)}
                        className="px-2.5 py-1 border border-slate-300 rounded bg-white text-xs"
                      >
                        {ALL_ROLES.map((r) => (
                          <option key={r} value={r}>{ROLE_LABELS[r]}</option>
                        ))}
                      </select>
                    </td>
                    <td className="py-2.5 px-3">
                      <select
                        value={u.status}
                        onChange={(e) => handleUpdateUserRole(u, u.role, e.target.value as 'ACTIVE' | 'DISABLED')}
                        className="px-2.5 py-1 border border-slate-300 rounded bg-white text-xs"
                      >
                        <option value="ACTIVE">ACTIVE</option>
                        <option value="DISABLED">DISABLED</option>
                      </select>
                    </td>
                  </tr>
                ))}
                {users.length === 0 && (
                  <tr>
                    <td colSpan={4} className="py-6 text-center text-slate-500">No user records loaded yet.</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'AUDIT' && (
        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <h2 className="text-sm font-semibold text-slate-900 pb-3 border-b border-slate-200">
            Immutable Institutional Audit Trail
          </h2>
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-xs border-collapse">
              <thead>
                <tr className="bg-slate-50 border-y border-slate-200 text-left text-slate-600">
                  <th className="py-2 px-3">Actor</th>
                  <th className="py-2 px-3">Role</th>
                  <th className="py-2 px-3">Action</th>
                  <th className="py-2 px-3">Target</th>
                  <th className="py-2 px-3">Summary</th>
                </tr>
              </thead>
              <tbody>
                {auditLogs.map((log) => (
                  <tr key={log.id} className="border-b border-slate-100">
                    <td className="py-2 px-3 font-mono text-slate-700">{log.actorEmail}</td>
                    <td className="py-2 px-3 font-mono">{log.actorRole}</td>
                    <td className="py-2 px-3 font-medium text-slate-900">{log.action}</td>
                    <td className="py-2 px-3 font-mono text-slate-600">{log.targetCollection}/{log.targetId}</td>
                    <td className="py-2 px-3 text-slate-700">{log.summary}</td>
                  </tr>
                ))}
                {auditLogs.length === 0 && (
                  <tr>
                    <td colSpan={5} className="py-6 text-center text-slate-500">No audit entries recorded yet.</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
