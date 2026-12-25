import { describe, expect, it, vi } from 'vitest';
import {
  buildPageTokenIndex,
  detectPiiInOcrResult,
  detectPiiInOcrResultWithNer,
  mergeRuleAndNerPageFindings,
} from '../piiDetector';

function mkWord(text, x0, y0, x1, y1, confidence = 96) {
  return { text, confidence, bbox: { x0, y0, x1, y1 } };
}

function makeSampleOcr() {
  return {
    pages: [
      {
        pageNumber: 1,
        width: 1200,
        height: 800,
        lines: [
          {
            words: [
              mkWord('Adı', 40, 40, 80, 62),
              mkWord('Soyadı:', 86, 40, 155, 62),
              mkWord('Ahmet', 165, 40, 230, 62),
              mkWord('Yılmaz', 238, 40, 305, 62),
            ],
          },
          {
            words: [
              mkWord('Toplantıda', 40, 100, 150, 122),
              mkWord('Zeynep', 158, 100, 230, 122),
              mkWord('Kaya', 238, 100, 290, 122),
              mkWord('onay', 298, 100, 348, 122),
              mkWord('verdi.', 356, 100, 412, 122),
            ],
          },
          {
            words: [
              mkWord('Düşük', 40, 150, 105, 172),
              mkWord('skor:', 112, 150, 165, 172),
              mkWord('Kerem', 174, 150, 240, 172),
              mkWord('Aydın', 248, 150, 310, 172),
            ],
          },
          {
            words: [
              mkWord('Adres:', 40, 210, 105, 232),
              mkWord('Atatürk', 115, 210, 195, 232),
              mkWord('Mahallesi', 202, 210, 300, 232),
              mkWord('No:', 308, 210, 345, 232),
              mkWord('12', 352, 210, 380, 232),
              mkWord('Ankara', 388, 210, 460, 232),
            ],
          },
        ],
      },
      {
        pageNumber: 2,
        width: 1200,
        height: 800,
        lines: [
          {
            words: [
              mkWord('İkinci', 40, 60, 105, 82),
              mkWord('sayfada', 112, 60, 195, 82),
              mkWord('Zeynep', 202, 60, 274, 82),
              mkWord('Kaya', 282, 60, 334, 82),
              mkWord('yoktur.', 342, 60, 410, 82),
            ],
          },
        ],
      },
    ],
  };
}

