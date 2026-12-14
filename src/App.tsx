/* Copyright (c) 2026 Simon C.-Y. Wong. All rights reserved. */
/* Hallmark · pre-emit critique: P5 H5 E5 S4 R5 V4 */
import React, { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react';
import {
  BrowserRouter,
  Link,
  Navigate,
  Route,
  Routes,
  useLocation,
  useNavigate,
} from 'react-router-dom';
import { AuthProvider, useAuth } from './contexts/AuthContext';
import { ErrorBoundary } from './components/ErrorBoundary';
import { TopPetHeader } from './components/shell/TopPetHeader';
import { BottomTabBar } from './components/shell/BottomTabBar';
import { SystemSnackbar } from './components/overlays/SystemSnackbar';
import { HomeDailyPage } from './pages/HomeDailyPage';
import { LoginPage } from './pages/LoginPage';
import { carelinkStore, type PetProfile } from './services/carelinkStore';
import { apiClient } from './services/apiClient';
import { useHapticAudio } from './hooks/useHapticAudio';
import { useRealtimeReferrals } from './hooks/useRealtimeReferrals';
import { useSwipeTabs } from './hooks/useSwipeTabs';
import { usePwaInstall } from './hooks/usePwaInstall';
import { DesktopWidgetsDrawer } from './components/widgets/DesktopWidgetsDrawer';
import {
  HydrationMeterBar,
  useAnimatedNumber,
} from './components/widgets/HydrationMeterBar';
import { syncDesktopWidgetState } from './utils/widgetSync';

const FGSScannerPage = lazy(() =>
  import('./pages/FGSScannerPage').then((m) => ({ default: m.FGSScannerPage }))
);
const AIChatTriagePage = lazy(() =>
  import('./pages/AIChatTriagePage').then((m) => ({ default: m.AIChatTriagePage }))
);
const TrendsBloodPage = lazy(() =>
  import('./pages/TrendsBloodPage').then((m) => ({ default: m.TrendsBloodPage }))
);
const SitterHandoverPage = lazy(() =>
  import('./pages/SitterHandoverPage').then((m) => ({ default: m.SitterHandoverPage }))
);
const PetProfilePage = lazy(() =>
  import('./pages/PetProfilePage').then((m) => ({ default: m.PetProfilePage }))
);
const SitterPortalPage = lazy(() =>
  import('./pages/SitterPortalPage').then((m) => ({ default: m.SitterPortalPage }))
);
const BetaFeedbackPage = lazy(() =>
  import('./pages/BetaFeedbackPage').then((m) => ({ default: m.BetaFeedbackPage }))
);
const AdminFGSDatasetPage = lazy(() =>
  import('./pages/AdminFGSDatasetPage').then((m) => ({ default: m.AdminFGSDatasetPage }))
);
const AdminClinicCRMPage = lazy(() =>
  import('./pages/AdminClinicCRMPage').then((m) => ({ default: m.AdminClinicCRMPage }))
);
const AdminBetaAnalyticsPage = lazy(() =>
  import('./pages/AdminBetaAnalyticsPage').then((m) => ({ default: m.AdminBetaAnalyticsPage }))
);
const ShareablePacketPage = lazy(() =>
  import('./pages/ShareablePacketPage').then((m) => ({ default: m.ShareablePacketPage }))
);
const PetPassportOnboardingPage = lazy(() =>
  import('./pages/PetPassportOnboardingPage').then((m) => ({
    default: m.PetPassportOnboardingPage,
  }))
);

const CORE_TAB_ROUTES = [
  '/app/home',
  '/app/fgs-scan',
  '/app/chat',
  '/app/trends',
  '/app/sitters',
] as const;

function getTabIndex(pathname: string): number {
  if (pathname === '/' || pathname.startsWith('/app/home') || pathname.startsWith('/app/daily')) return 0;
  if (pathname.startsWith('/app/fgs-scan') || pathname.startsWith('/app/fgs-scanner')) return 1;
  if (pathname.startsWith('/app/chat')) return 2;
  if (pathname.startsWith('/app/trends') || pathname.startsWith('/app/blood-test')) return 3;
  if (pathname.startsWith('/app/sitters') || pathname.startsWith('/app/sitter') || pathname.startsWith('/app/clinics')) {
    return 4;
  }
  return -1;
}

const RouteSkeleton: React.FC = () => (
  <div className="route-skeleton" aria-busy="true" aria-label="載入頁面內容">
    <div className="route-skeleton__bar route-skeleton__bar--lg" />
    <div className="route-skeleton__card" />
    <div className="route-skeleton__card route-skeleton__card--tall" />
  </div>
);

const ProtectedRoute: React.FC<{
  children: React.ReactNode;
  needsPassportOnboarding?: boolean;
}> = ({ children, needsPassportOnboarding = false }) => {
  const { isAuthenticated, isLoading } = useAuth();
  const location = useLocation();

  if (isLoading) {
    return (
      <section className="stitch-card" style={{ textAlign: 'center', padding: '32px 16px' }}>
        <p className="brand-subtitle mono-val">正在驗證 PetPulse AI 雲端登入工作階段...</p>
      </section>
    );
  }

  if (!isAuthenticated) {
    return <Navigate to="/login" state={{ from: location.pathname }} replace />;
  }

  if (needsPassportOnboarding && !location.pathname.startsWith('/app/onboarding-passport')) {
    return <Navigate to="/app/onboarding-passport" replace />;
  }

  return <>{children}</>;
};

const AppLayout: React.FC = () => {
  const location = useLocation();
  const navigate = useNavigate();
  const { isAuthenticated, user, workspaceVersion } = useAuth();
  const {
    hapticEnabled,
    toggleHapticAudio,
    triggerWaterDropTap,
    triggerConfirmChord,
  } = useHapticAudio();
  const { redAlertCount } = useRealtimeReferrals();

  const [pets, setPets] = useState<PetProfile[]>(() => carelinkStore.getPets());
  const [selectedPetId, setSelectedPetId] = useState<string>(
    () => carelinkStore.getPets()[0]?.id || 'pet-miso-001'
  );
  const [snackbar, setSnackbar] = useState<{
    message: string;
    detail?: string;
  } | null>(null);
  const [widgetsOpen, setWidgetsOpen] = useState(false);
  const [pinnedMiniWidget, setPinnedMiniWidget] = useState(false);
  const [careLogVersion, setCareLogVersion] = useState(0);
  const { canInstall, isStandalone, isIosSafari, promptInstall } = usePwaInstall();

  const viewportRef = useRef<HTMLElement>(null);

  useEffect(() => {
    const latestPets = carelinkStore.getPets();
    setPets(latestPets);
    if (latestPets.length > 0 && !latestPets.some((p) => p.id === selectedPetId)) {
      setSelectedPetId(latestPets[0].id);
    }
  }, [workspaceVersion, selectedPetId]);

  const selectedPet = pets.find((p) => p.id === selectedPetId) || pets[0];
  const currentCareLog = carelinkStore.getDailyCareLog(selectedPet.id);
  const animatedMiniWaterMl = useAnimatedNumber(currentCareLog.water_ml, 480);
  const latestFgsRecord =
    carelinkStore.getFGSRecords().find((r) => r.pet_id === selectedPet.id) ||
    carelinkStore.getFGSRecords()[0];
  const latestFgsScore = latestFgsRecord?.scores.total ?? 0;
  const path = location.pathname;
  const isAdminRoute = path.startsWith('/admin');
  const isLoginRoute = path.startsWith('/login');
  const isOnboardingRoute = path.startsWith('/app/onboarding-passport');
  const isFgsRoute = path.startsWith('/app/fgs-scan');
  const needsPassportOnboarding = Boolean(
    isAuthenticated &&
      user?.role === 'owner' &&
      !user?.is_demo &&
      pets.length > 0 &&
      !pets.some((p) => p.passport_completed)
  );
  const currentTabIndex = getTabIndex(path);

  const prevTabRef = useRef<number>(currentTabIndex);
  const [transitionDir, setTransitionDir] = useState<'none' | 'forward' | 'backward'>('none');

  useEffect(() => {
    const prev = prevTabRef.current;
    if (currentTabIndex >= 0 && prev >= 0 && currentTabIndex !== prev) {
      setTransitionDir(currentTabIndex > prev ? 'forward' : 'backward');
    } else {
      setTransitionDir('none');
    }
    prevTabRef.current = currentTabIndex;
    if (typeof window !== 'undefined') {
      window.scrollTo({ top: 0, behavior: 'auto' });
    }
  }, [path, currentTabIndex]);

  const handleSwipeNavigate = useCallback(
    (nextRoute: string) => {
      triggerWaterDropTap();
      navigate(nextRoute);
    },
    [navigate, triggerWaterDropTap]
  );

  const { dragOffsetX, isSwiping } = useSwipeTabs(viewportRef, {
    routes: CORE_TAB_ROUTES,
    currentIndex: currentTabIndex,
    enabled:
      isAuthenticated &&
      !isAdminRoute &&
      !isLoginRoute &&
      !isOnboardingRoute &&
      !path.startsWith('/packet/') &&
      !path.startsWith('/sitter/') &&
      currentTabIndex >= 0,
    onNavigate: handleSwipeNavigate,
  });

  // Record authenticated page views for 20-30 user beta telemetry
  useEffect(() => {
    if (!isAuthenticated || isLoginRoute) return;
    void apiClient.trackEvent('page_view', path, selectedPet?.id || '');
  }, [isAuthenticated, isLoginRoute, path, selectedPet?.id]);

  // Sync OS / Windows PWA Adaptive Card Widgets whenever pet care or FGS state updates
  useEffect(() => {
    if (!isAuthenticated || !selectedPet) return;
    syncDesktopWidgetState(selectedPet, currentCareLog, latestFgsScore);
  }, [isAuthenticated, selectedPet, currentCareLog.water_ml, currentCareLog.water_target_ml, latestFgsScore, careLogVersion]);

  // Listen for background clicks originating inside Windows 11 / Edge Adaptive Card widgets
  useEffect(() => {
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
    const onSwMsg = (event: MessageEvent): void => {
      const data = event.data as { type?: string; amount?: number } | null;
      if (data?.type === 'WIDGET_ADD_WATER' && selectedPet) {
        const latest = carelinkStore.getDailyCareLog(selectedPet.id);
        const nextWater = Math.min(400, latest.water_ml + Number(data.amount || 50));
        carelinkStore.saveDailyCareLog({ ...latest, water_ml: nextWater });
        setCareLogVersion((v) => v + 1);
      }
    };
    navigator.serviceWorker.addEventListener('message', onSwMsg);
    return () => {
      navigator.serviceWorker.removeEventListener('message', onSwMsg);
    };
  }, [selectedPet]);

  const refreshPets = (): void => {
    setPets(carelinkStore.getPets());
    setCareLogVersion((v) => v + 1);
  };

  const handleNotify = useCallback((message: string, detail?: string): void => {
    setSnackbar({ message, detail });
  }, []);

  const handleQuickAddWaterFromWidget = useCallback(
    (amountMl: number): void => {
      triggerWaterDropTap();
      const latest = carelinkStore.getDailyCareLog(selectedPet.id);
      const nextWater = Math.min(400, latest.water_ml + amountMl);
      carelinkStore.saveDailyCareLog({ ...latest, water_ml: nextWater });
      setCareLogVersion((v) => v + 1);
      if (nextWater >= latest.water_target_ml) {
        triggerConfirmChord();
        handleNotify(
          `今日飲水目標達成 (${nextWater} / ${latest.water_target_ml} ml)`,
          '已由桌面小組件同步更新至雲端健康紀錄'
        );
      } else {
        handleNotify(`已透過桌面小工具 +${amountMl}ml`, `累計 ${nextWater} / ${latest.water_target_ml} ml`);
      }
    },
    [selectedPet.id, triggerWaterDropTap, triggerConfirmChord, handleNotify]
  );

  const handleSelectPet = (petId: string): void => {
    triggerWaterDropTap();
    setSelectedPetId(petId);
  };

  const renderAdminWorkspace = (child: React.ReactNode): React.ReactNode => (
    <ProtectedRoute>
      <div className="admin-layout-grid">
        <aside className="surface-panel admin-nav-rail" aria-label="獸醫、標註與實測分析後台側欄">
          <h3>PetPulse AI 管理工作台</h3>
          <p className="brand-subtitle">20–30 位用戶實測與臨床後台</p>
          <div className="ledger-list">
            <div className="ledger-row">
              <Link
                to="/admin/beta-analytics"
                className={
                  path.startsWith('/admin/beta-analytics')
                    ? 'btn btn--primary'
                    : 'btn'
                }
              >
                實測用戶數據與匯出中心
              </Link>
            </div>
            <div className="ledger-row">
              <Link
                to="/admin/fgs-dataset"
                className={
                  path.startsWith('/admin/fgs-dataset')
                    ? 'btn btn--primary'
                    : 'btn'
                }
              >
                48 點訓練集標註工作台
              </Link>
            </div>
            <div className="ledger-row">
              <Link
                to="/admin/clinic-crm"
                className={
                  path.startsWith('/admin/clinic-crm')
                    ? 'btn btn--primary'
                    : 'btn'
                }
              >
                合作醫院預審 CRM 看板
              </Link>
            </div>
            <div className="ledger-row">
              <Link to="/app/home" className="btn">
                返回飼主端日常照護
              </Link>
            </div>
          </div>
        </aside>
        <div>{child}</div>
      </div>
    </ProtectedRoute>
  );

  const stageAnimClass =
    transitionDir === 'forward'
      ? 'route-stage route-stage--from-right'
      : transitionDir === 'backward'
      ? 'route-stage route-stage--from-left'
      : 'route-stage route-stage--fade';

  const swipeStyle =
    isSwiping || dragOffsetX !== 0
      ? {
          transform: `translate3d(${dragOffsetX}px, 0, 0)`,
          transition: isSwiping ? 'none' : 'transform 0.24s cubic-bezier(0.22, 1, 0.36, 1)',
        }
      : undefined;

  return (
    <div className={isAdminRoute ? 'app-shell app-shell--wide' : 'app-shell app-shell--consumer'}>
      <TopPetHeader
        pets={pets}
        selectedPet={selectedPet}
        onSelectPet={handleSelectPet}
        hapticEnabled={hapticEnabled}
        onToggleHaptic={toggleHapticAudio}
        redAlertCount={redAlertCount}
        onNotify={handleNotify}
        onOpenWidgets={() => {
          triggerWaterDropTap();
          setWidgetsOpen(true);
        }}
      />

      <SystemSnackbar
        message={snackbar?.message || null}
        detail={snackbar?.detail}
        onDismiss={() => setSnackbar(null)}
      />

      <main
        ref={viewportRef}
        className={
          isAdminRoute
            ? 'stitch-viewport stitch-viewport--wide'
            : 'stitch-viewport'
        }
      >
        <div
          className={
            isFgsRoute
              ? 'stitch-main-body stitch-main-body--flush'
              : 'stitch-main-body'
          }
          style={swipeStyle}
        >
          <ErrorBoundary>
            <div key={path} className={isFgsRoute ? `${stageAnimClass} route-stage--flush` : stageAnimClass}>
              <Suspense fallback={<RouteSkeleton />}>
                <Routes location={location}>
                  <Route path="/" element={<Navigate to={isAuthenticated ? '/app/home' : '/login'} replace />} />
                  <Route
                    path="/login"
                    element={
                      <LoginPage
                        onTriggerTap={triggerWaterDropTap}
                        onTriggerConfirm={triggerConfirmChord}
                        onNotify={handleNotify}
                      />
                    }
                  />
                  <Route
                    path="/packet/:shareToken"
                    element={<ShareablePacketPage />}
                  />
                  <Route
                    path="/app/onboarding-passport"
                    element={
                      <ProtectedRoute needsPassportOnboarding={false}>
                        {!needsPassportOnboarding ? (
                          <Navigate to="/app/home" replace />
                        ) : (
                          <PetPassportOnboardingPage
                            selectedPet={selectedPet}
                            onPetUpdated={refreshPets}
                            onTriggerTap={triggerWaterDropTap}
                            onTriggerConfirm={triggerConfirmChord}
                            onNotify={handleNotify}
                          />
                        )}
                      </ProtectedRoute>
                    }
                  />
                  <Route
                    path="/app/home"
                    element={
                      <ProtectedRoute needsPassportOnboarding={needsPassportOnboarding}>
                        <HomeDailyPage
                          selectedPet={selectedPet}
                          hapticEnabled={hapticEnabled}
                          onToggleHaptic={toggleHapticAudio}
                          onTriggerTap={triggerWaterDropTap}
                          onTriggerConfirm={triggerConfirmChord}
                          onNotify={handleNotify}
                          careLogVersion={careLogVersion}
                          onCareLogUpdated={() => setCareLogVersion((v) => v + 1)}
                          onOpenWidgets={() => setWidgetsOpen(true)}
                        />
                      </ProtectedRoute>
                    }
                  />
                  <Route
                    path="/app/daily"
                    element={
                      <ProtectedRoute needsPassportOnboarding={needsPassportOnboarding}>
                        <HomeDailyPage
                          selectedPet={selectedPet}
                          hapticEnabled={hapticEnabled}
                          onToggleHaptic={toggleHapticAudio}
                          onTriggerTap={triggerWaterDropTap}
                          onTriggerConfirm={triggerConfirmChord}
                          onNotify={handleNotify}
                          careLogVersion={careLogVersion}
                          onCareLogUpdated={() => setCareLogVersion((v) => v + 1)}
                          onOpenWidgets={() => setWidgetsOpen(true)}
                        />
                      </ProtectedRoute>
                    }
                  />
                  <Route
                    path="/app/fgs-scan"
                    element={
                      <ProtectedRoute needsPassportOnboarding={needsPassportOnboarding}>
                        <FGSScannerPage
                          selectedPet={selectedPet}
                          onPetUpdated={refreshPets}
                          onTriggerTap={triggerWaterDropTap}
                          onTriggerConfirm={triggerConfirmChord}
                          onNotify={handleNotify}
                        />
                      </ProtectedRoute>
                    }
                  />
                  <Route
                    path="/app/fgs-scanner"
                    element={
                      <ProtectedRoute needsPassportOnboarding={needsPassportOnboarding}>
                        <FGSScannerPage
                          selectedPet={selectedPet}
                          onPetUpdated={refreshPets}
                          onTriggerTap={triggerWaterDropTap}
                          onTriggerConfirm={triggerConfirmChord}
                          onNotify={handleNotify}
                        />
                      </ProtectedRoute>
                    }
                  />
                  <Route
                    path="/app/chat"
                    element={
                      <ProtectedRoute needsPassportOnboarding={needsPassportOnboarding}>
                        <AIChatTriagePage
                          selectedPet={selectedPet}
                          onTriggerTap={triggerWaterDropTap}
                          onTriggerConfirm={triggerConfirmChord}
                          onNotify={handleNotify}
                        />
                      </ProtectedRoute>
                    }
                  />
                  <Route
                    path="/app/trends"
                    element={
                      <ProtectedRoute needsPassportOnboarding={needsPassportOnboarding}>
                        <TrendsBloodPage
                          selectedPet={selectedPet}
                          onTriggerTap={triggerWaterDropTap}
                          onTriggerConfirm={triggerConfirmChord}
                          onNotify={handleNotify}
                        />
                      </ProtectedRoute>
                    }
                  />
                  <Route
                    path="/app/blood-test"
                    element={
                      <ProtectedRoute needsPassportOnboarding={needsPassportOnboarding}>
                        <TrendsBloodPage
                          selectedPet={selectedPet}
                          onTriggerTap={triggerWaterDropTap}
                          onTriggerConfirm={triggerConfirmChord}
                          onNotify={handleNotify}
                        />
                      </ProtectedRoute>
                    }
                  />
                  <Route
                    path="/app/sitters"
                    element={
                      <ProtectedRoute needsPassportOnboarding={needsPassportOnboarding}>
                        <SitterHandoverPage
                          selectedPet={selectedPet}
                          onTriggerTap={triggerWaterDropTap}
                          onTriggerConfirm={triggerConfirmChord}
                          onNotify={handleNotify}
                        />
                      </ProtectedRoute>
                    }
                  />
                  <Route
                    path="/app/sitter"
                    element={
                      <ProtectedRoute needsPassportOnboarding={needsPassportOnboarding}>
                        <SitterHandoverPage
                          selectedPet={selectedPet}
                          onTriggerTap={triggerWaterDropTap}
                          onTriggerConfirm={triggerConfirmChord}
                          onNotify={handleNotify}
                        />
                      </ProtectedRoute>
                    }
                  />
                  <Route
                    path="/app/clinics"
                    element={
                      <ProtectedRoute needsPassportOnboarding={needsPassportOnboarding}>
                        <SitterHandoverPage
                          selectedPet={selectedPet}
                          onTriggerTap={triggerWaterDropTap}
                          onTriggerConfirm={triggerConfirmChord}
                          onNotify={handleNotify}
                        />
                      </ProtectedRoute>
                    }
                  />
                  <Route
                    path="/app/profile"
                    element={
                      <ProtectedRoute needsPassportOnboarding={needsPassportOnboarding}>
                        <PetProfilePage
                          pets={pets}
                          selectedPet={selectedPet}
                          onSelectPet={handleSelectPet}
                          onPetUpdated={refreshPets}
                          onTriggerTap={triggerWaterDropTap}
                          onTriggerConfirm={triggerConfirmChord}
                          onNotify={handleNotify}
                        />
                      </ProtectedRoute>
                    }
                  />
                  <Route
                    path="/app/feedback"
                    element={
                      <ProtectedRoute needsPassportOnboarding={needsPassportOnboarding}>
                        <BetaFeedbackPage
                          onTriggerTap={triggerWaterDropTap}
                          onTriggerConfirm={triggerConfirmChord}
                          onNotify={handleNotify}
                        />
                      </ProtectedRoute>
                    }
                  />
                  <Route
                    path="/sitter/portal"
                    element={
                      <ProtectedRoute>
                        <SitterPortalPage
                          selectedPet={selectedPet}
                          onTriggerTap={triggerWaterDropTap}
                          onTriggerConfirm={triggerConfirmChord}
                          onNotify={handleNotify}
                        />
                      </ProtectedRoute>
                    }
                  />
                  <Route
                    path="/admin/beta-analytics"
                    element={renderAdminWorkspace(<AdminBetaAnalyticsPage />)}
                  />
                  <Route
                    path="/admin/fgs-dataset"
                    element={renderAdminWorkspace(<AdminFGSDatasetPage />)}
                  />
                  <Route
                    path="/admin/clinic-crm"
                    element={renderAdminWorkspace(<AdminClinicCRMPage />)}
                  />
                  <Route path="*" element={<Navigate to={isAuthenticated ? '/app/home' : '/login'} replace />} />
                </Routes>
              </Suspense>
            </div>
          </ErrorBoundary>
        </div>
      </main>

      {pinnedMiniWidget && isAuthenticated && !isAdminRoute && !isLoginRoute && !isOnboardingRoute && (
        <aside className="floating-mini-widget" aria-label="懸浮桌面迷你健康小工具">
          <div className="floating-mini-widget__head">
            <span className="floating-mini-widget__title">
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" style={{ marginRight: '5px', verticalAlign: '-2px' }} aria-hidden="true">
                <rect x="3" y="3" width="7" height="7" rx="1.5" />
                <rect x="14" y="3" width="7" height="7" rx="1.5" />
                <rect x="3" y="14" width="7" height="7" rx="1.5" />
                <rect x="14" y="14" width="7" height="7" rx="1.5" />
              </svg>
              {selectedPet.short_name || selectedPet.name} ‧ FGS {latestFgsScore}/10
            </span>
            <button
              type="button"
              className="floating-mini-widget__close"
              aria-label="收合迷你桌面小工具"
              onClick={() => setPinnedMiniWidget(false)}
            >
              ✕
            </button>
          </div>
          <div className="floating-mini-widget__meta mono-val">
            飲水 {animatedMiniWaterMl} / {currentCareLog.water_target_ml} ml
          </div>
          <HydrationMeterBar
            waterMl={currentCareLog.water_ml}
            targetMl={currentCareLog.water_target_ml}
            resetKey={selectedPet.id}
            variant="dark"
            compact
            showScale={false}
          />
          <div className="floating-mini-widget__actions">
            <button
              type="button"
              className="floating-mini-widget__btn"
              onClick={() => handleQuickAddWaterFromWidget(50)}
            >
              +50ml
            </button>
            <button
              type="button"
              className="floating-mini-widget__btn floating-mini-widget__btn--primary"
              onClick={() => {
                triggerWaterDropTap();
                navigate('/app/fgs-scan?camera=1', { state: { openCameraTs: Date.now() } });
              }}
            >
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" style={{ marginRight: '4px', verticalAlign: '-2px' }} aria-hidden="true">
                <path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z" />
                <circle cx="12" cy="13" r="4" />
              </svg>
              開相機
            </button>
          </div>
        </aside>
      )}

      {isAuthenticated && (
        <DesktopWidgetsDrawer
          open={widgetsOpen}
          onClose={() => setWidgetsOpen(false)}
          selectedPet={selectedPet}
          careLog={currentCareLog}
          latestFgsScore={latestFgsScore}
          pinnedInAppWidget={pinnedMiniWidget}
          onToggleInAppWidget={setPinnedMiniWidget}
          onQuickAddWater={handleQuickAddWaterFromWidget}
          onOpenCameraFgs={() => {
            triggerWaterDropTap();
            navigate('/app/fgs-scan?camera=1', { state: { openCameraTs: Date.now() } });
          }}
          canInstallPwa={!isStandalone && (canInstall || isIosSafari)}
          onInstallApp={() => {
            void promptInstall().then((outcome) => {
              if (outcome === 'ios-guide') {
                handleNotify(
                  '加入主畫面安裝 PetPulse AI',
                  '請點擊瀏覽器下方「分享 ⎋」→「加入主畫面」解鎖長按相機捷徑'
                );
              }
            });
          }}
          onNotify={handleNotify}
        />
      )}

      {isAuthenticated && !isAdminRoute && !isLoginRoute && !isOnboardingRoute && (
        <BottomTabBar onTriggerTap={triggerWaterDropTap} />
      )}
    </div>
  );
};

export const App: React.FC = () => {
  return (
    <AuthProvider>
      <BrowserRouter>
        <AppLayout />
      </BrowserRouter>
    </AuthProvider>
  );
};

export default App;
