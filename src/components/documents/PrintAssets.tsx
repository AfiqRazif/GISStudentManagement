import React from 'react';
import { InstitutionalSettings, PrintSignatureMode } from '../../types/gis';

export const GisLetterhead: React.FC<{ settings: InstitutionalSettings; subtitle?: string }> = ({
  settings,
  subtitle,
}) => (
  <div className="border-b-2 border-slate-900 pb-2.5 mb-4 flex items-start justify-between gap-4">
    <div className="flex items-center gap-3">
      <div className="w-12 h-12 rounded-full border-2 border-slate-900 flex flex-col items-center justify-center shrink-0 bg-slate-900 text-white">
        <span className="text-[11px] font-bold tracking-wider leading-none">GIS</span>
        <span className="text-[7px] tracking-tight mt-0.5">{settings.registrationNo}</span>
      </div>
      <div>
        <div className="text-base font-bold tracking-wide text-slate-950 uppercase leading-tight">
          {settings.institutionName}
        </div>
        <div className="text-[10px] font-semibold text-slate-700 uppercase">
          Managed by {settings.bankAccountHolder} ({settings.registrationNo})
        </div>
        <div className="text-[10px] text-slate-600 mt-0.5 leading-snug">
          {settings.campusAddress}
        </div>
        <div className="text-[10px] text-slate-600 font-mono">
          Tel: {settings.tel} | Fax: {settings.fax} | Web: {settings.website} | Email: {settings.email}
        </div>
      </div>
    </div>
    {subtitle && (
      <div className="text-right shrink-0">
        <div className="text-[10px] font-bold uppercase tracking-wider text-slate-900 border border-slate-900 px-2 py-0.5">
          {subtitle}
        </div>
      </div>
    )}
  </div>
);

export const GisFooterAddress: React.FC<{ settings: InstitutionalSettings }> = ({ settings }) => (
  <div className="mt-6 pt-2 border-t border-slate-400 text-center text-[9px] text-slate-600 leading-tight">
    <div className="font-semibold text-slate-800">
      {settings.institutionName} — Managed by {settings.bankAccountHolder} ({settings.registrationNo})
    </div>
    <div>
      {settings.campusAddress} · Tel: {settings.tel} · Fax: {settings.fax} · {settings.website}
    </div>
  </div>
);

export const GisRoundStampSvg: React.FC<{ regNo: string }> = ({ regNo }) => (
  <svg viewBox="0 0 120 120" className="w-20 h-20 text-blue-900 opacity-85 select-none">
    <circle cx="60" cy="60" r="54" fill="none" stroke="currentColor" strokeWidth="2.5" />
    <circle cx="60" cy="60" r="48" fill="none" stroke="currentColor" strokeWidth="1" strokeDasharray="2 2" />
    <circle cx="60" cy="60" r="32" fill="none" stroke="currentColor" strokeWidth="1.2" />
    <text x="60" y="25" textAnchor="middle" fontSize="7" fontWeight="bold" fill="currentColor">
      GLOBAL INSTITUTE OF STUDIES
    </text>
    <text x="60" y="57" textAnchor="middle" fontSize="8" fontWeight="bold" fill="currentColor">
      NZ ACADEMY
    </text>
    <text x="60" y="67" textAnchor="middle" fontSize="7" fontWeight="bold" fill="currentColor">
      SDN. BHD.
    </text>
    <text x="60" y="77" textAnchor="middle" fontSize="6.5" fontFamily="monospace" fill="currentColor">
      ({regNo})
    </text>
    <text x="60" y="102" textAnchor="middle" fontSize="6.5" fontWeight="bold" fill="currentColor">
      BANDAR BARU NILAI
    </text>
  </svg>
);

export const SignatureStampBlock: React.FC<{
  settings: InstitutionalSettings;
  mode: PrintSignatureMode;
  signatoryName: string;
  signatoryTitle: string;
  signatureAssetUrl?: string;
}> = ({ settings, mode, signatoryName, signatoryTitle, signatureAssetUrl }) => {
  const showSign = mode === 'SIGN_AND_STAMP' || mode === 'SIGN_ONLY';
  const showStamp = mode === 'SIGN_AND_STAMP';

  return (
    <div className="inline-flex items-end gap-5">
      <div className="min-w-[210px]">
        <div className="h-14 flex items-end pb-1">
          {showSign ? (
            signatureAssetUrl ? (
              <img src={signatureAssetUrl} alt={signatoryName} className="h-12 object-contain" />
            ) : (
              <div className="text-lg italic font-serif text-slate-900 tracking-wide border-b border-transparent">
                {signatoryName.split(' ').slice(0, 2).join(' ')}
              </div>
            )
          ) : (
            <div className="w-44 border-b border-dotted border-slate-500 h-8" />
          )}
        </div>
        <div className="border-t border-slate-800 pt-1 text-[11px] leading-snug">
          <div className="font-bold text-slate-950 uppercase">{signatoryName}</div>
          <div className="text-slate-700">{signatoryTitle}</div>
          <div className="text-slate-600 text-[10px]">{settings.institutionName}</div>
        </div>
      </div>

      {showStamp ? (
        settings.assets.roundStampUrl ? (
          <img src={settings.assets.roundStampUrl} alt="Official GIS Stamp" className="w-20 h-20 object-contain" />
        ) : (
          <GisRoundStampSvg regNo={settings.registrationNo} />
        )
      ) : (
        mode === 'WET_INK' && (
          <div className="w-20 h-20 border border-dashed border-slate-400 flex items-center justify-center text-[8px] text-slate-400 text-center p-1">
            Official Stamp
          </div>
        )
      )}
    </div>
  );
};
