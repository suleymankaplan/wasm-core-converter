import { Link, NavLink } from 'react-router-dom';
import { Moon, ShieldCheck, Sun } from 'lucide-react';
import './Navbar.css';
import { useMobile } from '../hooks/useMobile';

const Navbar = ({
  theme,
  onToggleTheme,
  offlineStatus,
  offlinePanelOpen = false,
  onToggleOfflinePanel,
}) => {
  const isMobile = useMobile();

  const isOfflineMode = offlineStatus && offlineStatus.isOnline === false;
  const cachedCount = offlineStatus?.engineCachedCount ?? 0;
  const totalCount = offlineStatus?.engineTotalCount ?? 0;
  const badgeToneClass = isOfflineMode
    ? 'is-airplane'
    : offlineStatus?.ready
      ? 'is-ready'
      : offlineStatus?.documentSuiteReady
        ? 'is-partial'
        : 'is-default';

  const fullBadgeLabel = isOfflineMode
    ? `Uçak Modu (${cachedCount}/${totalCount})`
    : offlineStatus?.ready
      ? `Çevrimdışı Hazır (${cachedCount}/${totalCount})`
      : offlineStatus?.documentSuiteReady
        ? `Belge Çevrimdışı (${cachedCount}/${totalCount})`
        : `Çevrimdışı (${cachedCount}/${totalCount})`;

  const compactBadgeLabel = isOfflineMode
    ? `Uçak ${cachedCount}/${totalCount}`
    : `Çevrimdışı ${cachedCount}/${totalCount}`;

  return (
    <nav className="navbar" aria-label="Ana gezinme">
      <Link to="/" className="navbar-brand" aria-label="WasmDoc ana sayfa">
        <ShieldCheck size={22} strokeWidth={2.1} className="logo-icon" aria-hidden="true" />
        <span className="logo-text">WasmDoc</span>
      </Link>

      {!isMobile && (
        <ul className="navbar-menu">
          <li className="nav-item">
            <NavLink to="/" end className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`}>
              Dönüştürücü
            </NavLink>
          </li>
          <li className="nav-item">
            <NavLink
              to="/belge-isleme"
              className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`}
            >
              Belge Stüdyosu
            </NavLink>
          </li>
          <li className="nav-item">
            <NavLink to="/gecmis" className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`}>
              Geçmiş
            </NavLink>
          </li>
          <li className="nav-item">
            <NavLink to="/nasil-calisir" className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`}>
              Nasıl Çalışır?
            </NavLink>
          </li>
          <li className="nav-item">
            <NavLink to="/gizlilik" className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`}>
              Gizlilik
            </NavLink>
          </li>
        </ul>
      )}

      <div className="navbar-actions">
        {offlineStatus && (
          <button
            type="button"
            className={`offline-ready-badge ${badgeToneClass} ${offlinePanelOpen ? 'is-open' : ''}`}
            onClick={() => onToggleOfflinePanel?.((prev) => !prev)}
            aria-expanded={offlinePanelOpen}
            title={
              isOfflineMode
                ? `Cihaz çevrimdışı (Uçak Modu). Önbellekteki ${cachedCount}/${totalCount} motor dosyasını yönetmek için tıklayın.`
                : offlineStatus.ready
                  ? `Tam Çevrimdışı Mod Hazır (${cachedCount}/${totalCount} motor önbellekte). Paket yöneticisini açmak için tıklayın.`
                  : `Çevrimdışı motor paketlerini ve depolama kotasını yönetmek için tıklayın (${cachedCount}/${totalCount}).`
            }
          >
            <span className="offline-ready-dot" aria-hidden="true" />
            <span className="offline-ready-label-full">{fullBadgeLabel}</span>
            <span className="offline-ready-label-compact" aria-hidden="true">
              {compactBadgeLabel}
            </span>
          </button>
        )}

        <button
          type="button"
          className="theme-toggle-btn"
          onClick={onToggleTheme}
          aria-label={theme === 'dark' ? 'Açık temaya geç' : 'Koyu temaya geç'}
          title={theme === 'dark' ? 'Açık tema' : 'Koyu tema'}
        >
          {theme === 'dark' ? (
            <Sun size={18} strokeWidth={2} aria-hidden="true" />
          ) : (
            <Moon size={18} strokeWidth={2} aria-hidden="true" />
          )}
        </button>

        {!isMobile && (
          <a
            className="github-btn"
            href="https://github.com/suleymankaplan/wasm-core-converter"
            target="_blank"
            rel="noopener noreferrer"
          >
            GitHub
          </a>
        )}
      </div>
    </nav>
  );
};

export default Navbar;
