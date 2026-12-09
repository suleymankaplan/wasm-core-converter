import { evaluateOcrAccuracy } from '../utils/ocrMetrics';

self.onmessage = (event) => {
  const { id, referenceText, hypothesisText, options } = event.data || {};
  try {
    const result = evaluateOcrAccuracy(referenceText, hypothesisText, options);
    self.postMessage({ id, result });
  } catch (err) {
    self.postMessage({
      id,
      error: err?.message || 'CER/WER hesaplanırken beklenmeyen bir hata oluştu.',
    });
  }
};
