import { describe, expect, it } from 'vitest';
import {
  buildDownscaleFilterExpr,
  buildVideoOptionSets,
  parseAviHeader,
  parseMp4MovHeader,
} from '../videoProbe';

function u32be(val) {
  return new Uint8Array([(val >>> 24) & 0xff, (val >>> 16) & 0xff, (val >>> 8) & 0xff, val & 0xff]);
}

function u32le(val) {
  return new Uint8Array([val & 0xff, (val >>> 8) & 0xff, (val >>> 16) & 0xff, (val >>> 24) & 0xff]);
}

function ascii(str) {
  return new TextEncoder().encode(str);
}

function concat(...parts) {
  const len = parts.reduce((sum, p) => sum + p.length, 0);
  const out = new Uint8Array(len);
  let off = 0;
  for (const p of parts) {
    out.set(p, off);
    off += p.length;
  }
  return out;
}

function makeBox(type, payload) {
  return concat(u32be(8 + payload.length), ascii(type), payload);
}

function buildSyntheticMp4({ width = 1280, height = 720, timescale = 30000, delta = 1001, samples = 300, withAudio = true } = {}) {
  const tkhdPayload = new Uint8Array(84);
  // width & height fixed-point 16.16 at offset 76 and 80
  tkhdPayload.set(u32be(width << 16), 76);
  tkhdPayload.set(u32be(height << 16), 80);

  const mdhdPayload = new Uint8Array(24);
  mdhdPayload.set(u32be(timescale), 12);
  mdhdPayload.set(u32be(samples * delta), 16);

  const hdlrVide = new Uint8Array(24);
  hdlrVide.set(ascii('vide'), 8);

  const sttsPayload = concat(new Uint8Array(4), u32be(1), u32be(samples), u32be(delta));
  const stbl = makeBox('stbl', makeBox('stts', sttsPayload));
  const minf = makeBox('minf', stbl);
  const mdia = makeBox('mdia', concat(makeBox('mdhd', mdhdPayload), makeBox('hdlr', hdlrVide), minf));
  const videTrak = makeBox('trak', concat(makeBox('tkhd', tkhdPayload), mdia));

  let audioTrak = new Uint8Array(0);
  if (withAudio) {
    const hdlrSoun = new Uint8Array(24);
    hdlrSoun.set(ascii('soun'), 8);
    audioTrak = makeBox('trak', makeBox('mdia', makeBox('hdlr', hdlrSoun)));
  }

  const ftyp = makeBox('ftyp', ascii('isom\0\0\x02\0isom'));
  const moov = makeBox('moov', concat(videTrak, audioTrak));
  return concat(ftyp, moov);
}

