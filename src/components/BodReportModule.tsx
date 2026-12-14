import React, { useMemo, useState } from 'react';
import { Download, Printer } from 'lucide-react';
import { formatDateReadable } from '../lib/formatters';
import { exportBodExecutiveWorkbook } from '../services/excelService';
import { DiplomaStudent, InstitutionalSettings, SkmTrainee } from '../types/gis';
import { GisLetterhead } from './documents/PrintAssets';

interface BodReportModuleProps {
  settings: InstitutionalSettings;
  diplomaStudents: DiplomaStudent[];
  skmTrainees: SkmTrainee[];
}

const BOD_DIPLOMA_PROGS = ['DTM', 'DPRS', 'DCA', 'DBA', 'DAM', 'DME', 'DLTM', 'DMM'];
const PARTS = Array.from({ length: 11 }, (_, i) => i + 1);

interface SkmGroupRow {
  intakeYear: number;
  programmeCode: string;
  programmeName: string;
  batchNumber: string;
  myspike: number;
  unregMyspike: number;
  ptpk: number;
  cash: number;
  mia: number;
  mc: number;
  itq: number;
  quit: number;
  complete: number;
  failedRepeat: number;
  activeAtGis: number;
}

function aggregateSkmGroups(list: SkmTrainee[]): SkmGroupRow[] {
  const map = new Map<string, SkmGroupRow>();
  for (const t of list) {
    const key = `${t.intakeYear}::${t.programmeCode}::${t.batchNumber}`;
    if (!map.has(key)) {
      map.set(key, {
        intakeYear: t.intakeYear,
        programmeCode: t.programmeCode,
        programmeName: t.programmeName,
        batchNumber: t.batchNumber,
        myspike: 0,
        unregMyspike: 0,
        ptpk: 0,
        cash: 0,
        mia: 0,
        mc: 0,
        itq: 0,
        quit: 0,
        complete: 0,
        failedRepeat: 0,
        activeAtGis: 0,
      });
    }
    const row = map.get(key)!;
    if (t.myspikeStatus === 'REGISTERED') row.myspike++;
    else row.unregMyspike++;
    if (t.ptpkStatus === 'PTPK') row.ptpk++;
    else row.cash++;

    if (t.trainingStatus === 'MIA') row.mia++;
    else if (t.trainingStatus === 'MC') row.mc++;
    else if (t.trainingStatus === 'ITQ') row.itq++;
    else if (t.trainingStatus === 'QUIT') row.quit++;
    else if (t.trainingStatus === 'COMPLETE') row.complete++;
    else if (t.trainingStatus === 'FAILED_REPEAT') row.failedRepeat++;
    else if (t.trainingStatus === 'ACTIVE_GIS' || t.trainingStatus === 'ACTIVE_LI') row.activeAtGis++;
  }
  return Array.from(map.values()).sort((a, b) => b.intakeYear - a.intakeYear || a.programmeCode.localeCompare(b.programmeCode));
}

