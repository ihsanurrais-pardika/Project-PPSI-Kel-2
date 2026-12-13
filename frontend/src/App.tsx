import React, { Suspense, lazy, useEffect, useState } from 'react';
import { AppProvider, useApp } from './context/AppContext';
import { ErrorBoundary } from './components/ErrorBoundary';
import { Layout } from './components/Layout';
import { Toast } from './components/Toast';
import { LoginPage } from './pages/LoginPage';

// Halaman dimuat saat pertama kali dibuka agar berkas JavaScript awal lebih kecil.
// Jika berkas halaman sudah terunduh (prefetch), halaman langsung dirender tanpa menunggu Suspense.
type PageModule = { default: React.ComponentType };

function lazyPage(load: () => Promise<PageModule>) {
  let loaded: React.ComponentType | null = null;
  const preload = () =>
    load().then((m) => {
      loaded = m.default;
      return m;
    });
  const LazyComponent = lazy(preload);
  const Page: React.FC = () => {
    const [Component] = useState<React.ComponentType>(() => loaded ?? LazyComponent);
    return <Component />;
  };
  return { Page, preload };
}

const pages = {
  DashboardAdminPage: lazyPage(() => import('./pages/DashboardAdminPage').then((m) => ({ default: m.DashboardAdminPage }))),
  FormUsulanMKPage: lazyPage(() => import('./pages/FormUsulanMKPage').then((m) => ({ default: m.FormUsulanMKPage }))),
  KebutuhanDepartemenPage: lazyPage(() => import('./pages/KebutuhanDepartemenPage').then((m) => ({ default: m.KebutuhanDepartemenPage }))),
  DataRuangKuliahPage: lazyPage(() => import('./pages/DataRuangKuliahPage').then((m) => ({ default: m.DataRuangKuliahPage }))),
  KetersediaanRuangPage: lazyPage(() => import('./pages/KetersediaanRuangPage').then((m) => ({ default: m.KetersediaanRuangPage }))),
  GeneratorJadwalPage: lazyPage(() => import('./pages/GeneratorJadwalPage').then((m) => ({ default: m.GeneratorJadwalPage }))),
  ValidasiKonflikPage: lazyPage(() => import('./pages/ValidasiKonflikPage').then((m) => ({ default: m.ValidasiKonflikPage }))),
  ApprovalWadekPage: lazyPage(() => import('./pages/ApprovalWadekPage').then((m) => ({ default: m.ApprovalWadekPage }))),
  JadwalTerpaduPage: lazyPage(() => import('./pages/JadwalTerpaduPage').then((m) => ({ default: m.JadwalTerpaduPage }))),
  PemakaianRuangPage: lazyPage(() => import('./pages/PemakaianRuangPage').then((m) => ({ default: m.PemakaianRuangPage }))),
  WadekWorkspacePage: lazyPage(() => import('./pages/WadekWorkspacePage').then((m) => ({ default: m.WadekWorkspacePage }))),
  DepartemenWorkspacePage: lazyPage(() => import('./pages/DepartemenWorkspacePage').then((m) => ({ default: m.DepartemenWorkspacePage }))),
  RiwayatVersiPage: lazyPage(() => import('./pages/RiwayatVersiPage').then((m) => ({ default: m.RiwayatVersiPage }))),
};

const DashboardAdminPage = pages.DashboardAdminPage.Page;
const FormUsulanMKPage = pages.FormUsulanMKPage.Page;
const KebutuhanDepartemenPage = pages.KebutuhanDepartemenPage.Page;
const DataRuangKuliahPage = pages.DataRuangKuliahPage.Page;
const KetersediaanRuangPage = pages.KetersediaanRuangPage.Page;
const GeneratorJadwalPage = pages.GeneratorJadwalPage.Page;
const ValidasiKonflikPage = pages.ValidasiKonflikPage.Page;
const ApprovalWadekPage = pages.ApprovalWadekPage.Page;
const JadwalTerpaduPage = pages.JadwalTerpaduPage.Page;
const PemakaianRuangPage = pages.PemakaianRuangPage.Page;
const WadekWorkspacePage = pages.WadekWorkspacePage.Page;
const DepartemenWorkspacePage = pages.DepartemenWorkspacePage.Page;
const RiwayatVersiPage = pages.RiwayatVersiPage.Page;

const PageLoading: React.FC = () => (
  <div className="flex min-h-[40vh] items-center justify-center text-sm text-slate-500">Memuat halaman...</div>
);

const AppContent: React.FC = () => {
  const { isLoggedIn, activePage, currentRole } = useApp();

  // Setelah login, unduh berkas halaman lain di latar belakang agar perpindahan menu tetap cepat.
  useEffect(() => {
    if (!isLoggedIn) return;
    const timer = window.setTimeout(() => {
      Object.values(pages).forEach(({ preload }) => void preload().catch(() => undefined));
    }, 1500);
    return () => window.clearTimeout(timer);
  }, [isLoggedIn]);

  // If user is not logged in, render the SSO Login Page
  if (!isLoggedIn) {
    return <LoginPage />;
  }

  // Wadek 1 dedicated executive workspace
  if (currentRole === 'wadek1') {
    return (
      <Suspense fallback={<PageLoading />}>
        <WadekWorkspacePage />
      </Suspense>
    );
  }

  // Department accounts (SI, IF, TK) dedicated workspace (UC-03 & UC-04)
  if (
    currentRole === 'departemen_si' ||
    currentRole === 'departemen_if' ||
    currentRole === 'departemen_tk'
  ) {
    return (
      <Suspense fallback={<PageLoading />}>
        <DepartemenWorkspacePage />
      </Suspense>
    );
  }

  // Standard Layout with pages for Admin and others
  const renderActivePage = () => {
    switch (activePage) {
      case 'dashboard_admin':
        return <DashboardAdminPage />;
      case 'form_usulan_mk':
        return <FormUsulanMKPage />;
      case 'kebutuhan_departemen':
      case 'kebutuhan_si':
      case 'kebutuhan_if':
      case 'kebutuhan_tk':
        return <KebutuhanDepartemenPage />;
      case 'inventaris_ruang':
        return <DataRuangKuliahPage />;
      case 'ketersediaan_ruang':
        return <KetersediaanRuangPage />;
      case 'utilisasi_heatmap':
        return currentRole === 'dosen' || currentRole === 'mahasiswa' ? <KetersediaanRuangPage /> : <PemakaianRuangPage />;
      case 'generator_jadwal':
      case 'optimasi_ga':
        return <GeneratorJadwalPage />;
      case 'validasi_konflik':
        return currentRole === 'admin' ? <ValidasiKonflikPage /> : <DashboardAdminPage />;
      case 'approval_wadek':
        return <ApprovalWadekPage />;
      case 'jadwal_kuliah':
        // Jadwal kuliah pribadi mahasiswa di luar scope (tanpa KRS)
        return currentRole === 'mahasiswa' ? <KetersediaanRuangPage /> : <JadwalTerpaduPage />;
      case 'audit_log':
      case 'riwayat_versi':
        return <RiwayatVersiPage />;
      default:
        return <DashboardAdminPage />;
    }
  };

  return (
    <Layout>
      <Suspense fallback={<PageLoading />}>{renderActivePage()}</Suspense>
    </Layout>
  );
};

export default function App() {
  return (
    <ErrorBoundary>
      <AppProvider>
        <AppContent />
        <Toast />
      </AppProvider>
    </ErrorBoundary>
  );
}
