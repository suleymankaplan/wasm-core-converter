import { describe, expect, it } from 'vitest';
import {
  FFMPEG_DECODE_THREADS,
  FFMPEG_ENCODE_THREADS,
  FFMPEG_FILTER_THREADS,
  buildFFmpegCommands,
  buildFFmpegFailureError,
  buildWebpFallbackCommand,
  extractFFmpegErrorMessage,
  isWasmCrashError,
} from '../ffmpegEngine';

describe('ffmpegEngine command builder and error helpers', () => {
  it('uses VP8 (libvpx) + Vorbis (libvorbis, 48kHz) with single-threaded flags for WebM output', () => {
    const { primary, fallback } = buildFFmpegCommands(
      'in.mp4',
      'out.webm',
      'webm',
      { stripMetadata: true },
      false,
      'mp4'
    );

    expect(primary).toContain('-c:v');
    expect(primary).toContain('libvpx');
    expect(primary).not.toContain('libvpx-vp9');
    expect(primary).not.toContain('libopus');
    expect(primary).toContain('-threads');
    expect(primary).toContain('1');
    expect(primary).toContain('libvorbis');
    expect(primary).toContain('-ar');
    expect(primary).toContain('48000');
    expect(primary).toContain('-map_metadata');
    expect(primary[primary.length - 1]).toBe('out.webm');

    expect(fallback).not.toBeNull();
    expect(fallback).toContain('libvpx');
    expect(fallback).toContain('libvorbis');
    expect(fallback).toContain('-ac');
    expect(fallback).toContain('2');
  });

  it('uses safe VP8 + Vorbis re-encode fallback for same-format WebM metadata stripping', () => {
    const { primary, fallback } = buildFFmpegCommands(
      'in.webm',
      'out.webm',
      'webm',
      { stripMetadata: true },
      true,
      'webm'
    );

    expect(primary).toEqual([
      '-threads',
      FFMPEG_DECODE_THREADS,
      '-i',
      'in.webm',
      '-c',
      'copy',
      '-map_metadata',
      '-1',
      'out.webm',
    ]);
    expect(fallback).toContain('libvpx');
    expect(fallback).toContain('-threads');
    expect(fallback).toContain('libvorbis');
    expect(fallback).not.toContain('libopus');
  });

  it('caps encoder threads for AVI output to prevent MT pthread deadlocks', () => {
    const { primary, fallback } = buildFFmpegCommands(
      'in.mp4',
      'out.avi',
      'avi',
      { stripMetadata: true },
      false,
      'mp4'
    );

    expect(primary).toEqual([
      '-threads',
      '1',
      '-i',
      'in.mp4',
      '-threads',
      '1',
      '-map_metadata',
      '-1',
      'out.avi',
    ]);
    expect(fallback).toBeNull();
  });

  it('uses fast remux with thread-capped re-encode fallback for MP4/MKV/MOV container swaps', () => {
    const mp4ToMkv = buildFFmpegCommands('in.mp4', 'out.mkv', 'mkv', { stripMetadata: true }, false, 'mp4');
    expect(mp4ToMkv.primary).toEqual([
      '-threads',
      FFMPEG_DECODE_THREADS,
      '-i',
      'in.mp4',
      '-map',
      '0:v?',
      '-map',
      '0:a?',
      '-c',
      'copy',
      '-map_metadata',
      '-1',
      'out.mkv',
    ]);
    expect(mp4ToMkv.fallback).toEqual([
      '-threads',
      FFMPEG_DECODE_THREADS,
      '-i',
      'in.mp4',
      '-threads',
      FFMPEG_ENCODE_THREADS,
      '-map_metadata',
      '-1',
      'out.mkv',
    ]);

    const mp4ToMov = buildFFmpegCommands('in.mp4', 'out.mov', 'mov', { stripMetadata: false }, false, 'mp4');
    expect(mp4ToMov.primary).toContain('-c');
    expect(mp4ToMov.primary).toContain('copy');
    expect(mp4ToMov.fallback).toEqual([
      '-threads',
      FFMPEG_DECODE_THREADS,
      '-i',
      'in.mp4',
      '-threads',
      FFMPEG_ENCODE_THREADS,
      'out.mov',
    ]);

    // Same-format MP4 metadata strip must fall back to thread-capped re-encode, not copy again
    const mp4Same = buildFFmpegCommands('in.mp4', 'out.mp4', 'mp4', { stripMetadata: true }, true, 'mp4');
    expect(mp4Same.primary).toContain('copy');
    expect(mp4Same.fallback).not.toContain('copy');
    expect(mp4Same.fallback).toContain(FFMPEG_ENCODE_THREADS);
  });

  it('caps decoder, filtergraph, and encoder threads for re-encoded video and GIF targets', () => {
    const webmToMkv = buildFFmpegCommands('in.webm', 'out.mkv', 'mkv', { stripMetadata: true }, false, 'webm');
    expect(webmToMkv.primary).toEqual([
      '-threads',
      FFMPEG_DECODE_THREADS,
      '-i',
      'in.webm',
      '-threads',
      FFMPEG_ENCODE_THREADS,
      '-map_metadata',
      '-1',
      'out.mkv',
    ]);
    expect(webmToMkv.fallback).toBeNull();

    const gifOut = buildFFmpegCommands('in.mp4', 'out.gif', 'gif', { gifFps: 12, gifWidth: 480 }, false, 'mp4');
    expect(gifOut.primary).toContain('-filter_threads');
    expect(gifOut.primary).toContain(FFMPEG_FILTER_THREADS);
    expect(gifOut.primary.indexOf('-threads')).toBe(0);
  });

  it('ensures even dimensions and yuv420p when converting GIF to MP4 or MOV', () => {
    const mp4 = buildFFmpegCommands('in.gif', 'out.mp4', 'mp4', { stripMetadata: true }, false, 'gif');
    expect(mp4.primary).toContain('-pix_fmt');
    expect(mp4.primary).toContain('yuv420p');
    expect(mp4.primary).toContain('scale=trunc(iw/2)*2:trunc(ih/2)*2');
    expect(mp4.primary).toContain('+faststart');
    expect(mp4.primary).toContain('-filter_threads');
    expect(mp4.primary).toContain(FFMPEG_ENCODE_THREADS);

    const mov = buildFFmpegCommands('in.gif', 'out.mov', 'mov', { stripMetadata: false }, false, 'gif');
    expect(mov.primary).toContain('yuv420p');
    expect(mov.primary).not.toContain('-map_metadata');
    expect(mov.primary).toContain(FFMPEG_ENCODE_THREADS);
  });

  it('builds audio extraction commands with bitrate and video stripping for MP3 targets', () => {
    const { primary, fallback } = buildFFmpegCommands(
      'in.mkv',
      'out.mp3',
      'mp3',
      { audioBitrate: '192k', stripMetadata: true },
      false,
      'mkv'
    );

    expect(primary).toEqual([
      '-threads',
      FFMPEG_DECODE_THREADS,
      '-i',
      'in.mkv',
      '-vn',
      '-threads',
      FFMPEG_DECODE_THREADS,
      '-b:a',
      '192k',
      '-map_metadata',
      '-1',
      'out.mp3',
    ]);
    expect(fallback).toBeNull();
  });

  it('builds thread-capped libwebp fallback command for Safari Canvas WebP fallback', () => {
    const args = buildWebpFallbackCommand('in.png', 'out.webp', 0.85);
    expect(args).toEqual([
      '-threads',
      FFMPEG_DECODE_THREADS,
      '-i',
      'in.png',
      '-threads',
      FFMPEG_DECODE_THREADS,
      '-c:v',
      'libwebp',
      '-quality',
      '85',
      '-compression_level',
      '4',
      '-map_metadata',
      '-1',
      'out.webp',
    ]);
  });

  it('extracts error messages from both string worker rejections and Error instances', () => {
    expect(extractFFmpegErrorMessage('RuntimeError: memory access out of bounds')).toBe(
      'RuntimeError: memory access out of bounds'
    );
    expect(extractFFmpegErrorMessage(new Error('Özel hata'))).toBe('Özel hata');
    expect(extractFFmpegErrorMessage(null)).toBe('');

    expect(isWasmCrashError('RuntimeError: memory access out of bounds')).toBe(true);
    expect(
      isWasmCrashError(
        'RuntimeError: Out of bounds memory access (evaluating \'Module["_ffmpeg"](args.length,stringsToPtr(args))\')'
      )
    ).toBe(true);
    expect(isWasmCrashError(new Error('Aborted()'))).toBe(true);
    expect(isWasmCrashError(new Error('Dosya bulunamadı'))).toBe(false);
  });

  it('produces clear Turkish diagnostics when a silent video is converted to an audio format', () => {
    const err = buildFFmpegFailureError({
      exitCode: 1,
      targetExt: 'mp3',
      logs: ["Output #0, mp3, to 'out.mp3':", 'Output file #0 does not contain any stream'],
    });
    expect(err.message).toContain('ses kanalı bulunmadığı');

    const genericErr = buildFFmpegFailureError({
      exitCode: 1,
      targetExt: 'mp4',
      logs: ['Some generic ffmpeg error'],
    });
    expect(genericErr.message).toContain('çıkış kodu: 1');
  });
});
