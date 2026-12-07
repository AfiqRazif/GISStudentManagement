import React, { useState } from 'react';
import { GoogleAuthProvider, signInWithPopup } from 'firebase/auth';
import { ShieldCheck, Building2, ArrowRight } from 'lucide-react';
import { auth } from '../lib/firebase';

export const AuthGate: React.FC = () => {
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const handleGoogleLogin = async () => {
    setLoading(true);
    setErrorMsg('');
    try {
      const provider = new GoogleAuthProvider();
      await signInWithPopup(auth, provider);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to complete Google Sign-In.';
      setErrorMsg(msg);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-100 flex flex-col justify-center items-center p-6">
      <div className="w-full max-w-md bg-white border border-slate-200 rounded-lg p-8">
        <div className="flex items-center gap-3 pb-6 border-b border-slate-200">
          <div className="w-11 h-11 rounded bg-slate-900 text-white flex items-center justify-center shrink-0">
            <Building2 className="w-6 h-6" />
          </div>
          <div>
            <h1 className="text-lg font-semibold text-slate-900 leading-tight">
              Global Institute of Studies
            </h1>
            <p className="text-xs text-slate-500 mt-0.5">
              Managed by NZ Academy Sdn. Bhd. (519062-A)
            </p>
          </div>
        </div>

        <div className="mt-6">
          <h2 className="text-base font-semibold text-slate-900">
            Academic &amp; Registry Operations Portal
          </h2>
          <p className="text-sm text-slate-600 mt-1.5 leading-relaxed">
            Sign in with your verified institutional Google account to access Diploma (e-IPTS) and SKM (MySPIKE) student records, fee ledgers, official A4 document generation, and executive BOD reporting.
          </p>
        </div>

        {errorMsg && (
          <div className="mt-4 p-3 bg-rose-50 border border-rose-200 rounded text-xs text-rose-800">
            {errorMsg}
          </div>
        )}

        <button
          type="button"
          onClick={handleGoogleLogin}
          disabled={loading}
          className="mt-6 w-full flex items-center justify-center gap-2.5 px-4 py-2.5 bg-slate-900 text-white text-sm font-medium rounded hover:bg-slate-800 disabled:opacity-60 transition-colors cursor-pointer"
        >
          <span>{loading ? 'Signing in...' : 'Sign in with Google'}</span>
          <ArrowRight className="w-4 h-4" />
        </button>

        <div className="mt-6 pt-5 border-t border-slate-200 flex items-start gap-2.5 text-xs text-slate-500">
          <ShieldCheck className="w-4 h-4 text-slate-700 shrink-0 mt-0.5" />
          <span>
            7-tier Role-Based Access Control enforced across Master Admin, Diploma Admin, SKM Admin, SKM Coordinator, PP, Lecturer, and Front Office staff.
          </span>
        </div>
      </div>

      <p className="mt-6 text-xs text-slate-500 text-center max-w-md">
        Complex 1, 7465-7470, Putra Point 1, Jalan BBN 1/1A, Bandar Baru Nilai, 71800 Nilai, Negeri Sembilan · Tel: 06-8500688
      </p>
    </div>
  );
};
