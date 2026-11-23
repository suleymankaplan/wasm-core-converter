import { Capacitor } from '@capacitor/core';
import { Filesystem, Directory } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const base64 = result.includes(',') ? result.split(',')[1] : result;
      resolve(base64);
    };
    reader.onerror = () => reject(new Error('Dosya base64 formatına çevrilemedi.'));
    reader.readAsDataURL(blob);
  });
}

/**
 * Dönüştürülen Blob nesnesini platforma uygun biçimde indirir veya paylaşır.
 * Capacitor (native), Mobil Web Share API ve Masaüstü indirme akışlarını yönetir.
 */
export async function deliverConvertedBlob(blob, filename) {
  // 1. Capacitor Native (Android / iOS)
  if (Capacitor.isNativePlatform()) {
    const base64Data = await blobToBase64(blob);
    const savedFile = await Filesystem.writeFile({
      path: filename,
      data: base64Data,
      directory: Directory.Cache,
    });
    await Share.share({
      title: 'Dosyanız Hazır',
      text: `${filename} dönüştürüldü.`,
      url: savedFile.uri,
      dialogTitle: 'Dönüştürülen dosyayı paylaş veya kaydet',
    });
    return { method: 'capacitor-share' };
  }

  // 2. Mobil Tarayıcı Web Share API
  const isMobileBrowser =
    typeof window !== 'undefined' &&
    (window.innerWidth <= 768 || /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent));

  if (isMobileBrowser && typeof navigator !== 'undefined' && typeof navigator.canShare === 'function') {
    try {
      const shareFile = new File([blob], filename, { type: blob.type || 'application/octet-stream' });
      if (navigator.canShare({ files: [shareFile] })) {
        await navigator.share({
          title: 'Dosyanız Hazır!',
          text: 'Dönüştürülen dosyanız ektedir.',
          files: [shareFile],
        });
        return { method: 'web-share' };
      }
    } catch (error) {
      // Kullanıcı paylaşım penceresini kendi kapattıysa zorla indirmeye geçme
      if (error && error.name === 'AbortError') {
        return { method: 'cancelled' };
      }
      console.warn('Web Share API kullanılamadı, klasik indirmeye geçiliyor:', error);
    }
  }

  // 3. Klasik Tarayıcı İndirmesi (Blob URL her zaman temizlenir)
  const url = URL.createObjectURL(blob);
  try {
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    return { method: 'download' };
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  }
}
