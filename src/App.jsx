import { lazy, Suspense } from 'react';
import { BrowserRouter, Routes, Route } from 'react-router-dom';
import Navbar from './components/Navbar';
import OfflineManager from './components/OfflineManager';
import BottomNav from './components/BottomNav';
import HowItWorks from './pages/HowItWorks';
import PrivacyPolicy from './pages/PrivacyPolicy';
import History from './pages/History';
import NotFound from './pages/NotFound';
import { useMobile } from './hooks/useMobile';
import { useTheme } from './hooks/useTheme';

const Converter = lazy(() => import('./components/Converter'));

function App() {
  const isMobile = useMobile();
  const { theme, toggleTheme } = useTheme();

  return (
    <div className={`App ${isMobile ? 'is-mobile' : ''}`}>
      <BrowserRouter basename={import.meta.env.BASE_URL}>
        <div className="app-container">
          <Navbar theme={theme} onToggleTheme={toggleTheme} />
          <OfflineManager />
          <main className="main-content">
            <Suspense
              fallback={
                <div className="route-fallback">
                  Sistem Yükleniyor, Lütfen Bekleyin... ⚡
                </div>
              }
            >
              <Routes>
                <Route path="/" element={<Converter />} />
                <Route path="/gecmis" element={<History />} />
                <Route path="/nasil-calisir" element={<HowItWorks />} />
                <Route path="/gizlilik" element={<PrivacyPolicy />} />
                <Route path="*" element={<NotFound />} />
              </Routes>
            </Suspense>
          </main>
          {isMobile && <BottomNav />}
        </div>
      </BrowserRouter>
    </div>
  );
}

export default App;
