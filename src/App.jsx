import { lazy, Suspense, useCallback, useState } from 'react';
import { BrowserRouter, Routes, Route, useLocation, useNavigate } from 'react-router-dom';
import { ScanLine, Zap } from 'lucide-react';
import Navbar from './components/Navbar';
import OfflineManager from './components/OfflineManager';
import BottomNav from './components/BottomNav';
import ConversionFloatingPopup from './components/ConversionFloatingPopup';
import HowItWorks from './pages/HowItWorks';
import PrivacyPolicy from './pages/PrivacyPolicy';
import History from './pages/History';
import NotFound from './pages/NotFound';
import { buildPopupPhaseKey } from './utils/conversionPopup';
import { useMobile } from './hooks/useMobile';
import { useTheme } from './hooks/useTheme';

const Converter = lazy(() => import('./components/Converter'));
const DocumentStudio = lazy(() => import('./pages/DocumentStudio'));

function AppContent({ isMobile, theme, toggleTheme }) {
  const location = useLocation();
  const navigate = useNavigate();
  const isConverterRoute = location.pathname === '/' || location.pathname === '';
  const isStudioRoute =
    location.pathname === '/belge-isleme' || location.pathname === '/belge-isleme/';

  const [hasVisitedConverter, setHasVisitedConverter] = useState(isConverterRoute);
  const [hasVisitedStudio, setHasVisitedStudio] = useState(isStudioRoute);
  const [conversionSnapshot, setConversionSnapshot] = useState(null);
  const [dismissedPhaseKey, setDismissedPhaseKey] = useState('');
  const [offlineStatus, setOfflineStatus] = useState(null);
  const [offlinePanelOpen, setOfflinePanelOpen] = useState(false);

  if (isConverterRoute && !hasVisitedConverter) {
    setHasVisitedConverter(true);
  }
  if (isStudioRoute && !hasVisitedStudio) {
    setHasVisitedStudio(true);
  }
  if (isConverterRoute && dismissedPhaseKey) {
    setDismissedPhaseKey('');
  }

  const popupPhaseKey = buildPopupPhaseKey(conversionSnapshot);
  const showFloatingPopup = Boolean(
    !isConverterRoute &&
      conversionSnapshot?.hasFile &&
      popupPhaseKey &&
      dismissedPhaseKey !== popupPhaseKey
  );

  const handleReturnToConverter = useCallback(() => {
    setDismissedPhaseKey('');
    navigate('/');
  }, [navigate]);

  const handleDismissPopup = useCallback(() => {
    setDismissedPhaseKey(popupPhaseKey);
  }, [popupPhaseKey]);

  return (
    <div className="app-container">
      <Navbar
        theme={theme}
        onToggleTheme={toggleTheme}
        offlineStatus={offlineStatus}
        offlinePanelOpen={offlinePanelOpen}
        onToggleOfflinePanel={setOfflinePanelOpen}
      />
      <OfflineManager
        onStatusChange={setOfflineStatus}
        panelOpen={offlinePanelOpen}
        onTogglePanel={setOfflinePanelOpen}
      />

      <main className="main-content">
        {hasVisitedConverter && (
          <div
            className={`converter-route-pane${isConverterRoute ? '' : ' is-hidden'}`}
            hidden={!isConverterRoute}
          >
            <Suspense
              fallback={
                <div className="route-fallback">
                  <Zap size={18} strokeWidth={2} className="ui-icon" aria-hidden="true" />
                  <span>Sistem Yükleniyor, Lütfen Bekleyin...</span>
                </div>
              }
            >
              <Converter onStateChange={setConversionSnapshot} />
            </Suspense>
          </div>
        )}

        {hasVisitedStudio && (
          <div
            className={`studio-route-pane${isStudioRoute ? '' : ' is-hidden'}`}
            hidden={!isStudioRoute}
          >
            <Suspense
              fallback={
                <div className="route-fallback">
                  <ScanLine size={18} strokeWidth={2} className="ui-icon" aria-hidden="true" />
                  <span>Belge Stüdyosu Yükleniyor...</span>
                </div>
              }
            >
              <DocumentStudio />
            </Suspense>
          </div>
        )}

        {showFloatingPopup && (
          <ConversionFloatingPopup
            snapshot={conversionSnapshot}
            onReturn={handleReturnToConverter}
            onDismiss={handleDismissPopup}
          />
        )}

        <Routes>
          <Route path="/" element={null} />
          <Route path="/belge-isleme" element={null} />
          <Route path="/gecmis" element={<History />} />
          <Route path="/nasil-calisir" element={<HowItWorks />} />
          <Route path="/gizlilik" element={<PrivacyPolicy />} />
          <Route path="*" element={<NotFound />} />
        </Routes>
      </main>
      {isMobile && <BottomNav />}
    </div>
  );
}

function App() {
  const isMobile = useMobile();
  const { theme, toggleTheme } = useTheme();

  return (
    <div className={`App ${isMobile ? 'is-mobile' : ''}`}>
      <BrowserRouter basename={import.meta.env.BASE_URL}>
        <AppContent isMobile={isMobile} theme={theme} toggleTheme={toggleTheme} />
      </BrowserRouter>
    </div>
  );
}

export default App;
