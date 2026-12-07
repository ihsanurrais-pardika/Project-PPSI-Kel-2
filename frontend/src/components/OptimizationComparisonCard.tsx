import React from 'react';
import { Dna, TrendingDown, CheckCircle2, Info, Sparkles } from 'lucide-react';

export interface OptimizationComparisonData {
  run_id: number;
  source_version_id?: number | null;
  result_version_id?: number | null;
  status?: string;
  seed?: number | null;
  generations_run: number;
  elapsed_seconds: number;
  before: {
    gap_penalty: number;
    pref_penalty: number;
    spread_penalty: number;
    waste_penalty: number;
    weighted: number;
  };
  after: {
    gap_penalty: number;
    pref_penalty: number;
    spread_penalty: number;
    waste_penalty: number;
    weighted: number;
  };
  improvement_pct: number;
  moved_classes?: number | null;
  total_classes?: number | null;
  hard_violations_before?: number;
  hard_violations_after?: number;
  fitness_history?: number[];
  params?: {
    population_size: number;
    generations: number;
    crossover_rate: number;
    mutation_rate: number;
    w_gap: number;
    w_pref: number;
    w_spread: number;
    w_waste: number;
  };
  waktu_selesai?: string | null;
}

interface Props {
  comparison?: OptimizationComparisonData | null;
  audience?: 'admin' | 'wadek1';
}

