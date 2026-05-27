// src/hooks/useMobile.js
import { useState, useEffect } from 'react';

export const useMobile = () => {
  // Genişlik 768px veya altındaysa mobil kabul ediyoruz
  const [isMobile, setIsMobile] = useState(window.innerWidth <= 768);

  useEffect(() => {
    const handleResize = () => {
      setIsMobile(window.innerWidth <= 768);
    };

    window.addEventListener('resize', handleResize);
    // Component unmount olduğunda listener'ı temizle
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  return isMobile;
};