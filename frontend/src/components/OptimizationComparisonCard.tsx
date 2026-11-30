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
              Perbandingan Penalti Sebelum &amp; Sesudah Optimasi (GA)
            </h3>
            <p className="text-xs text-slate-500 mt-1">
              {audience === 'admin'
                ? 'Belum ada riwayat optimasi Genetic Algorithm yang selesai di database. Jalankan Tahap 2 (Optimasi GA) pada menu Buat Jadwal Otomatis untuk menampilkan perbandingan penalti sebelum vs sesudah.'
                : 'Admin belum menjalankan Tahap 2 (Optimasi Genetic Algorithm) untuk draf jadwal saat ini. Perbandingan penalti sebelum & sesudah akan tampil otomatis setelah optimasi GA selesai.'}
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
      label: 'Jeda Jam Kosong Mahasiswa (P_Gap)',
      weight: wGap,
      before: comparison.before.gap_penalty,
      after: comparison.after.gap_penalty,
    },
    {
      label: 'Preferensi Waktu Dosen (P_Pref)',
      weight: wPref,
      before: comparison.before.pref_penalty,
      after: comparison.after.pref_penalty,
    },
    {
      label: 'Sebaran Hari Mengajar Dosen (P_Spread)',
      weight: wSpread,
      before: comparison.before.spread_penalty,
      after: comparison.after.spread_penalty,
    },
    {
      label: 'Pemborosan Kursi Ruangan (P_RoomWaste)',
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
                Perbandingan Penalti Sebelum &amp; Sesudah Optimasi GA
              </h3>
              <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-blue-50 text-blue-800 border border-blue-200 font-mono">
                Run #{comparison.run_id}
              </span>
            </div>
            <p className="text-xs text-slate-500 mt-0.5">
              Data riil dari tabel <code className="font-mono">proses_optimasi</code> • Seed:{' '}
              <strong className="font-mono text-slate-700">{comparison.seed ?? '-'}</strong> •{' '}
              {comparison.generations_run} generasi ({comparison.elapsed_seconds}s)
              {comparison.moved_classes != null ? ` • ${comparison.moved_classes} kelas dioptimalkan` : ''}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
            <TrendingDown className="w-3.5 h-3.5" />
            Perbaikan {comparison.improvement_pct}%
          </span>
          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-bold bg-blue-50 text-blue-800 border border-blue-200">
            <CheckCircle2 className="w-3.5 h-3.5" />
            Hard Conflict: {comparison.hard_violations_before ?? 0} → {comparison.hard_violations_after ?? 0}
          </span>
        </div>
      </div>

      {/* 3 KPI Perbandingan Total */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200">
          <div className="text-[11px] font-semibold text-slate-500">Total Penalti Sebelum Optimasi GA</div>
          <div className="text-2xl font-black text-slate-900 mt-0.5 tabular-nums">
            {comparison.before.weighted}
          </div>
          <div className="text-[10px] text-slate-500 mt-0.5">Draf awal hasil CP-SAT (0 bentrok)</div>
        </div>

        <div className="p-3.5 rounded-xl bg-blue-50/70 border border-blue-200">
          <div className="text-[11px] font-semibold text-blue-800">Total Penalti Sesudah Optimasi GA</div>
          <div className="text-2xl font-black text-blue-900 mt-0.5 tabular-nums">
            {comparison.after.weighted}
          </div>
          <div className="text-[10px] text-blue-700 mt-0.5">Hasil evolusi {comparison.generations_run} generasi</div>
        </div>

        <div className="p-3.5 rounded-xl bg-emerald-50/70 border border-emerald-200">
          <div className="text-[11px] font-semibold text-emerald-800">Penurunan Penalti</div>
          <div className="text-2xl font-black text-emerald-700 mt-0.5 tabular-nums flex items-center gap-1.5">
            <Sparkles className="w-5 h-5" />
            {deltaTotal > 0 ? `-${deltaTotal}` : deltaTotal}
          </div>
          <div className="text-[10px] text-emerald-700 mt-0.5">
            {comparison.improvement_pct > 0
              ? `Penalti berkurang ${comparison.improvement_pct}%`
              : 'Draf CP-SAT sudah berada di titik optimal'}
          </div>
        </div>
      </div>

      {/* Tabel Rincian 4 Komponen Penalti */}
      <div className="overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead>
            <tr className="border-b border-slate-200 bg-slate-50 text-[10px] uppercase tracking-wider text-slate-500 font-bold">
              <th className="py-2.5 px-3">Komponen Soft Constraint</th>
              <th className="py-2.5 px-3 text-center">Bobot</th>
              <th className="py-2.5 px-3 text-right">Sebelum Optimasi GA</th>
              <th className="py-2.5 px-3 text-right">Sesudah Optimasi GA</th>
              <th className="py-2.5 px-3 text-right">Tertimbang (Sebelum → Sesudah)</th>
              <th className="py-2.5 px-3 text-center">Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {rows.map((r) => {
              const diff = r.before - r.after;
              const wBefore = r.before * r.weight;
              const wAfter = r.after * r.weight;
              return (
                <tr key={r.label} className="hover:bg-slate-50/70">
                  <td className="py-2.5 px-3 font-semibold text-slate-800">{r.label}</td>
                  <td className="py-2.5 px-3 text-center font-mono text-blue-700 font-bold">×{r.weight}</td>
                  <td className="py-2.5 px-3 text-right font-mono text-slate-700">{r.before}</td>
                  <td className="py-2.5 px-3 text-right font-mono font-bold text-slate-900">{r.after}</td>
                  <td className="py-2.5 px-3 text-right font-mono text-slate-700">
                    {wBefore} → <strong className={wAfter < wBefore ? 'text-emerald-700' : 'text-slate-900'}>{wAfter}</strong>
                  </td>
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
                      {diff > 0 ? `Membaik (-${diff})` : diff < 0 ? `+${Math.abs(diff)}` : 'Tetap'}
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
            <span>Tren Penurunan Penalti Antar Generasi (Riil Database)</span>
            <span className="font-mono text-blue-700">
              Gen 1 ({history[0]}) → Gen {history.length} ({history[history.length - 1]})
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
              Gen 1 (Z={history[0]})
            </text>
            <text x="580" y="160" fontSize="10" fill="#082c78" fontWeight="bold">
              Gen {history.length} (Z={history[history.length - 1]})
            </text>
          </svg>
        </div>
      )}

      {/* Parameter Ringkas NF-12 */}
      {comparison.params && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 rounded-xl bg-slate-50 border border-slate-100 px-3 py-2 text-center text-[10px] text-slate-500">
          <div>
            Populasi
            <div className="font-mono font-bold text-slate-800">{comparison.params.population_size} Kromosom</div>
          </div>
          <div>
            Maks. Generasi
            <div className="font-mono font-bold text-slate-800">{comparison.params.generations} Gen</div>
          </div>
          <div>
            Crossover (Cr)
            <div className="font-mono font-bold text-slate-800">{comparison.params.crossover_rate}</div>
          </div>
          <div>
            Mutasi (Mr)
            <div className="font-mono font-bold text-slate-800">{comparison.params.mutation_rate}</div>
          </div>
        </div>
      )}
    </section>
  );
};