export const BodReportModule: React.FC<BodReportModuleProps> = ({
  settings,
  diplomaStudents,
  skmTrainees,
}) => {
  const [asAtDate, setAsAtDate] = useState<string>(new Date().toISOString().slice(0, 10));

  const dipFiltered = useMemo(
    () =>
      diplomaStudents.filter(
        (s) => s.academicStatus !== 'MIGRATION_STAGING' && (!s.dateStart || s.dateStart <= asAtDate)
      ),
    [diplomaStudents, asAtDate]
  );

  const skmFiltered = useMemo(
    () =>
      skmTrainees.filter(
        (t) => t.trainingStatus !== 'MIGRATION_STAGING' && (!t.dateStart || t.dateStart <= asAtDate)
      ),
    [skmTrainees, asAtDate]
  );

  // Page 1: Diploma Matrix & Summaries
  const activeDip = dipFiltered.filter((s) => ['ACTIVE_GIS', 'ACTIVE_PRACTICAL'].includes(s.academicStatus));

  const dipMatrix = BOD_DIPLOMA_PROGS.map((prog) => {
    const byPart: Record<number, { gis: number; eipts: number }> = {};
    let gisTotal = 0;
    let eiptsTotal = 0;
    for (const part of PARTS) {
      const matched = activeDip.filter((s) => s.programmeCode === prog && s.currentPart === part);
      const gis = matched.length;
      const eipts = matched.filter((s) => s.eiptsSyncStatus === 'SYNCED').length;
      byPart[part] = { gis, eipts };
      gisTotal += gis;
      eiptsTotal += eipts;
    }
    return { prog, byPart, gisTotal, eiptsTotal };
  });

  const dipStatusSummary = {
    activeGis: dipFiltered.filter((s) => s.academicStatus === 'ACTIVE_GIS').length,
    activePractical: dipFiltered.filter((s) => s.academicStatus === 'ACTIVE_PRACTICAL').length,
    completedPractical: dipFiltered.filter((s) => s.academicStatus === 'COMPLETED_PRACTICAL').length,
    itqQuit: dipFiltered.filter((s) => s.academicStatus === 'ITQ' || s.academicStatus === 'QUIT').length,
    deferred: dipFiltered.filter((s) => s.academicStatus === 'DEFERRED').length,
    mia: dipFiltered.filter((s) => s.academicStatus === 'MIA').length,
    total: dipFiltered.length,
  };

  const ptptnList = dipFiltered.filter((s) => s.fundingMode === 'PTPTN');
  const selfList = dipFiltered.filter((s) => s.fundingMode !== 'PTPTN');

  const dipFinanceSummary = {
    ptptn: {
      newStudents: ptptnList.filter((s) => s.ptptnStatus === 'NEW').length,
      existing: ptptnList.filter((s) => s.ptptnStatus === 'EXISTING').length,
      fullyReceived: ptptnList.filter((s) => s.ptptnStatus === 'FULLY_RECEIVED').length,
      itqInactive: ptptnList.filter((s) => s.ptptnStatus === 'INACTIVE' || s.ptptnStatus === 'FAILED' || s.academicStatus === 'QUIT' || s.academicStatus === 'ITQ').length,
    },
    self: {
      newStudents: selfList.filter((s) => s.currentPart === 1 && !['QUIT', 'ITQ'].includes(s.academicStatus)).length,
      existing: selfList.filter((s) => s.currentPart > 1 && !['QUIT', 'ITQ', 'COMPLETED'].includes(s.academicStatus)).length,
      fullPaid: selfList.filter((s) => (s.balances.tuitionPaid + s.scholarshipAmount) >= s.balances.tuitionFee).length,
      itqInactive: selfList.filter((s) => ['QUIT', 'ITQ', 'MIA'].includes(s.academicStatus)).length,
    },
  };

  // Page 2 & 3: SKM Active @ GIS (by Intake Year) and SKM Training Ended
  const skmActiveList = skmFiltered.filter((t) => ['ACTIVE_GIS', 'ACTIVE_LI'].includes(t.trainingStatus));
  const skmEndedList = skmFiltered.filter((t) => !['ACTIVE_GIS', 'ACTIVE_LI'].includes(t.trainingStatus));

  const skmActiveYears = Array.from(new Set(skmActiveList.map((t) => t.intakeYear))).sort((a, b) => a - b);
  const skmEndedRows = aggregateSkmGroups(skmEndedList);

  const handleExcelExport = () => {
    const matrixRows = dipMatrix.map((m) => {
      const obj: Record<string, unknown> = { Programme: m.prog };
      for (const p of PARTS) {
        obj[`P${p} GIS`] = m.byPart[p].gis;
        obj[`P${p} e-IPTS`] = m.byPart[p].eipts;
      }
      obj['GIS Total'] = m.gisTotal;
      obj['e-IPTS Total'] = m.eiptsTotal;
      return obj;
    });

    const statusRows = [
      { Metric: 'Active @ GIS', Count: dipStatusSummary.activeGis },
      { Metric: 'Active @ Practical', Count: dipStatusSummary.activePractical },
      { Metric: 'Completed Practical', Count: dipStatusSummary.completedPractical },
      { Metric: 'ITQ / Quit', Count: dipStatusSummary.itqQuit },
      { Metric: 'Deferred', Count: dipStatusSummary.deferred },
      { Metric: 'MIA', Count: dipStatusSummary.mia },
      { Metric: 'Total Diploma Students', Count: dipStatusSummary.total },
    ];

    const financeRows = [
      { Category: 'PTPTN - New Students', Count: dipFinanceSummary.ptptn.newStudents },
      { Category: 'PTPTN - Existing', Count: dipFinanceSummary.ptptn.existing },
      { Category: 'PTPTN - Fully Received', Count: dipFinanceSummary.ptptn.fullyReceived },
      { Category: 'PTPTN - ITQ / Inactive', Count: dipFinanceSummary.ptptn.itqInactive },
      { Category: 'Self Finance - New Students', Count: dipFinanceSummary.self.newStudents },
      { Category: 'Self Finance - Existing', Count: dipFinanceSummary.self.existing },
      { Category: 'Self Finance - Full Payment Received', Count: dipFinanceSummary.self.fullPaid },
      { Category: 'Self Finance - ITQ / Inactive', Count: dipFinanceSummary.self.itqInactive },
    ];

    const activeSkmRows = aggregateSkmGroups(skmActiveList).map((r) => ({ ...r }));
    const endedSkmRows = skmEndedRows.map((r) => ({ ...r }));

    exportBodExecutiveWorkbook(asAtDate, matrixRows, statusRows, financeRows, activeSkmRows, endedSkmRows);
  };

  return (
    <div className="space-y-6">
      {/* Control Bar */}
      <div className="no-print bg-white border border-slate-200 rounded-lg p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">Executive BOD Report — Student Summary</h1>
          <p className="text-sm text-slate-600 mt-0.5">
            SUMMARY: NUMBER OF STUDENTS — DIPLOMA &amp; SKM across active semesters, e-IPTS, MySPIKE, and funding channels.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="flex items-center gap-2 text-xs">
            <span className="font-medium text-slate-700">As At Date:</span>
            <input
              type="date"
              value={asAtDate}
              onChange={(e) => setAsAtDate(e.target.value)}
              className="px-2.5 py-1.5 border border-slate-300 rounded font-mono bg-white"
            />
          </div>
          <button
            type="button"
            onClick={handleExcelExport}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded hover:bg-slate-50 cursor-pointer whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" /> Export Excel (.xlsx)
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-slate-900 rounded hover:bg-slate-800 cursor-pointer whitespace-nowrap"
          >
            <Printer className="w-3.5 h-3.5" /> Print A4 BOD Report
          </button>
        </div>
      </div>

      {/* Printable Report Pages */}
      <div className="print-container space-y-6">
        {/* PAGE 1: DIPLOMA SUMMARY */}
        <div className="print-page bg-white border border-slate-200 rounded-lg p-6 text-xs text-slate-950">
          <GisLetterhead settings={settings} subtitle="BOD EXECUTIVE REPORT" />

          <div className="flex justify-between items-center mb-3">
            <h2 className="text-sm font-bold uppercase tracking-wide">
              PAGE 1 — SUMMARY: NUMBER OF STUDENTS (DIPLOMA PROGRAMME)
            </h2>
            <span className="font-mono text-xs">As At: <strong>{formatDateReadable(asAtDate)}</strong></span>
          </div>

          {/* Part 1 - 11 Matrix */}
          <div className="overflow-x-auto mb-5">
            <table className="w-full border border-slate-400 border-collapse text-[10.5px]">
              <thead>
                <tr className="bg-slate-100">
                  <th rowSpan={2} className="border border-slate-400 px-2 py-1 text-left">Prog</th>
                  {PARTS.map((p) => (
                    <th key={p} colSpan={2} className="border border-slate-400 px-1 py-1 text-center font-mono">
                      P{p}
                    </th>
                  ))}
                  <th rowSpan={2} className="border border-slate-400 px-2 py-1 text-right bg-slate-200">GIS Total</th>
                  <th rowSpan={2} className="border border-slate-400 px-2 py-1 text-right bg-slate-200">e-IPTS Total</th>
                </tr>
                <tr className="bg-slate-50 text-[9px]">
                  {PARTS.map((p) => (
                    <React.Fragment key={p}>
                      <th className="border border-slate-400 px-0.5 py-0.5 text-center">G</th>
                      <th className="border border-slate-400 px-0.5 py-0.5 text-center text-blue-800">E</th>
                    </React.Fragment>
                  ))}
                </tr>
              </thead>
              <tbody>
                {dipMatrix.map((row) => (
                  <tr key={row.prog} className="hover:bg-slate-50">
                    <td className="border border-slate-400 px-2 py-1 font-bold">{row.prog}</td>
                    {PARTS.map((p) => (
                      <React.Fragment key={p}>
                        <td className="border border-slate-400 px-1 py-1 text-center font-mono tabular-nums">{row.byPart[p].gis || '-'}</td>
                        <td className="border border-slate-400 px-1 py-1 text-center font-mono tabular-nums text-blue-800">{row.byPart[p].eipts || '-'}</td>
                      </React.Fragment>
                    ))}
                    <td className="border border-slate-400 px-2 py-1 text-right font-mono font-bold tabular-nums bg-slate-50">{row.gisTotal}</td>
                    <td className="border border-slate-400 px-2 py-1 text-right font-mono font-bold tabular-nums bg-slate-50 text-blue-900">{row.eiptsTotal}</td>
                  </tr>
                ))}
                <tr className="font-bold bg-slate-100">
                  <td colSpan={PARTS.length * 2 + 1} className="border border-slate-400 px-2 py-1.5 text-right">
                    ACTIVE DIPLOMA GRAND TOTAL
                  </td>
                  <td className="border border-slate-400 px-2 py-1.5 text-right font-mono tabular-nums">
                    {dipMatrix.reduce((a, b) => a + b.gisTotal, 0)}
                  </td>
                  <td className="border border-slate-400 px-2 py-1.5 text-right font-mono tabular-nums text-blue-900">
                    {dipMatrix.reduce((a, b) => a + b.eiptsTotal, 0)}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            {/* Status Summary */}
            <div>
              <h3 className="text-xs font-bold uppercase mb-1.5">Diploma Students Status Summary</h3>
              <table className="w-full border border-slate-400 border-collapse text-[11px]">
                <tbody>
                  <tr><td className="border border-slate-400 px-2.5 py-1">Active @ GIS</td><td className="border border-slate-400 px-2.5 py-1 text-right font-mono tabular-nums font-semibold">{dipStatusSummary.activeGis}</td></tr>
                  <tr><td className="border border-slate-400 px-2.5 py-1">Active @ Practical</td><td className="border border-slate-400 px-2.5 py-1 text-right font-mono tabular-nums font-semibold">{dipStatusSummary.activePractical}</td></tr>
                  <tr><td className="border border-slate-400 px-2.5 py-1">Completed Practical</td><td className="border border-slate-400 px-2.5 py-1 text-right font-mono tabular-nums">{dipStatusSummary.completedPractical}</td></tr>
                  <tr><td className="border border-slate-400 px-2.5 py-1">ITQ / Quit</td><td className="border border-slate-400 px-2.5 py-1 text-right font-mono tabular-nums">{dipStatusSummary.itqQuit}</td></tr>
                  <tr><td className="border border-slate-400 px-2.5 py-1">Deferred</td><td className="border border-slate-400 px-2.5 py-1 text-right font-mono tabular-nums">{dipStatusSummary.deferred}</td></tr>
                  <tr><td className="border border-slate-400 px-2.5 py-1">MIA</td><td className="border border-slate-400 px-2.5 py-1 text-right font-mono tabular-nums">{dipStatusSummary.mia}</td></tr>
                  <tr className="bg-slate-100 font-bold"><td className="border border-slate-400 px-2.5 py-1.5">Total Diploma Students (All Records)</td><td className="border border-slate-400 px-2.5 py-1.5 text-right font-mono tabular-nums">{dipStatusSummary.total}</td></tr>
                </tbody>
              </table>
            </div>

            {/* Financial Summary */}
            <div>
              <h3 className="text-xs font-bold uppercase mb-1.5">Diploma Financial Summary</h3>
              <table className="w-full border border-slate-400 border-collapse text-[11px]">
                <thead>
                  <tr className="bg-slate-100">
                    <th className="border border-slate-400 px-2.5 py-1 text-left">Funding Category</th>
                    <th className="border border-slate-400 px-2.5 py-1 text-right">PTPTN</th>
                    <th className="border border-slate-400 px-2.5 py-1 text-right">Self Finance</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td className="border border-slate-400 px-2.5 py-1">New Students</td>
                    <td className="border border-slate-400 px-2.5 py-1 text-right font-mono tabular-nums">{dipFinanceSummary.ptptn.newStudents}</td>
                    <td className="border border-slate-400 px-2.5 py-1 text-right font-mono tabular-nums">{dipFinanceSummary.self.newStudents}</td>
                  </tr>
                  <tr>
                    <td className="border border-slate-400 px-2.5 py-1">Existing</td>
                    <td className="border border-slate-400 px-2.5 py-1 text-right font-mono tabular-nums">{dipFinanceSummary.ptptn.existing}</td>
                    <td className="border border-slate-400 px-2.5 py-1 text-right font-mono tabular-nums">{dipFinanceSummary.self.existing}</td>
                  </tr>
                  <tr>
                    <td className="border border-slate-400 px-2.5 py-1">PTPTN Fully Received / Full Payment Received</td>
                    <td className="border border-slate-400 px-2.5 py-1 text-right font-mono tabular-nums">{dipFinanceSummary.ptptn.fullyReceived}</td>
                    <td className="border border-slate-400 px-2.5 py-1 text-right font-mono tabular-nums">{dipFinanceSummary.self.fullPaid}</td>
                  </tr>
                  <tr>
                    <td className="border border-slate-400 px-2.5 py-1">ITQ / Inactive</td>
                    <td className="border border-slate-400 px-2.5 py-1 text-right font-mono tabular-nums">{dipFinanceSummary.ptptn.itqInactive}</td>
                    <td className="border border-slate-400 px-2.5 py-1 text-right font-mono tabular-nums">{dipFinanceSummary.self.itqInactive}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        </div>

        {/* PAGE 2 & 3: SKM PROGRAM SUMMARY */}
        <div className="print-page bg-white border border-slate-200 rounded-lg p-6 text-xs text-slate-950 space-y-5">
          <div className="flex justify-between items-center border-b border-slate-300 pb-2">
            <h2 className="text-sm font-bold uppercase tracking-wide">
              PAGE 2 &amp; 3 — SKM PROGRAM SUMMARY &amp; TOTALS (As At {formatDateReadable(asAtDate)})
            </h2>
            <span className="font-mono text-xs">{settings.institutionName}</span>
          </div>

          {/* SKM Totals Roll-Up Card */}
          <div className="grid grid-cols-3 gap-4 border border-slate-400 p-3 bg-slate-50">
            <div>
              <div className="text-[11px] text-slate-600">Total Training Ended</div>
              <div className="text-lg font-bold font-mono tabular-nums text-slate-900">{skmEndedList.length}</div>
            </div>
            <div>
              <div className="text-[11px] text-slate-600">Total Active @ GIS / LI</div>
              <div className="text-lg font-bold font-mono tabular-nums text-blue-900">{skmActiveList.length}</div>
            </div>
            <div>
              <div className="text-[11px] text-slate-600">Total SKM Trainees</div>
              <div className="text-lg font-bold font-mono tabular-nums text-slate-950">{skmFiltered.length}</div>
            </div>
          </div>

          {/* Active Grouped by Intake Year */}
          {skmActiveYears.map((yr) => {
            const yrRows = aggregateSkmGroups(skmActiveList.filter((t) => t.intakeYear === yr));
            return (
              <div key={yr}>
                <h3 className="text-xs font-bold uppercase mb-1.5">SKM Active @ GIS — {yr} Intake</h3>
                <div className="overflow-x-auto">
                  <table className="w-full border border-slate-400 border-collapse text-[10.5px]">
                    <thead>
                      <tr className="bg-slate-100">
                        <th className="border border-slate-400 px-2 py-1 text-left">Prog / Batch</th>
                        <th className="border border-slate-400 px-1.5 py-1 text-right">MySPIKE</th>
                        <th className="border border-slate-400 px-1.5 py-1 text-right">Unreg</th>
                        <th className="border border-slate-400 px-1.5 py-1 text-right">PTPK</th>
                        <th className="border border-slate-400 px-1.5 py-1 text-right">Cash</th>
                        <th className="border border-slate-400 px-1.5 py-1 text-right">MIA</th>
                        <th className="border border-slate-400 px-1.5 py-1 text-right">MC</th>
                        <th className="border border-slate-400 px-1.5 py-1 text-right">ITQ</th>
                        <th className="border border-slate-400 px-1.5 py-1 text-right">Quit</th>
                        <th className="border border-slate-400 px-1.5 py-1 text-right">Complete</th>
                        <th className="border border-slate-400 px-1.5 py-1 text-right">Fail/Rep</th>
                        <th className="border border-slate-400 px-1.5 py-1 text-right bg-slate-200">Active</th>
                      </tr>
                    </thead>
                    <tbody>
                      {yrRows.map((r, i) => (
                        <tr key={i}>
                          <td className="border border-slate-400 px-2 py-1"><strong>{r.programmeCode}</strong> · {r.batchNumber}</td>
                          <td className="border border-slate-400 px-1.5 py-1 text-right font-mono tabular-nums">{r.myspike}</td>
                          <td className="border border-slate-400 px-1.5 py-1 text-right font-mono tabular-nums">{r.unregMyspike}</td>
                          <td className="border border-slate-400 px-1.5 py-1 text-right font-mono tabular-nums">{r.ptpk}</td>
                          <td className="border border-slate-400 px-1.5 py-1 text-right font-mono tabular-nums">{r.cash}</td>
                          <td className="border border-slate-400 px-1.5 py-1 text-right font-mono tabular-nums">{r.mia}</td>
                          <td className="border border-slate-400 px-1.5 py-1 text-right font-mono tabular-nums">{r.mc}</td>
                          <td className="border border-slate-400 px-1.5 py-1 text-right font-mono tabular-nums">{r.itq}</td>
                          <td className="border border-slate-400 px-1.5 py-1 text-right font-mono tabular-nums">{r.quit}</td>
                          <td className="border border-slate-400 px-1.5 py-1 text-right font-mono tabular-nums">{r.complete}</td>
                          <td className="border border-slate-400 px-1.5 py-1 text-right font-mono tabular-nums">{r.failedRepeat}</td>
                          <td className="border border-slate-400 px-1.5 py-1 text-right font-mono font-bold tabular-nums bg-slate-50">{r.activeAtGis}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            );
          })}

          {/* SKM Training Ended */}
          <div>
            <h3 className="text-xs font-bold uppercase mb-1.5">SKM Training Ended / Exited Cohorts</h3>
            <div className="overflow-x-auto">
              <table className="w-full border border-slate-400 border-collapse text-[10.5px]">
                <thead>
                  <tr className="bg-slate-100">
                    <th className="border border-slate-400 px-2 py-1 text-left">Year · Prog / Batch</th>
                    <th className="border border-slate-400 px-1.5 py-1 text-right">MySPIKE</th>
                    <th className="border border-slate-400 px-1.5 py-1 text-right">Unreg</th>
                    <th className="border border-slate-400 px-1.5 py-1 text-right">PTPK</th>
                    <th className="border border-slate-400 px-1.5 py-1 text-right">Cash</th>
                    <th className="border border-slate-400 px-1.5 py-1 text-right">MIA</th>
                    <th className="border border-slate-400 px-1.5 py-1 text-right">MC</th>
                    <th className="border border-slate-400 px-1.5 py-1 text-right">ITQ</th>
                    <th className="border border-slate-400 px-1.5 py-1 text-right">Quit</th>
                    <th className="border border-slate-400 px-1.5 py-1 text-right">Complete</th>
                    <th className="border border-slate-400 px-1.5 py-1 text-right">Fail/Rep</th>
                    <th className="border border-slate-400 px-1.5 py-1 text-right bg-slate-200">Active</th>
                  </tr>
                </thead>
                <tbody>
                  {skmEndedRows.map((r, i) => (
                    <tr key={i}>
                      <td className="border border-slate-400 px-2 py-1">{r.intakeYear} · <strong>{r.programmeCode}</strong> · {r.batchNumber}</td>
                      <td className="border border-slate-400 px-1.5 py-1 text-right font-mono tabular-nums">{r.myspike}</td>
                      <td className="border border-slate-400 px-1.5 py-1 text-right font-mono tabular-nums">{r.unregMyspike}</td>
                      <td className="border border-slate-400 px-1.5 py-1 text-right font-mono tabular-nums">{r.ptpk}</td>
                      <td className="border border-slate-400 px-1.5 py-1 text-right font-mono tabular-nums">{r.cash}</td>
                      <td className="border border-slate-400 px-1.5 py-1 text-right font-mono tabular-nums">{r.mia}</td>
                      <td className="border border-slate-400 px-1.5 py-1 text-right font-mono tabular-nums">{r.mc}</td>
                      <td className="border border-slate-400 px-1.5 py-1 text-right font-mono tabular-nums">{r.itq}</td>
                      <td className="border border-slate-400 px-1.5 py-1 text-right font-mono tabular-nums">{r.quit}</td>
                      <td className="border border-slate-400 px-1.5 py-1 text-right font-mono tabular-nums">{r.complete}</td>
                      <td className="border border-slate-400 px-1.5 py-1 text-right font-mono tabular-nums">{r.failedRepeat}</td>
                      <td className="border border-slate-400 px-1.5 py-1 text-right font-mono font-bold tabular-nums bg-slate-50">{r.activeAtGis}</td>
                    </tr>
                  ))}
                  {skmEndedRows.length === 0 && (
                    <tr>
                      <td colSpan={12} className="border border-slate-400 px-2 py-3 text-center text-slate-500">
                        No SKM Training Ended cohorts as at {asAtDate}.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
