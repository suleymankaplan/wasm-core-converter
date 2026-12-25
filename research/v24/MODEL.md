# WasmDoc v2.4 · Türkçe NER Model Kartı (`MODEL.md`)

## 1. Kaynak ve Lisans

| Alan | Değer |
|---|---|
| **Model Kimliği (WasmDoc)** | `bert-tr-cased-ner-int8-v1` |
| **Kaynak Depo** | `akdeniz27/bert-base-turkish-cased-ner` (Hugging Face) |
| **Temel Model** | `dbmdz/bert-base-turkish-cased` |
| **Sabit Revizyon (SHA)** | `99995f7d2be4b3a28c74f0d36ee97f8c04ee0571` |
| **Lisans** | MIT |
| **Mimari** | `BertForTokenClassification` (12 katman, 768 gizli boyut, 12 başlık, 32.000 sözlük) |
| **Etiket Şeması (`id2label`)** | `0: O`, `1: B-PER`, `2: I-PER`, `3: B-ORG`, `4: I-ORG`, `5: B-LOC`, `6: I-LOC` |
| **WasmDoc Kapsamı** | Yalnızca `B-PER` / `I-PER` → `PERSON` (`ORG` ve `LOC` otomatik kişi veya adres sayılmaz) |
| **Maksimum Konum Uzunluğu** | `512` (çalışma zamanı penceresi: `maxContentTokens=384`, `overlapTokens=64`) |
| **Çalışma Zamanı** | `onnxruntime-web` (`1.31.1`), `ort.wasm.bundle.min.mjs`, WASM CPU SIMD (`numThreads=1`, `proxy=false`) |

## 2. ONNX Girdi / Çıktı Şeması

Doğrudan `model.onnx` dosyasından (`onnx 1.24.0`) doğrulanmıştır:

- **Opset:** `ai.onnx` sürüm `11`
- **Girdiler:**
  - `input_ids`: `INT64 [batch_size, sequence_length]`
  - `attention_mask`: `INT64 [batch_size, sequence_length]`
  - `token_type_ids`: `INT64 [batch_size, sequence_length]`
- **Çıktı:**
  - `logits`: `FLOAT32 [batch_size, sequence_length, 7]`

## 3. Tokenizer Doğrulaması

- **Kaynak:** `BertNormalizer(clean_text=true, handle_chinese_chars=true, strip_accents=null, lowercase=false)` + `BertPreTokenizer` + `WordPiece(##, max_input_chars_per_word=100)`.
- **Özel Belirteçler:** `[PAD]=0`, `[UNK]=1`, `[CLS]=2`, `[SEP]=3`, `[MASK]=4`.
- **Tarayıcı Uygulaması:** `src/engines/bertWordPieceTokenizer.js` (sıfır ağ bağımlılığı, saf JS).
- **Aralık Sözleşmesi:** JavaScript UTF-16 kod birimi yarım açık `[start, end)` (başlangıç dahil, bitiş hariç).
- **Python `AutoTokenizer` Çapraz Doğrulaması (`research/v24/verify_tokenizer_parity.py`):**
  - 30 zorlu Türkçe test örneğinde (`İ`/`ı`/`I`/`i`, NFD birleşik işaretler, apostrof ekleri, tireli adlar, emoji/surrogate çiftleri, satır sonu kırılmaları, uzun kelime, kontrol karakterleri):
    - **Token ID eşleşmesi:** `30 / 30 (%100)`
    - **UTF-16 ofset eşleşmesi:** `29 / 30` (tek fark: kontrol karakterleri `\x00`, `\x07`, `\x0b` silinerek birleşen `idx=14` yapay dizesi).

## 4. Nicemleme (FP32 → INT8) ve Kıyaslama

`scripts/quantize_ner_model.py` ile deterministik dinamik nicemleme (`PYTHONHASHSEED=0`, `onnxruntime.quantization.quantize_dynamic`, `QuantType.QUInt8`) uygulanmıştır. 24 çeşitli Türkçe test cümlesi üzerinde CPU ölçümü:

