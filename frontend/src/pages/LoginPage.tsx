import React, { useState } from 'react';
import { useApp } from '../context/AppContext';
import {
  Lock,
  User,
  ShieldCheck,
  CheckCircle2,
  AlertTriangle,
  Loader2,
  Layers,
  MapPin,
  ArrowRight,
  Eye,
  EyeOff,
  Cloud,
  HelpCircle,
  Building2,
  X,
  ShieldAlert,
} from 'lucide-react';

export const LoginPage: React.FC = () => {
  const { login, showToast } = useApp();

  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [rememberMe, setRememberMe] = useState(true);
  const [showPassword, setShowPassword] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [showErrorPopup, setShowErrorPopup] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');

    const trimmedUser = username.trim();
    const trimmedPw = password.trim();

    if (!trimmedUser || !trimmedPw) {
      const msg = 'Sandi atau NIP/NIM/Email Anda salah.';
      setErrorMsg(msg);
      setShowErrorPopup(true);
      showToast(msg, 'warning');
      return;
    }

    setIsLoading(true);

    try {
      // Request ke Backend API Server (Membaca data riil dari tabel database MySQL Laragon)
      let response: Response | null = await fetch(`${import.meta.env.VITE_API_URL || ''}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ identifier: trimmedUser, password: trimmedPw }),
      }).catch(() => null);

      // Fallback koneksi langsung ke port 8000 jika proxy vite belum aktif
      if (!response) {
        response = await fetch('http://127.0.0.1:8000/api/auth/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ identifier: trimmedUser, password: trimmedPw }),
        }).catch(() => null);
      }

      if (!response?.ok) setIsLoading(false);

      // Hanya 400/401 yang berarti kredensial salah. Status lain (mis. proxy 500/502/504 saat backend mati,
      // atau 503 saat database tidak aktif) berarti sistem sedang tidak dapat diakses.
      if (response && !response.ok && response.status !== 400 && response.status !== 401) {
        response = null;
      }

      if (response) {
        if (response.ok) {
          const data = await response.json();
          await login(data.user.role, data.user, data.token);
          showToast(data.message || `Login berhasil sebagai ${data.role}`, 'success');
          return;
        } else {
          // Status 401 Unauthorized dari database (Data tidak ditemukan, kosong, atau password salah)
          const errData = await response.json().catch(() => ({}));
          const detailMsg = errData.detail || 'Sandi atau NIP/NIM/Email Anda salah.';
          setErrorMsg(detailMsg);
          setShowErrorPopup(true);
          showToast('Sandi atau NIP/NIM/Email Anda salah.', 'error');
          return;
        }
      } else {
        // Jika server backend belum dijalankan
        const failMsg = 'Sistem sedang tidak dapat diakses. Silakan coba beberapa saat lagi atau hubungi admin fakultas.';
        setErrorMsg(failMsg);
        setShowErrorPopup(true);
        showToast(failMsg, 'error');
        return;
      }
    } catch (err) {
      setIsLoading(false);
      const failMsg = 'Terjadi kesalahan saat memeriksa akun Anda. Silakan coba lagi.';
      setErrorMsg(failMsg);
      setShowErrorPopup(true);
      showToast(failMsg, 'error');
    }
  };



  return (
    <div className="min-h-screen bg-slate-100/80 flex items-center justify-center p-4 md:p-8 font-sans selection:bg-blue-600 selection:text-white">
      {/* ── POPUP MODAL NOTIFIKASI JIKA SALAH KREDENSIAL ── */}
      {showErrorPopup && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs animate-in fade-in duration-150">
          <div className="bg-white rounded-2xl max-w-sm w-full p-6 shadow-2xl border border-rose-100 text-center animate-in zoom-in-95 duration-150 relative">
            <button
              onClick={() => setShowErrorPopup(false)}
              className="absolute right-3.5 top-3.5 text-slate-400 hover:text-slate-600 p-1 rounded-lg hover:bg-slate-100 transition-colors cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>

            <div className="w-12 h-12 rounded-2xl bg-rose-100 text-rose-600 flex items-center justify-center mx-auto mb-3.5 border border-rose-200">
              <ShieldAlert className="w-6 h-6 text-rose-600" />
            </div>

            <h4 className="text-base font-bold text-slate-800 mb-1.5">
              Autentikasi Gagal
            </h4>

            <p className="text-xs md:text-sm text-slate-600 leading-relaxed mb-5 font-medium">
              {errorMsg || 'Sandi atau NIP/NIM/Email Anda salah.'}
            </p>

            <button
              type="button"
              onClick={() => {
                setShowErrorPopup(false);
                setPassword('');
              }}
              className="w-full py-2.5 px-4 rounded-xl text-xs font-bold text-white bg-rose-600 hover:bg-rose-700 active:scale-[0.99] transition-all shadow-sm cursor-pointer"
            >
              Coba Lagi
            </button>
          </div>
        </div>
      )}

      {/* ── CARD LOGIN UTAMA ── */}
      <div className="bg-white rounded-2xl shadow-xl max-w-5xl w-full grid grid-cols-1 lg:grid-cols-12 overflow-hidden border border-slate-200/80">
        {/* Left Side: Institutional Blue Brand Hero (6 cols) */}
        <div className="lg:col-span-6 bg-[#082c78] p-8 md:p-10 text-white flex flex-col justify-between relative overflow-hidden">
          {/* Top Brand Identity */}
          <div className="relative z-10">
            <div className="flex items-center justify-between gap-3 mb-6">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl flex items-center justify-center font-bold text-lg shadow-sm">
                  <img src="LOGO_FTI_SOSMED-03.png" alt="logo" />
                </div>
                <div>
                  <div className="font-bold text-xs tracking-wider uppercase leading-tight text-white">
                    UNIVERSITAS ANDALAS
                  </div>
                  <div className="text-[11px] text-blue-100 font-medium">
                    Fakultas Teknologi Informasi
                  </div>
                </div>
              </div>

              <span className="px-2.5 py-0.5 rounded-full text-[10px] font-semibold bg-white/10 text-emerald-300 border border-white/20 flex items-center gap-1.5">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                Akreditasi Unggul
              </span>
            </div>


            <h2 className="text-2xl md:text-[26px] font-bold text-white leading-snug mb-3 tracking-tight">
              Sistem Informasi Penjadwalan Perkuliahan &amp; Manajemen Ruang Terintegrasi
            </h2>

            <p className="text-xs text-blue-100/90 leading-relaxed font-normal">
              Susun jadwal kuliah secara otomatis tanpa bentrok, pantau ketersediaan ruang, dan kelola usulan mata kuliah dari setiap departemen dalam satu tempat.
            </p>
          </div>

          {/* Middle: Campus Illustration / Limau Manis Card */}
          <div className="relative z-10 my-6 bg-[#172554]/90 rounded-xl p-4 border border-blue-300/20">
            <div className="h-28 rounded-lg bg-gradient-to-r from-slate-900 via-blue-950 to-slate-900 border border-white/10 relative overflow-hidden flex items-end p-3 shadow-inner">
              <div className="absolute inset-0 opacity-30 bg-[radial-gradient(#3b82f6_1px,transparent_1px)] [background-size:12px_12px]" />
              <div className="absolute inset-0 flex items-center justify-center opacity-20">
                <Building2 className="w-28 h-28 text-white" />
              </div>
              <div className="relative z-10 w-full flex items-center justify-between text-xs text-white">
                <span className="flex items-center gap-1.5 font-medium text-[11px]">
                  <MapPin className="w-3.5 h-3.5 text-blue-400" />
                  Kampus Limau Manis, Padang
                </span>
              </div>
            </div>

            {/* 3 Metric Sub-boxes */}
            <div className="grid grid-cols-3 gap-2 pt-3 text-center border-t border-white/10 mt-3">
              <div className="bg-white/5 rounded-lg p-2">
                <div className="text-[10px] text-blue-200">Jadwal Kuliah</div>
                <div className="text-xs font-bold text-white mt-0.5">Otomatis</div>
                <div className="text-[10px] text-emerald-300 flex items-center justify-center gap-1 mt-0.5">
                  <CheckCircle2 className="w-2.5 h-2.5" /> Tanpa Bentrok
                </div>
              </div>

              <div className="bg-white/5 rounded-lg p-2">
                <div className="text-[10px] text-blue-200">Departemen FTI</div>
                <div className="text-xs font-bold text-white mt-0.5">SI • IF • TK</div>
                <div className="text-[10px] text-blue-300 flex items-center justify-center gap-1 mt-0.5">
                  <Layers className="w-2.5 h-2.5" /> 3 Departemen
                </div>
              </div>

              <div className="bg-white/5 rounded-lg p-2">
                <div className="text-[10px] text-blue-200">Ruang Kuliah</div>
                <div className="text-xs font-bold text-white mt-0.5">Gedung G &amp; H</div>
                <div className="text-[10px] text-emerald-300 flex items-center justify-center gap-1 mt-0.5">
                  <Cloud className="w-2.5 h-2.5" /> Cek Ketersediaan
                </div>
              </div>
            </div>
          </div>

          {/* Bottom Footer */}
          <div className="relative z-10 flex items-center justify-between text-[11px] text-blue-200/80 pt-2 border-t border-white/10">
            <span>© {new Date().getFullYear()} Universitas Andalas</span>
            <span className="text-[10px]">Fakultas Teknologi Informasi</span>
          </div>
        </div>

        {/* Right Side: SSO Login Form (6 cols) */}
        <div className="lg:col-span-6 p-8 md:p-10 flex flex-col bg-white">
          <div className="flex-1 flex flex-col justify-center py-6">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-blue-700 mb-2">
              <ShieldCheck className="w-4 h-4 text-blue-700" />
              <span>Masuk ke SIPRAMA</span>
            </div>
            <h3 className="text-2xl md:text-[26px] font-bold text-slate-800 tracking-tight leading-snug">
              Selamat Datang Kembali
            </h3>
            <p className="text-sm text-slate-500 mt-1.5 leading-relaxed">
              Masuk dengan akun Anda untuk melihat dan mengelola jadwal sesuai peran Anda.
            </p>

            {/* Error Message Inline (selain Popup) */}
            {errorMsg && (
              <div className="mt-5 p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                <span className="font-medium leading-relaxed">{errorMsg}</span>
              </div>
            )}

            {/* Form Input */}
            <form onSubmit={handleSubmit} className="mt-7 space-y-5">
              <div>
                <label className="block text-sm font-semibold text-slate-700 mb-1.5">
                  Email / NIP / NIM
                </label>
                <div className="relative">
                  <User className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder="Masukkan email, NIP, atau NIM"
                    className="w-full pl-9 pr-3 py-3 text-sm rounded-lg border border-slate-200 focus:border-blue-600 focus:ring-1 focus:ring-blue-600 focus:outline-hidden text-slate-800"
                  />
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="text-sm font-semibold text-slate-700">
                    Kata Sandi
                  </label>
                  <a
                    href="#lupa-password"
                    onClick={(e) => {
                      e.preventDefault();
                      showToast('Silakan hubungi UPT TIK UNAND untuk verifikasi reset kata sandi.', 'info');
                    }}
                    className="text-xs font-semibold text-blue-600 hover:text-blue-800"
                  >
                    Lupa Password?
                  </a>
                </div>
                <div className="relative">
                  <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type={showPassword ? 'text' : 'password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Masukkan kata sandi"
                    className="w-full pl-9 pr-9 py-3 text-sm rounded-lg border border-slate-200 focus:border-blue-600 focus:ring-1 focus:ring-blue-600 focus:outline-hidden text-slate-800"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    className="text-slate-400 hover:text-slate-600 absolute right-3 top-1/2 -translate-y-1/2 p-0.5 cursor-pointer"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <div className="flex items-center justify-between">
                <label className="flex items-center gap-2 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={rememberMe}
                    onChange={(e) => setRememberMe(e.target.checked)}
                    className="w-4 h-4 text-blue-700 rounded border-slate-300"
                  />
                  <span className="text-sm text-slate-600">
                    Ingat sesi perangkat ini
                  </span>
                </label>

              </div>

              <button
                type="submit"
                disabled={isLoading}
                className="w-full py-3 px-4 rounded-xl font-bold text-sm text-white bg-[#082c78] hover:bg-[#0c3999] active:scale-[0.99] shadow-sm flex items-center justify-center gap-2 transition-all cursor-pointer disabled:opacity-60"
              >
                {isLoading ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Memeriksa akun...</span>
                  </>
                ) : (
                  <>
                    <span>Masuk</span>
                    <ArrowRight className="w-4 h-4" />
                  </>
                )}
              </button>
            </form>
          </div>

          {/* Bottom Help */}
          <div className="pt-2 border-t border-slate-100 flex items-center justify-between gap-3 text-[11px] text-slate-500">
            <span>UPT TIK UNAND &bull; FTI Kampus Limau Manis</span>
            <span className="text-slate-400">Butuh bantuan? Hubungi admin fakultas</span>
          </div>
        </div>
      </div>
    </div>
  );
};