export const OptimizationComparisonCard: React.FC<Props> = ({ comparison, audience = 'admin' }) => {
  if (!comparison) {
    return (
      <section className="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs">
        <div className="flex items-start gap-3">
          <div className="w-9 h-9 rounded-xl bg-blue-50 text-blue-700 flex items-center justify-center shrink-0">
            <Info className="w-5 h-5" />
          </div>
          <div>
            <h3 className="text-sm font-bold text-slate-900">
              Hasil Penyempurnaan Jadwal
            </h3>
            <p className="text-xs text-slate-500 mt-1">
              {audience === 'admin'
                ? 'Jadwal belum disempurnakan. Jalankan langkah "Sempurnakan Jadwal" di menu Buat Jadwal Otomatis untuk melihat perbandingan sebelum dan sesudah.'
                : 'Admin belum menyempurnakan draf jadwal ini. Perbandingan sebelum dan sesudah akan tampil di sini setelah selesai.'}
            </p>
          </div>
        </div>
      </section>
    );
  }

  const deltaTotal = Number((comparison.before.weighted - comparison.after.weighted).toFixed(2));
  const wGap = comparison.params?.w_gap ?? 10;
  const wPref = comparison.params?.w_pref ?? 4;
  const wSpread = comparison.params?.w_spread ?? 3;
  const wWaste = comparison.params?.w_waste ?? 1;

  const rows = [
    {
      label: 'Jam kosong mahasiswa',
      weight: wGap,
      before: comparison.before.gap_penalty,
      after: comparison.after.gap_penalty,
    },
    {
      label: 'Waktu mengajar tidak sesuai keinginan dosen',
      weight: wPref,
      before: comparison.before.pref_penalty,
      after: comparison.after.pref_penalty,
    },
    {
      label: 'Hari mengajar dosen terlalu tersebar',
      weight: wSpread,
      before: comparison.before.spread_penalty,
      after: comparison.after.spread_penalty,
    },
    {
      label: 'Ruang terlalu besar untuk jumlah peserta',
      weight: wWaste,
      before: comparison.before.waste_penalty,
      after: comparison.after.waste_penalty,
    },
  ];

  // Build dynamic SVG polyline from real fitness_history
  const history = comparison.fitness_history && comparison.fitness_history.length > 1
    ? comparison.fitness_history
    : [comparison.before.weighted, comparison.after.weighted];
  const maxVal = Math.max(...history, 1);
  const minVal = Math.min(...history, 0);
  const span = Math.max(maxVal - minVal, 1);
  const points = history
    .map((val, idx) => {
      const x = 24 + (idx / Math.max(history.length - 1, 1)) * 652;
      const y = 145 - ((val - minVal) / span) * 115;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');

  return (
    <section className="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs space-y-4">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 border-b border-slate-100 pb-3">
        <div className="flex items-start gap-2.5">
          <div className="w-9 h-9 rounded-xl bg-blue-50 text-blue-700 flex items-center justify-center shrink-0">
            <Dna className="w-5 h-5" />
          </div>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h3 className="text-sm font-bold text-slate-900">
                Hasil Penyempurnaan Jadwal
              </h3>
            </div>
            <p className="text-xs text-slate-500 mt-0.5">
              Membandingkan draf jadwal sebelum dan sesudah disempurnakan. Semakin kecil skor, semakin nyaman jadwalnya.
              {comparison.moved_classes != null ? ` ${comparison.moved_classes} kelas dipindahkan ke waktu yang lebih baik.` : ''}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
            <TrendingDown className="w-3.5 h-3.5" />
            Lebih baik {comparison.improvement_pct}%
          </span>
          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-bold bg-blue-50 text-blue-800 border border-blue-200">
            <CheckCircle2 className="w-3.5 h-3.5" />
            Bentrok: {comparison.hard_violations_before ?? 0} → {comparison.hard_violations_after ?? 0}
          </span>
        </div>
      </div>

      {/* 3 KPI Perbandingan Total */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200">
          <div className="text-[11px] font-semibold text-slate-500">Skor Ketidaksesuaian Sebelum</div>
          <div className="text-2xl font-black text-slate-900 mt-0.5 tabular-nums">
            {comparison.before.weighted}
          </div>
          <div className="text-[10px] text-slate-500 mt-0.5">Draf awal (tanpa bentrok)</div>
        </div>

        <div className="p-3.5 rounded-xl bg-blue-50/70 border border-blue-200">
          <div className="text-[11px] font-semibold text-blue-800">Skor Ketidaksesuaian Sesudah</div>
          <div className="text-2xl font-black text-blue-900 mt-0.5 tabular-nums">
            {comparison.after.weighted}
          </div>
          <div className="text-[10px] text-blue-700 mt-0.5">Setelah disempurnakan</div>
        </div>

        <div className="p-3.5 rounded-xl bg-emerald-50/70 border border-emerald-200">
          <div className="text-[11px] font-semibold text-emerald-800">Pengurangan Skor</div>
          <div className="text-2xl font-black text-emerald-700 mt-0.5 tabular-nums flex items-center gap-1.5">
            <Sparkles className="w-5 h-5" />
            {deltaTotal > 0 ? `-${deltaTotal}` : deltaTotal}
          </div>
          <div className="text-[10px] text-emerald-700 mt-0.5">
            {comparison.improvement_pct > 0
              ? `Berkurang ${comparison.improvement_pct}%`
              : 'Draf awal sudah optimal'}
          </div>
        </div>
      </div>

      {/* Tabel Rincian 4 Komponen Penalti */}
      <div className="overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead>
            <tr className="border-b border-slate-200 bg-slate-50 text-[10px] uppercase tracking-wider text-slate-500 font-bold">
              <th className="py-2.5 px-3">Aspek Kenyamanan</th>
              <th className="py-2.5 px-3 text-right">Sebelum</th>
              <th className="py-2.5 px-3 text-right">Sesudah</th>
              <th className="py-2.5 px-3 text-center">Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {rows.map((r) => {
              const diff = r.before - r.after;
              return (
                <tr key={r.label} className="hover:bg-slate-50/70">
                  <td className="py-2.5 px-3 font-semibold text-slate-800">{r.label}</td>
                  <td className="py-2.5 px-3 text-right font-mono text-slate-700">{r.before}</td>
                  <td className="py-2.5 px-3 text-right font-mono font-bold text-slate-900">{r.after}</td>
                  <td className="py-2.5 px-3 text-center">
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                        diff > 0
                          ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                          : diff < 0
                          ? 'bg-amber-50 text-amber-700 border border-amber-200'
                          : 'bg-slate-100 text-slate-600'
                      }`}
                    >
                      {diff > 0 ? `Membaik (-${diff})` : diff < 0 ? `Bertambah (+${Math.abs(diff)})` : 'Tetap'}
                    </span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* Grafik Tren Konvergensi Penalti (Riil dari fitness_history) */}
      {history.length > 1 && (
        <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200">
          <div className="flex items-center justify-between text-[11px] font-bold text-slate-700 mb-2">
            <span>Perkembangan Skor Selama Penyempurnaan</span>
            <span className="font-mono text-blue-700">
              Awal {history[0]} → Akhir {history[history.length - 1]}
            </span>
          </div>
          <svg viewBox="0 0 700 165" className="w-full h-32">
            <path d="M24 30 H676 M24 88 H676 M24 145 H676" stroke="#dbe6ff" strokeDasharray="4 4" />
            <polyline
              fill="none"
              stroke="#082c78"
              strokeWidth="3"
              strokeLinejoin="round"
              strokeLinecap="round"
              points={points}
            />
            <text x="24" y="160" fontSize="10" fill="#64748b">
              Awal ({history[0]})
            </text>
            <text x="580" y="160" fontSize="10" fill="#082c78" fontWeight="bold">
              Akhir ({history[history.length - 1]})
            </text>
          </svg>
        </div>
      )}

    </section>
  );
};
