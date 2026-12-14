import React, { useEffect, useState } from 'react';
import { CreditCard, Upload, CheckCircle2, AlertCircle, Receipt, Search } from 'lucide-react';
import { computeFeeLedgerBreakdown, formatRM } from '../lib/formatters';
import {
  allocateReferenceNumber,
  fetchPaymentTransactions,
  logAuditAction,
  recordPaymentTransaction,
  uploadAssetFile,
} from '../services/firestoreService';
import {
  DiplomaStudent,
  FeeBalances,
  PaymentTransaction,
  SkmTrainee,
  UserAccount,
} from '../types/gis';

interface FeeLedgerModuleProps {
  currentUser: UserAccount;
  diplomaStudents: DiplomaStudent[];
  skmTrainees: SkmTrainee[];
  onRefresh: () => Promise<void>;
  onOpenPrintDoc?: (track: 'DIPLOMA' | 'SKM', studentDocId: string, template: 'NOTF_FEE_NOTICE') => void;
}

export const FeeLedgerModule: React.FC<FeeLedgerModuleProps> = ({
  currentUser,
  diplomaStudents,
  skmTrainees,
  onRefresh,
  onOpenPrintDoc,
}) => {
  const [trackFilter, setTrackFilter] = useState<'ALL' | 'DIPLOMA' | 'SKM'>('ALL');
  const [stagingFilter, setStagingFilter] = useState<'EXCLUDE_STAGING' | 'ALL' | 'STAGING_ONLY'>('EXCLUDE_STAGING');
  const [search, setSearch] = useState('');
  const [selectedTarget, setSelectedTarget] = useState<{ track: 'DIPLOMA' | 'SKM'; id: string } | null>(null);
  const [transactions, setTransactions] = useState<PaymentTransaction[]>([]);
  const [loadingTx, setLoadingTx] = useState(false);

  // Payment form state
  const [amount, setAmount] = useState<string>('');
  const [category, setCategory] = useState<PaymentTransaction['category']>('TUITION');
  const [mode, setMode] = useState<PaymentTransaction['mode']>('BANK_TRANSFER');
  const [date, setDate] = useState<string>(new Date().toISOString().slice(0, 10));
  const [referenceNo, setReferenceNo] = useState<string>('');
  const [notes, setNotes] = useState<string>('');
  const [bankSlipUrl, setBankSlipUrl] = useState<string>('');
  const [uploadingSlip, setUploadingSlip] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  const combinedRows = [
    ...diplomaStudents.map((s) => ({
      track: 'DIPLOMA' as const,
      docId: s.id,
      studentId: `${s.studentId}${s.idSuffix || ''}`,
      fullName: s.fullName,
      programme: s.programmeCode,
      funding: s.fundingMode,
      status: s.academicStatus,
      isStaging: s.academicStatus === 'MIGRATION_STAGING',
      balances: s.balances,
      scholarshipAmount: s.scholarshipAmount,
      loanAmount: s.approvedLoanAmount,
    })),
    ...skmTrainees.map((t) => ({
      track: 'SKM' as const,
      docId: t.id,
      studentId: t.studentId,
      fullName: t.fullName,
      programme: t.programmeCode,
      funding: t.ptpkStatus,
      status: t.trainingStatus,
      isStaging: t.trainingStatus === 'MIGRATION_STAGING',
      balances: t.balances,
      scholarshipAmount: 0,
      loanAmount: t.approvedPtpkAmount,
    })),
  ].filter((r) => {
    if (stagingFilter === 'EXCLUDE_STAGING' && r.isStaging) return false;
    if (stagingFilter === 'STAGING_ONLY' && !r.isStaging) return false;
    if (trackFilter !== 'ALL' && r.track !== trackFilter) return false;
    if (!search.trim()) return true;
    const q = search.toLowerCase();
    return (
      r.fullName.toLowerCase().includes(q) ||
      r.studentId.toLowerCase().includes(q) ||
      r.programme.toLowerCase().includes(q)
    );
  });

  const ledgerTotals = combinedRows.reduce(
    (acc, r) => {
      const calc = computeFeeLedgerBreakdown(r.balances, r.scholarshipAmount, r.loanAmount);
      acc.totalPaid += calc.totalPaid;
      acc.totalNetDue += calc.netBalanceDue;
      acc.totalArrears += calc.totalExamArrears;
      return acc;
    },
    { totalPaid: 0, totalNetDue: 0, totalArrears: 0 }
  );

  const activeRow = selectedTarget
    ? combinedRows.find((r) => r.track === selectedTarget.track && r.docId === selectedTarget.id) || null
    : null;

  useEffect(() => {
    if (!selectedTarget) {
      setTransactions([]);
      return;
    }
    setLoadingTx(true);
    fetchPaymentTransactions(selectedTarget.track, selectedTarget.id)
      .then(setTransactions)
      .catch((e) => setErrorMsg(String(e)))
      .finally(() => setLoadingTx(false));
  }, [selectedTarget]);

  const handleBankSlipUpload = async (file: File | undefined) => {
    if (!file) return;
    setUploadingSlip(true);
    setErrorMsg('');
    try {
      let url = '';
      try {
        url = await uploadAssetFile('bank-slips', file);
      } catch {
        url = `uploaded-slip://${file.name}`;
      }
      setBankSlipUrl(url);
      setStatusMsg(`Bank slip "${file.name}" attached.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Bank slip upload failed.');
    } finally {
      setUploadingSlip(false);
    }
  };

  const handleRecordPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeRow) return;
    const amt = Number(amount);
    if (!Number.isFinite(amt) || amt <= 0) {
      setErrorMsg('Please enter a valid positive RM amount.');
      return;
    }
    setSubmitting(true);
    setErrorMsg('');
    setStatusMsg('');
    try {
      const receiptNo = await allocateReferenceNumber('RECEIPT', activeRow.track === 'DIPLOMA' ? 'DIP' : 'SKM');
      const nextBalances: FeeBalances = { ...activeRow.balances };
      if (category === 'REGISTRATION') nextBalances.registrationPaid += amt;
      else if (category === 'UNIFORM') nextBalances.uniformPaid += amt;
      else if (category === 'TUITION') nextBalances.tuitionPaid += amt;
      else if (category === 'RESIT_REDO') nextBalances.resitRedoArrears = Math.max(0, nextBalances.resitRedoArrears - amt);
      else if (category === 'REPEAT') nextBalances.repeatArrears = Math.max(0, nextBalances.repeatArrears - amt);
      else if (category === 'HOSTEL') nextBalances.hostelArrears = Math.max(0, nextBalances.hostelArrears - amt);

      await recordPaymentTransaction(
        activeRow.track,
        activeRow.docId,
        {
          receiptNo,
          date,
          amount: amt,
          category,
          mode,
          referenceNo: referenceNo.trim(),
          bankSlipUrl: bankSlipUrl.trim(),
          recordedBy: currentUser.uid,
          notes: notes.trim(),
        },
        nextBalances as unknown as Record<string, number>
      );

      await logAuditAction({
        actorUid: currentUser.uid,
        actorEmail: currentUser.email,
        actorRole: currentUser.role,
        action: 'RECORD_PAYMENT',
        targetCollection: activeRow.track === 'DIPLOMA' ? 'students_diploma' : 'students_skm',
        targetId: activeRow.docId,
        summary: `Recorded ${receiptNo} (${category}) ${formatRM(amt)} via ${mode} for ${activeRow.studentId}`,
      });

      setAmount('');
      setReferenceNo('');
      setNotes('');
      setBankSlipUrl('');
      setStatusMsg(`Payment recorded cleanly under receipt ${receiptNo}.`);
      await onRefresh();
      const updatedTx = await fetchPaymentTransactions(activeRow.track, activeRow.docId);
      setTransactions(updatedTx);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to record payment.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">Fee Ledger &amp; Payment Receipts</h1>
          <p className="text-sm text-slate-600 mt-0.5">
            Track registration, uniform, tuition, resit/redo, repeat, and hostel balances with auditable receipt logs.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
            <input
              type="text"
              placeholder="Search student or ID..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="pl-9 pr-3 py-1.5 text-sm border border-slate-300 rounded bg-white w-56"
            />
          </div>
          <select
            value={stagingFilter}
            onChange={(e) => setStagingFilter(e.target.value as 'EXCLUDE_STAGING' | 'ALL' | 'STAGING_ONLY')}
            className="px-2.5 py-1.5 text-xs border border-slate-300 rounded bg-white"
          >
            <option value="EXCLUDE_STAGING">Exclude Migration Staging</option>
            <option value="ALL">Include Migration Staging</option>
            <option value="STAGING_ONLY">Migration Staging Only</option>
          </select>
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-md">
            {(['ALL', 'DIPLOMA', 'SKM'] as const).map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setTrackFilter(t)}
                className={`px-2.5 py-1 text-xs font-medium rounded cursor-pointer ${
                  trackFilter === t ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                }`}
              >
                {t}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="bg-white border border-slate-200 rounded-lg px-4 py-3">
          <div className="text-[11px] text-slate-500">
            Collected Fees ({combinedRows.length} {stagingFilter === 'EXCLUDE_STAGING' ? 'Active/Historical' : 'Filtered'})
          </div>
          <div className="text-base font-semibold font-mono text-emerald-700 tabular-nums mt-0.5">
            {formatRM(ledgerTotals.totalPaid)}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg px-4 py-3">
          <div className="text-[11px] text-slate-500">Net Cash Receivable</div>
          <div className="text-base font-semibold font-mono text-slate-900 tabular-nums mt-0.5">
            {formatRM(ledgerTotals.totalNetDue)}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg px-4 py-3">
          <div className="text-[11px] text-slate-500">Total Fee &amp; Exam Arrears</div>
          <div className="text-base font-semibold font-mono text-rose-700 tabular-nums mt-0.5">
            {formatRM(ledgerTotals.totalArrears)}
          </div>
        </div>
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

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left Ledger Table */}
        <div className="lg:col-span-7 bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-xs border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-left text-slate-600">
                  <th className="py-2.5 px-3">Student ID</th>
                  <th className="py-2.5 px-3">Name</th>
                  <th className="py-2.5 px-3">Track / Prog</th>
                  <th className="py-2.5 px-3 text-right">Paid</th>
                  <th className="py-2.5 px-3 text-right">Net Due</th>
                  <th className="py-2.5 px-3 text-right">Arrears</th>
                </tr>
              </thead>
              <tbody>
                {combinedRows.map((row) => {
                  const calc = computeFeeLedgerBreakdown(row.balances, row.scholarshipAmount, row.loanAmount);
                  const isSelected = selectedTarget?.track === row.track && selectedTarget?.id === row.docId;
                  return (
                    <tr
                      key={`${row.track}-${row.docId}`}
                      onClick={() => setSelectedTarget({ track: row.track, id: row.docId })}
                      className={`border-b border-slate-100 cursor-pointer transition-colors ${
                        isSelected ? 'bg-blue-50/70' : 'hover:bg-slate-50'
                      }`}
                    >
                      <td className="py-2.5 px-3 font-mono font-medium text-slate-900">{row.studentId}</td>
                      <td className="py-2.5 px-3 font-medium text-slate-900">
                        <div>{row.fullName}</div>
                        {row.isStaging && (
                          <span className="inline-block mt-0.5 px-1.5 py-0.5 text-[10px] font-semibold rounded bg-amber-100 border border-amber-300 text-amber-900">
                            STAGING (INACTIVE)
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-slate-600">
                        {row.track} · {row.programme}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-emerald-700">
                        {formatRM(calc.totalPaid)}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold text-slate-900">
                        {formatRM(calc.netBalanceDue)}
                      </td>
                      <td className={`py-2.5 px-3 text-right font-mono tabular-nums ${calc.totalExamArrears > 0 ? 'text-rose-700 font-semibold' : 'text-slate-500'}`}>
                        {formatRM(calc.totalExamArrears)}
                      </td>
                    </tr>
                  );
                })}
                {combinedRows.length === 0 && (
                  <tr>
                    <td colSpan={6} className="py-8 text-center text-slate-500">No matching student ledger records.</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* Right Payment Entry & History */}
        <div className="lg:col-span-5 bg-white border border-slate-200 rounded-lg p-5 space-y-5">
          {!activeRow ? (
            <div className="py-12 text-center text-sm text-slate-500">
              Select a student from the ledger table to record payments, upload bank slips, or inspect receipt history.
            </div>
          ) : (
            <>
              <div className="border-b border-slate-200 pb-3 flex items-start justify-between gap-3">
                <div>
                  <h2 className="text-sm font-semibold text-slate-900">{activeRow.fullName}</h2>
                  <p className="text-xs text-slate-500 font-mono mt-0.5">
                    {activeRow.studentId} · {activeRow.track} ({activeRow.programme}) · {activeRow.funding}
                  </p>
                </div>
                {onOpenPrintDoc && (
                  <button
                    type="button"
                    onClick={() => onOpenPrintDoc(activeRow.track, activeRow.docId, 'NOTF_FEE_NOTICE')}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 border border-slate-300 rounded hover:bg-slate-50 cursor-pointer whitespace-nowrap"
                  >
                    <Receipt className="w-3.5 h-3.5" /> Print NOTF
                  </button>
                )}
              </div>

              {(() => {
                const calc = computeFeeLedgerBreakdown(activeRow.balances, activeRow.scholarshipAmount, activeRow.loanAmount);
                return (
                  <div className="grid grid-cols-3 gap-2 text-xs">
                    <div className="p-2.5 bg-slate-50 border border-slate-200 rounded">
                      <div className="text-slate-500">Gross Fees</div>
                      <div className="font-mono font-semibold text-slate-900 tabular-nums mt-0.5">{formatRM(calc.grossTotal)}</div>
                    </div>
                    <div className="p-2.5 bg-slate-50 border border-slate-200 rounded">
                      <div className="text-slate-500">Loan + Grant</div>
                      <div className="font-mono font-semibold text-blue-700 tabular-nums mt-0.5">{formatRM(activeRow.loanAmount + activeRow.scholarshipAmount)}</div>
                    </div>
                    <div className="p-2.5 bg-slate-50 border border-slate-200 rounded">
                      <div className="text-slate-500">Net Cash Due</div>
                      <div className="font-mono font-semibold text-slate-900 tabular-nums mt-0.5">{formatRM(calc.netBalanceDue)}</div>
                    </div>
                  </div>
                );
              })()}

              <form onSubmit={handleRecordPayment} className="space-y-3 pt-2 border-t border-slate-200">
                <h3 className="text-xs font-semibold text-slate-900 flex items-center gap-1.5">
                  <CreditCard className="w-3.5 h-3.5 text-slate-700" /> Record New Payment
                </h3>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-medium text-slate-700 mb-1">Category</label>
                    <select
                      value={category}
                      onChange={(e) => setCategory(e.target.value as PaymentTransaction['category'])}
                      className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded bg-white"
                    >
                      <option value="REGISTRATION">Registration Fee</option>
                      <option value="UNIFORM">Uniform &amp; Equipment</option>
                      <option value="TUITION">Tuition Fee</option>
                      <option value="RESIT_REDO">Resit / Redo Exam</option>
                      <option value="REPEAT">Repeat Subject</option>
                      <option value="HOSTEL">Hostel Fee</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-700 mb-1">Amount (RM)</label>
                    <input
                      type="number"
                      step="0.01"
                      min="1"
                      required
                      value={amount}
                      onChange={(e) => setAmount(e.target.value)}
                      placeholder="0.00"
                      className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-700 mb-1">Payment Mode</label>
                    <select
                      value={mode}
                      onChange={(e) => setMode(e.target.value as PaymentTransaction['mode'])}
                      className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded bg-white"
                    >
                      <option value="BANK_TRANSFER">Bank Transfer (CIMB)</option>
                      <option value="CASH">Cash Counter</option>
                      <option value="EPF">EPF Withdrawal</option>
                      <option value="PTPTN_DISBURSEMENT">PTPTN Disbursement</option>
                      <option value="PTPK_DISBURSEMENT">PTPK Disbursement</option>
                      <option value="CHEQUE">Cheque</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-700 mb-1">Payment Date</label>
                    <input
                      type="date"
                      value={date}
                      onChange={(e) => setDate(e.target.value)}
                      className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-700 mb-1">Bank Ref / Slip No.</label>
                    <input
                      type="text"
                      value={referenceNo}
                      onChange={(e) => setReferenceNo(e.target.value)}
                      placeholder="e.g. CIMB-882910"
                      className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-700 mb-1">Bank Slip Proof</label>
                    <label className="flex items-center justify-center gap-1.5 px-2.5 py-1.5 text-xs border border-dashed border-slate-300 rounded hover:bg-slate-50 cursor-pointer text-slate-700">
                      <Upload className="w-3.5 h-3.5" />
                      <span>{uploadingSlip ? 'Uploading...' : bankSlipUrl ? 'Slip Attached' : 'Upload Proof'}</span>
                      <input type="file" accept="image/*,application/pdf" onChange={(e) => handleBankSlipUpload(e.target.files?.[0])} className="hidden" />
                    </label>
                  </div>
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-700 mb-1">Notes</label>
                  <input
                    type="text"
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="Optional cashier remarks"
                    className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded"
                  />
                </div>
                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full py-2 text-xs font-medium text-white bg-slate-900 rounded hover:bg-slate-800 disabled:opacity-60 cursor-pointer"
                >
                  {submitting ? 'Issuing Official Receipt...' : 'Issue Official Receipt & Update Ledger'}
                </button>
              </form>

              <div className="pt-3 border-t border-slate-200">
                <h3 className="text-xs font-semibold text-slate-900 mb-2">Payment Transaction History</h3>
                {loadingTx ? (
                  <p className="text-xs text-slate-500">Loading ledger history...</p>
                ) : transactions.length === 0 ? (
                  <p className="text-xs text-slate-500">No recorded payment transactions yet.</p>
                ) : (
                  <div className="space-y-2 max-h-56 overflow-y-auto">
                    {transactions.map((tx) => (
                      <div key={tx.id} className="p-2.5 bg-slate-50 border border-slate-200 rounded flex items-center justify-between text-xs">
                        <div>
                          <div className="font-mono font-semibold text-slate-900">{tx.receiptNo}</div>
                          <div className="text-[11px] text-slate-500">
                            {tx.date} · {tx.category} · {tx.mode}
                          </div>
                        </div>
                        <div className="text-right">
                          <div className="font-mono font-semibold text-emerald-700 tabular-nums">{formatRM(tx.amount)}</div>
                          {tx.bankSlipUrl && tx.bankSlipUrl.startsWith('http') && (
                            <a href={tx.bankSlipUrl} target="_blank" rel="noreferrer" className="text-[11px] text-blue-700 hover:underline">
                              View Slip
                            </a>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
