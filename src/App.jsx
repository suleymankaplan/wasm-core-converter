import { lazy, Suspense, useCallback, useState } from 'react';
import { BrowserRouter, Routes, Route, useLocation, useNavigate } from 'react-router-dom';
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

  const [hasVisitedConverter, setHasVisitedConverter] = useState(isConverterRoute);
  const [conversionSnapshot, setConversionSnapshot] = useState(null);
  const [dismissedPhaseKey, setDismissedPhaseKey] = useState('');
  const [offlineStatus, setOfflineStatus] = useState(null);

  if (isConverterRoute && !hasVisitedConverter) {
    setHasVisitedConverter(true);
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
      <Navbar theme={theme} onToggleTheme={toggleTheme} offlineStatus={offlineStatus} />
      <OfflineManager onStatusChange={setOfflineStatus} />

      <main className="main-content">
        {hasVisitedConverter && (
          <div
            className={`converter-route-pane${isConverterRoute ? '' : ' is-hidden'}`}
            hidden={!isConverterRoute}
          >
            <Suspense
              fallback={
                <div className="route-fallback">
                  Sistem Yükleniyor, Lütfen Bekleyin... ⚡
                </div>
              }
            >
              <Converter onStateChange={setConversionSnapshot} />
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
          <Route
            path="/belge-isleme"
            element={
              <Suspense
                fallback={
                  <div className="route-fallback">
                    Belge Stüdyosu Yükleniyor... 📐
                  </div>
                }
              >
                <DocumentStudio />
              </Suspense>
            }
          />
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
