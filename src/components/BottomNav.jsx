import { NavLink } from 'react-router-dom';
import { Clock, Info, RefreshCw, ScanLine, ShieldCheck } from 'lucide-react';
import './BottomNav.css';

const BottomNav = () => {
  return (
    <nav className="bottom-nav" aria-label="Alt gezinme menüsü">
      <NavLink to="/" end className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}>
        <span className="nav-icon" aria-hidden="true">
          <RefreshCw size={20} strokeWidth={1.9} />
        </span>
        <span className="nav-label">Dönüştür</span>
      </NavLink>

      <NavLink to="/belge-isleme" className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}>
        <span className="nav-icon" aria-hidden="true">
          <ScanLine size={20} strokeWidth={1.9} />
        </span>
        <span className="nav-label">Stüdyo</span>
      </NavLink>

      <NavLink to="/gecmis" className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}>
        <span className="nav-icon" aria-hidden="true">
          <Clock size={20} strokeWidth={1.9} />
        </span>
        <span className="nav-label">Geçmiş</span>
      </NavLink>

      <NavLink to="/nasil-calisir" className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}>
        <span className="nav-icon" aria-hidden="true">
          <Info size={20} strokeWidth={1.9} />
        </span>
        <span className="nav-label">Nasıl Çalışır?</span>
      </NavLink>

      <NavLink to="/gizlilik" className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}>
        <span className="nav-icon" aria-hidden="true">
          <ShieldCheck size={20} strokeWidth={1.9} />
        </span>
        <span className="nav-label">Gizlilik</span>
      </NavLink>
    </nav>
  );
};

export default BottomNav;
