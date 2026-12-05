import { Link, NavLink } from 'react-router-dom';
import './Navbar.css';
import { useMobile } from '../hooks/useMobile';

const Navbar = ({ theme, onToggleTheme, offlineStatus }) => {
  const isMobile = useMobile();

  return (
    <nav className="navbar" aria-label="Ana gezinme">
      <Link to="/" className="navbar-brand" aria-label="WasmDoc ana sayfa">
        <span className="logo-icon" aria-hidden="true">🛡️</span>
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
              Akıllı Tarama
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
        {offlineStatus?.ready && (
          <div
            className="offline-ready-badge"
            role="status"
            title={
              offlineStatus.isIsolated
                ? `Tam Çevrimdışı & Çoklu Çekirdek Modu Hazır (${offlineStatus.engineCachedCount}/${offlineStatus.engineTotalCount} motor dosyası önbellekte)`
                : `Çevrimdışı Mod Hazır (${offlineStatus.engineCachedCount}/${offlineStatus.engineTotalCount} motor dosyası önbellekte)`
            }
          >
            <span className="offline-ready-dot" aria-hidden="true" />
            <span className="offline-ready-label-full">
              Çevrimdışı Hazır ({offlineStatus.engineCachedCount}/{offlineStatus.engineTotalCount})
            </span>
            <span className="offline-ready-label-compact" aria-hidden="true">
              Çevrimdışı {offlineStatus.engineCachedCount}/{offlineStatus.engineTotalCount}
            </span>
          </div>
        )}

        <button
          type="button"
          className="theme-toggle-btn"
          onClick={onToggleTheme}
          aria-label={theme === 'dark' ? 'Açık temaya geç' : 'Koyu temaya geç'}
          title={theme === 'dark' ? 'Açık tema' : 'Koyu tema'}
        >
          {theme === 'dark' ? '☀️' : '🌙'}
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
