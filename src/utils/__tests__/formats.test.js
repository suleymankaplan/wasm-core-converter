import { describe, expect, it } from 'vitest';
import {
  buildOutputFileName,
  extractExtension,
  formatBytes,
  getOutputMimeType,
  isHeicFile,
  isImageFile,
  isPdfFile,
  normalizeExtension,
  resolveFileConfig,
} from '../formats';

describe('formats utilities', () => {
  it('extracts and normalizes file extensions correctly', () => {
    expect(extractExtension('video.MP4')).toBe('mp4');
    expect(extractExtension('archive.tar.gz')).toBe('gz');
    expect(extractExtension('noextension')).toBe('');
    expect(normalizeExtension('jpeg')).toBe('jpg');
    expect(normalizeExtension('HEIF')).toBe('heic');
  });

  it('maps audio, video, image, document, and archive output MIME types accurately', () => {
    expect(getOutputMimeType('mp3')).toBe('audio/mpeg');
    expect(getOutputMimeType('wav')).toBe('audio/wav');
    expect(getOutputMimeType('flac')).toBe('audio/flac');
    expect(getOutputMimeType('ogg')).toBe('audio/ogg');
    expect(getOutputMimeType('m4a')).toBe('audio/mp4');
    expect(getOutputMimeType('mkv')).toBe('video/x-matroska');
    expect(getOutputMimeType('mov')).toBe('video/quicktime');
    expect(getOutputMimeType('jpg')).toBe('image/jpeg');
    expect(getOutputMimeType('pdf')).toBe('application/pdf');
    expect(getOutputMimeType('zip')).toBe('application/zip');
    expect(getOutputMimeType('unknown')).toBe('application/octet-stream');
  });

  it('resolves HEIC and MKV files even when MIME type is empty or octet-stream', () => {
    const heic = resolveFileConfig({ name: 'IMG_1024.HEIC', type: '' });
    expect(heic?.engine).toBe('heic2any');
    expect(heic?.normalizedSourceFormat).toBe('heic');
    expect(heic?.allowedFormats).toEqual(['jpg', 'png', 'webp', 'pdf']);

    const mkv = resolveFileConfig({ name: 'movie.mkv', type: 'application/octet-stream' });
    expect(mkv?.engine).toBe('ffmpeg');
    expect(mkv?.normalizedSourceFormat).toBe('mkv');
    expect(mkv?.allowedFormats[0]).toBe('mp4');
    expect(mkv?.allowedFormats[mkv.allowedFormats.length - 1]).toBe('mkv');
    expect(mkv?.allowedFormats).toContain('mkv');
  });

  it('includes pdf target for all supported image formats and detects image/HEIC files', () => {
    const samples = [
      { name: 'scan.png', type: 'image/png' },
      { name: 'photo.jpg', type: 'image/jpeg' },
      { name: 'pic.webp', type: 'image/webp' },
      { name: 'bitmap.bmp', type: 'image/bmp' },
      { name: 'modern.avif', type: 'image/avif' },
      { name: 'anim.gif', type: 'image/gif' },
      { name: 'iphone.heic', type: '' },
      { name: 'custom.tiff', type: 'image/tiff' },
    ];

    for (const sample of samples) {
      expect(isImageFile(sample)).toBe(true);
      expect(resolveFileConfig(sample)?.allowedFormats).toContain('pdf');
    }

    expect(isImageFile({ name: 'doc.pdf', type: 'application/pdf' })).toBe(false);
    expect(isImageFile({ name: 'clip.mp4', type: 'video/mp4' })).toBe(false);
    expect(isHeicFile({ name: 'IMG_001.HEIC', type: '' })).toBe(true);
    expect(isHeicFile({ name: 'IMG_002.heif', type: 'image/heif' })).toBe(true);
    expect(isHeicFile({ name: 'photo.jpg', type: 'image/jpeg' })).toBe(false);
  });

  it('keeps same-format targets at the end for metadata cleaning (JPG, PNG, MP4)', () => {
    const jpeg = resolveFileConfig({ name: 'photo.jpeg', type: 'image/jpeg' });
    expect(jpeg?.engine).toBe('canvas');
    expect(jpeg?.sourceFormat).toBe('jpeg');
    expect(jpeg?.normalizedSourceFormat).toBe('jpg');
    expect(jpeg?.allowedFormats).toEqual(['webp', 'png', 'pdf', 'jpg']);

    const png = resolveFileConfig({ name: 'scan.PNG', type: 'image/png' });
    expect(png?.engine).toBe('canvas');
    expect(png?.normalizedSourceFormat).toBe('png');
    expect(png?.allowedFormats).toEqual(['webp', 'jpg', 'pdf', 'png']);

    const mp4 = resolveFileConfig({ name: 'clip.mp4', type: 'video/mp4' });
    expect(mp4?.engine).toBe('ffmpeg');
    expect(mp4?.normalizedSourceFormat).toBe('mp4');
    expect(mp4?.allowedFormats[0]).not.toBe('mp4');
    expect(mp4?.allowedFormats[mp4.allowedFormats.length - 1]).toBe('mp4');
    expect(mp4?.allowedFormats).toHaveLength(9);

    const pdf = resolveFileConfig({ name: 'sozlesme.pdf', type: 'application/pdf' });
    expect(pdf?.engine).toBe('pdfjs');
    expect(pdf?.normalizedSourceFormat).toBe('pdf');
    expect(pdf?.allowedFormats).toEqual(['jpg', 'png', 'pdf']);
    expect(isPdfFile({ name: 'sozlesme.pdf', type: 'application/pdf' })).toBe(true);
    expect(isPdfFile({ name: 'belge.PDF', type: '' })).toBe(true);
    expect(isPdfFile({ name: 'photo.jpg', type: 'image/jpeg' })).toBe(false);
  });

  it('returns null for unsupported file types', () => {
    expect(resolveFileConfig({ name: 'notes.txt', type: 'text/plain' })).toBeNull();
    expect(resolveFileConfig(null)).toBeNull();
  });

  it('sanitizes output filenames, supports cleaned_ prefix for same-format, and formats bytes safely', () => {
    expect(buildOutputFileName('tatil videosu (1).mov', 'mp4')).toBe(
      'converted_tatil_videosu__1_.mp4'
    );
    expect(buildOutputFileName('kimlik_foto.jpg', 'jpg', { sameFormat: true })).toBe(
      'cleaned_kimlik_foto.jpg'
    );
    expect(buildOutputFileName('video.mp4', 'mp4', { sameFormat: false })).toBe(
      'converted_video.mp4'
    );
    expect(formatBytes(0)).toBe('0 Bayt');
    expect(formatBytes(-50)).toBe('0 Bayt');
    expect(formatBytes(NaN)).toBe('0 Bayt');
    expect(formatBytes(1024)).toBe('1 KB');
    expect(formatBytes(1024 * 1024 * 2.5)).toBe('2.5 MB');
  });
});