describe('detectPiiInOcrResultWithNer (hybrid rule + Turkish NER)', () => {
  it('guarantees exact finding and box parity with sync detectPiiInOcrResult when NER is disabled', async () => {
    const ocr = makeSampleOcr();
    const syncRes = detectPiiInOcrResult(ocr, { includeContextual: true });
    const asyncRes = await detectPiiInOcrResultWithNer(ocr, {
      includeContextual: true,
      enableTurkishNer: false,
    });

    expect(asyncRes.totalFindings).toBe(syncRes.totalFindings);
    expect(asyncRes.findings).toEqual(syncRes.findings);
    expect(asyncRes.categoryCounts).toEqual(syncRes.categoryCounts);
    expect(asyncRes.unmappedFindings).toEqual([]);
    expect(asyncRes.nerMeta.status).toBe('disabled');
  });

  it('merges rule and NER findings cleanly (rule, ner, both), guards ADDRESS overlap, separates low-score review items, and does not propagate NER names', async () => {
    const ocr = makeSampleOcr();
    const p1Text = buildPageTokenIndex(ocr.pages[0]).joinedText;

    const nerRunner = vi.fn(async (text) => {
      if (text.includes('Adı Soyadı')) {
        const idxAhmet = text.indexOf('Ahmet Yılmaz');
        const idxZeynep = text.indexOf('Zeynep Kaya');
        const idxKerem = text.indexOf('Kerem Aydın');
        const idxAtaturk = text.indexOf('Atatürk');
        return {
          spans: [
            { start: idxAhmet, end: idxAhmet + 12, text: 'Ahmet Yılmaz', label: 'PERSON', score: 0.99 },
            { start: idxZeynep, end: idxZeynep + 11, text: 'Zeynep Kaya', label: 'PERSON', score: 0.96 },
            { start: idxKerem, end: idxKerem + 11, text: 'Kerem Aydın', label: 'PERSON', score: 0.62 },
            // Adres içindeki "Atatürk" PERSON adayı -> ADDRESS çakışma korumasıyla reddedilmeli
            { start: idxAtaturk, end: idxAtaturk + 7, text: 'Atatürk', label: 'PERSON', score: 0.91 },
          ],
          windowCount: 1,
          inferenceCalls: 1,
          elapsedMs: 42,
          modelMeta: { modelId: 'bert-tr-cased-ner-int8-v1', modelSha256: 'abc', executionProvider: 'wasm', loadMs: 100 },
        };
      }
      // Sayfa 2'de NER hiçbir şey döndürmesin -> sayfa 1 NER adı ("Zeynep Kaya") kontrolsüz yayılmamalı!
      return {
        spans: [],
        windowCount: 1,
        inferenceCalls: 1,
        elapsedMs: 20,
        modelMeta: { modelId: 'bert-tr-cased-ner-int8-v1', modelSha256: 'abc', executionProvider: 'wasm', loadMs: 100 },
      };
    });

    const res = await detectPiiInOcrResultWithNer(ocr, {
      includeContextual: true,
      enableTurkishNer: true,
      autoSelectThreshold: 0.75,
      reviewThreshold: 0.5,
      nerRunner,
    });

    expect(nerRunner).toHaveBeenCalledTimes(2);
    expect(nerRunner.mock.calls[0][0]).toBe(p1Text);
    expect(res.nerMeta.status).toBe('active');
    expect(res.nerMeta.inferenceCalls).toBe(2);

    const ahmet = res.findings.find((f) => f.value === 'Ahmet Yılmaz');
    expect(ahmet?.source).toBe('both');
    expect(ahmet?.sources).toEqual(['rule', 'ner']);
    expect(ahmet?.enabled).toBe(true);

    const zeynepAll = res.findings.filter((f) => f.value === 'Zeynep Kaya');
    expect(zeynepAll).toHaveLength(1); // Sayfa 2'ye kontrolsüz yayılmadı!
    expect(zeynepAll[0].source).toBe('ner');
    expect(zeynepAll[0].enabled).toBe(true);
    expect(zeynepAll[0].needsReview).toBe(false);

    const kerem = res.findings.find((f) => f.value === 'Kerem Aydın');
    expect(kerem?.source).toBe('ner');
    expect(kerem?.needsReview).toBe(true);
    expect(kerem?.enabled).toBe(false);
    expect(kerem?.scoreKind).toBe('raw_model_score');

    expect(res.findings.some((f) => f.category === 'PERSON' && f.value === 'Atatürk')).toBe(false);
  });

  it('supports Experiment C (includeRules: false) returning ONLY model PERSON findings', async () => {
    const ocr = makeSampleOcr();
    const res = await detectPiiInOcrResultWithNer(ocr, {
      includeRules: false,
      enableTurkishNer: true,
      nerRunner: async (text) => {
        const idx = text.indexOf('Zeynep Kaya');
        return {
          spans: idx >= 0 ? [{ start: idx, end: idx + 11, text: 'Zeynep Kaya', label: 'PERSON', score: 0.95 }] : [],
          windowCount: 1,
          inferenceCalls: 1,
          elapsedMs: 10,
          modelMeta: { modelId: 'bert-tr-cased-ner-int8-v1', modelSha256: 'abc', executionProvider: 'wasm', loadMs: 50 },
        };
      },
    });

    expect(res.findings.every((f) => f.category === 'PERSON' && f.source === 'ner')).toBe(true);
    expect(res.findings).toHaveLength(2);
  });

  it('does not fabricate boxes for unmapped NER spans and records them in unmappedFindings', () => {
    const { joinedText, tokenIndex } = buildPageTokenIndex({
      lines: [{ words: [mkWord('Merhaba', 10, 10, 80, 30)] }],
    });
    const merged = mergeRuleAndNerPageFindings({
      pageNumber: 1,
      joinedText: `${joinedText} Hayali İsim`,
      tokenIndex,
      ruleFindings: [],
      nerSpans: [{ start: joinedText.length + 1, end: joinedText.length + 12, text: 'Hayali İsim', label: 'PERSON', score: 0.95 }],
    });

    expect(merged.findings).toHaveLength(0);
    expect(merged.unmappedFindings).toHaveLength(1);
    expect(merged.unmappedFindings[0].unmapped).toBe(true);
    expect(merged.unmappedFindings[0].boxes).toEqual([]);
    expect(merged.unmappedFindings[0].enabled).toBe(false);
  });

  it('splits NER spans across wide table column cell boundaries instead of merging unrelated columns', () => {
    const page = {
      lines: [
        {
          words: [
            mkWord('Ahmet', 40, 100, 110, 122),
            mkWord('Yılmaz', 118, 100, 185, 122),
            // Wide horizontal gap -> separate table cell
            mkWord('Mehmet', 500, 100, 580, 122),
            mkWord('Demir', 588, 100, 650, 122),
          ],
        },
      ],
    };
    const { joinedText, tokenIndex } = buildPageTokenIndex(page);
    const merged = mergeRuleAndNerPageFindings({
      pageNumber: 1,
      joinedText,
      tokenIndex,
      ruleFindings: [],
      nerSpans: [{ start: 0, end: joinedText.length, text: joinedText, label: 'PERSON', score: 0.95 }],
    });

    expect(merged.findings.map((f) => f.value)).toEqual(['Ahmet Yılmaz', 'Mehmet Demir']);
    expect(merged.findings[0].boxes[0].x1).toBeLessThan(200);
    expect(merged.findings[1].boxes[0].x0).toBeGreaterThan(490);
  });

  it('falls back cleanly to rule-only findings with Turkish status message when model is missing or corrupted', async () => {
    const ocr = makeSampleOcr();
    const syncRes = detectPiiInOcrResult(ocr, { includeContextual: true });

    for (const code of ['MODEL_MISSING', 'MODEL_CORRUPTED', 'VERSION_MISMATCH', 'TIMEOUT', 'OUT_OF_MEMORY']) {
      const res = await detectPiiInOcrResultWithNer(ocr, {
        includeContextual: true,
        enableTurkishNer: true,
        nerRunner: async () => {
          const err = new Error('internal detail');
          err.code = code;
          throw err;
        },
      });

      expect(res.nerMeta.status).toBe('fallback_rule_only');
      expect(res.nerMeta.fallbackOccurred).toBe(true);
      expect(res.nerMeta.errorCode).toBe(code);
      expect(res.nerMeta.message).toMatch(/Yalnız kural tabanlı motor kullanıldı/i);
      expect(res.totalFindings).toBe(syncRes.totalFindings);
    }
  });
});