| Varyant | Nicemlenen Operatörler | Boyut (Bayt) | FP32'ye Oran | Yükleme (ms) | Ortanca (ms) | p95 (ms) | Token Uyumu | PER Span F1 |
|---|---|---:|---:|---:|---:|---:|---:|---:|
| **FP32** | — | `440.394.743` (~420 MiB) | `1.000` | `386,64` | `20,90` | `30,69` | ref | ref (`30` span) |
| **`Q_full` (Seçilen)** | `MatMul`, `Gemm`, `Gather` | **`110.843.381`** (~105,7 MiB) | **`0.2517`** | `210,26` | `7,36` | `16,30` | **`%99,78`** | **`%98,31`** (TP=29, FP=0, FN=1) |
| `Q_matmul` | `MatMul`, `Gemm` | `185.754.254` (~177,2 MiB) | `0.4218` | `105,92` | `7,19` | `9,95` | `%99,78` | `%98,31` (TP=29, FP=0, FN=1) |

- **Seçim gerekçesi:** `Q_full` ile `Q_matmul` birebir aynı token uyumu (`%99,78`) ve aynı PER span F1 (`%98,31`) verdi; `Q_full` **74,9 MB daha küçük** olduğu ve `onnxruntime-web` WASM backend'inde sorunsuz çalıştığı için seçildi.
- **Determinizm doğrulaması:** İkinci bağımsız nicemleme koşusu birebir aynı SHA-256 özetini üretti: `aec84ec5d4c5ab17da1ace91523309d8c13e9fdf10cd2a00035c661a22a7bd81`.
- **Tarayıcı doğrulaması (`research/v24/browser_ner_smoke.mjs`):** Headless Chrome, `crossOriginIsolated=true`, `fetchMs=258 ms`, `createMs=305 ms`, `infMs=74–96 ms/cümle`, SHA-256 doğrulandı, dış ağ isteği `0`.

## 5. Sabit Dosya Özetleri (SHA-256)

### Kaynak Dosyalar (`akdeniz27/bert-base-turkish-cased-ner@99995f7d2be4b3a28c74f0d36ee97f8c04ee0571`)

| Dosya | Boyut (Bayt) | SHA-256 |
|---|---:|---|
| `model.onnx` (FP32 kaynak) | `440394743` | `a8f8a685d1a3dbf4a22a0c3ec9810f12a7035062fd61d79cadb759c24ace4482` |
| `config.json` | `956` | `3fbee7f6d361174e29cf8a5987bc324b9fc2572beba54704ebe3a26bfdb4e59e` |
| `vocab.txt` | `251003` | `ca72d2012b1e46ed42f5df2dc9675f9da0b37a481601785cb4dff91f67fcca65` |
| `tokenizer.json` | `497438` | `9fe651b08086b38c51e2dece708586ecaadc8b7ad876eba6a6cccbcb24a9f95a` |
| `tokenizer_config.json` | `373` | `8be0ecb9d1145d71dcd7e339441ab3611cc3ee5c54d5efbfbb3544f8bb51f21c` |
| `special_tokens_map.json` | `112` | `303df45a03609e4ead04bc3dc1536d0ab19b5358db685b6f3da123d05ec200e3` |
| `README.md` | `2063` | `2640822f315acbb150da304d477007faba0b482a4c34f41123d8430dfed81d9c` |

### Üretilen Tarayıcı Paketi (`public/ner/bert-tr-cased-ner-int8-v1/` ve `public/ort/`)

| Dosya | Boyut (Bayt) | SHA-256 |
|---|---:|---|
| `model.onnx` (INT8 `Q_full`) | `110843381` | `aec84ec5d4c5ab17da1ace91523309d8c13e9fdf10cd2a00035c661a22a7bd81` |
| `ort-wasm-simd-threaded.wasm` | `14848852` | (`node_modules/onnxruntime-web/dist/` üzerinden doğrulanır) |
| `ort-wasm-simd-threaded.mjs` | `24738` | (`node_modules/onnxruntime-web/dist/` üzerinden doğrulanır) |

## 6. Tek Komutla Kurulum

```bash
npm run prepare:ner-model
```

Betik tüm kaynak dosyaları sabit revizyondan indirir, SHA-256 özetlerini doğrular, `Q_full` INT8 nicemlemesini deterministik biçimde uygular, geçici dosyadan atomik olarak `public/ner/bert-tr-cased-ner-int8-v1/` konumuna taşır ve `public/ort/` çalışma zamanı dosyalarını kopyalar. İkinci çalıştırmada doğrulanmış dosyaları **tekrar indirmez**.
