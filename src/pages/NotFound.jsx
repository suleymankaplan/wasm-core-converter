import { Link } from 'react-router-dom';
import './Pages.css';

const NotFound = () => {
  return (
    <div className="page-container">
      <div className="not-found-box">
        <p className="not-found-code">404</p>
        <h1 className="page-title">Sayfa Bulunamadı</h1>
        <p className="page-subtitle">
          Aradığınız sayfa taşınmış veya mevcut olmayabilir.
        </p>
        <Link to="/" className="primary-link-btn">
          Dönüştürücüye Dön
        </Link>
      </div>
    </div>
  );
};

export default NotFound;