describe('videoProbe and downward-only option filtering', () => {
  it('filters resolution, FPS, and compression strictly downward from a 720p 30fps video', () => {
    const sets = buildVideoOptionSets({
      width: 1280,
      height: 720,
      fps: 29.97,
      bitrateKbps: 3200,
      hasAudio: true,
    });

    // 720p video must NEVER show 1080p, 1440p, 2160p, or duplicate 720p
    expect(sets.resolutionOptions.map((o) => o.value)).toEqual(['original', '480', '360']);
    expect(sets.resolutionOptions[0].label).toContain('1280×720');

    // 29.97fps video must NEVER show 30, 50, or 60 FPS
    expect(sets.fpsOptions.map((o) => o.value)).toEqual(['original', '25', '24', '15']);

    // All compression options must have maxrateKbps strictly below source 3200 kbps
    expect(sets.compressionOptions[0].value).toBe('original');
    for (const opt of sets.compressionOptions.slice(1)) {
      expect(opt.maxrateKbps).toBeLessThan(3200);
    }
    expect(sets.hasAudio).toBe(true);
  });

  it('uses short edge for portrait 1080x1920 videos so 1080p is not offered as an upscale', () => {
    const sets = buildVideoOptionSets({
      width: 1080,
      height: 1920,
      fps: 25,
      bitrateKbps: 8500,
      hasAudio: false,
    });

    expect(sets.resolutionOptions.map((o) => o.value)).toEqual(['original', '720', '480', '360']);
    expect(sets.fpsOptions.map((o) => o.value)).toEqual(['original', '24', '15']);
    expect(sets.compressionOptions.map((o) => o.value)).toEqual([
      'original',
      'high',
      'balanced',
      'compact',
      'tiny',
    ]);
    expect(sets.hasAudio).toBe(false);
  });

  it('hides mild compression tiers when source video is already heavily compressed', () => {
    const sets = buildVideoOptionSets({
      width: 854,
      height: 480,
      fps: 24,
      bitrateKbps: 450,
      hasAudio: true,
    });

    expect(sets.resolutionOptions.map((o) => o.value)).toEqual(['original', '360']);
    expect(sets.fpsOptions.map((o) => o.value)).toEqual(['original', '15']);
    expect(sets.compressionOptions.map((o) => o.value)).toEqual(['original', 'compact', 'tiny']);
  });

  it('offers only original when video is already at minimum resolution, FPS, and bitrate', () => {
    const sets = buildVideoOptionSets({
      width: 640,
      height: 360,
      fps: 15,
      bitrateKbps: 180,
      hasAudio: false,
    });

    expect(sets.resolutionOptions.map((o) => o.value)).toEqual(['original']);
    expect(sets.fpsOptions.map((o) => o.value)).toEqual(['original']);
    expect(sets.compressionOptions.map((o) => o.value)).toEqual(['original']);
  });

  it('parses MP4/MOV moov headers for dimensions, exact FPS, duration, and audio presence', () => {
    const mp4 = buildSyntheticMp4({
      width: 1920,
      height: 1080,
      timescale: 12800,
      delta: 512, // 12800 / 512 = 25 fps
      samples: 485,
      withAudio: false,
    });
    const parsed = parseMp4MovHeader(mp4);
    expect(parsed).not.toBeNull();
    expect(parsed.width).toBe(1920);
    expect(parsed.height).toBe(1080);
    expect(parsed.fps).toBeCloseTo(25, 2);
    expect(parsed.duration).toBeCloseTo(19.4, 2);
    expect(parsed.hasAudio).toBe(false);
  });

  it('parses fragmented MP4 (iso5) FPS from moof/traf/tfhd when stts is empty', () => {
    const tkhdPayload = new Uint8Array(84);
    tkhdPayload.set(u32be(1), 12); // trackId = 1
    tkhdPayload.set(u32be(1920 << 16), 76);
    tkhdPayload.set(u32be(1080 << 16), 80);

    const mdhdPayload = new Uint8Array(24);
    mdhdPayload.set(u32be(12800), 12); // timescale = 12800

    const hdlrVide = new Uint8Array(24);
    hdlrVide.set(ascii('vide'), 8);
    const emptyStts = concat(new Uint8Array(4), u32be(0));
    const mdia = makeBox(
      'mdia',
      concat(
        makeBox('mdhd', mdhdPayload),
        makeBox('hdlr', hdlrVide),
        makeBox('minf', makeBox('stbl', makeBox('stts', emptyStts)))
      )
    );
    const moov = makeBox('moov', makeBox('trak', concat(makeBox('tkhd', tkhdPayload), mdia)));

    // tfhd with flags=0x000008 (default_sample_duration_present), trackId=1, duration=512 (12800/512 = 25 fps)
    const tfhd = makeBox('tfhd', concat(u32be(0x000008), u32be(1), u32be(512)));
    const moof = makeBox('moof', makeBox('traf', tfhd));
    const fmp4 = concat(makeBox('ftyp', ascii('iso5\0\0\x02\0iso5')), moov, moof);

    const parsed = parseMp4MovHeader(fmp4);
    expect(parsed).not.toBeNull();
    expect(parsed.width).toBe(1920);
    expect(parsed.height).toBe(1080);
    expect(parsed.fps).toBeCloseTo(25, 2);
  });

  it('parses AVI RIFF headers for dimensions, FPS, and audio presence', () => {
    const avihData = new Uint8Array(56);
    avihData.set(u32le(40000), 0); // 25 fps (40000 us/frame)
    avihData.set(u32le(250), 16); // 250 frames = 10s
    avihData.set(u32le(1280), 32);
    avihData.set(u32le(720), 36);

    const avi = concat(
      ascii('RIFF'),
      u32le(100),
      ascii('AVI '),
      ascii('avih'),
      u32le(56),
      avihData,
      ascii('strh'),
      u32le(4),
      ascii('auds')
    );

    const parsed = parseAviHeader(avi);
    expect(parsed).not.toBeNull();
    expect(parsed.width).toBe(1280);
    expect(parsed.height).toBe(720);
    expect(parsed.fps).toBeCloseTo(25, 2);
    expect(parsed.hasAudio).toBe(true);
  });

  it('builds orientation-safe non-upscaling scale filter expressions', () => {
    const expr = buildDownscaleFilterExpr(720);
    expect(expr).toContain('min(iw,720)');
    expect(expr).toContain('min(ih,720)');
    expect(expr).toContain('-2');
  });
});
