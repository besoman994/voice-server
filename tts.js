// =====================================================================
//  tts.js  —  تحويل النص إلى صوت (Gemini + ElevenLabs)
//  يحتوي أيضاً على الأدوات المشتركة: الأخطاء، المهلات، تدوير المفاتيح
// =====================================================================

// ---------------------------------------------------------------------
// 1) أخطاء موحّدة تُرجَع للتطبيق بصيغة { error, code, details }
// ---------------------------------------------------------------------
export class AppError extends Error {
  constructor(message, code = "server_error", status = 500, details = "") {
    super(message);
    this.name = "AppError";
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

const FRIENDLY = {
  quota: "انتهت حصة مفاتيح الخدمة مؤقتاً. حاول بعد دقيقة، أو أضف مفتاحاً آخر.",
  bad_key: "مفاتيح الخدمة المضبوطة في السيرفر غير صالحة أو معطّلة.",
  busy: "خدمة التوليد مشغولة حالياً. حاول مرة أخرى بعد لحظات.",
  timeout: "استغرق التوليد وقتاً أطول من المسموح. جرّب نصاً أقصر.",
};
const KIND_STATUS = { quota: 429, bad_key: 502, busy: 503, timeout: 504, bad_input: 400 };

export function providerError(kind, detail, provider) {
  const status = KIND_STATUS[kind] || 500;
  const shortDetail = String(detail || "").slice(0, 300);
  const message =
    kind === "bad_input"
      ? `رفض ${provider} الطلب: ${shortDetail || "بيانات غير صالحة"}`
      : FRIENDLY[kind] || `خطأ من ${provider}`;
  return new AppError(message, kind, status, `${provider}: ${shortDetail}`);
}

// ---------------------------------------------------------------------
// 2) المهلة الزمنية + تدوير المفاتيح مع "فترة راحة" للمفتاح الفاشل
// ---------------------------------------------------------------------
export async function withTimeout(ms, fn) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  try {
    return await fn(ctrl.signal);
  } catch (e) {
    if (ctrl.signal.aborted) {
      const err = new Error("timeout");
      err.isTimeout = true;
      throw err;
    }
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

const keyCooldown = new Map(); // معرّف المفتاح -> وقت انتهاء الراحة

function keyId(provider, key) {
  return `${provider}:${key.length}:${key.slice(-8)}`;
}

export function splitKeys(value) {
  return String(value || "")
    .split(/[,\s]+/)
    .map((k) => k.trim())
    .filter(Boolean);
}

function dedupe(list) {
  return [...new Set(list.filter(Boolean))];
}

export function getGeminiKeys(env) {
  if (typeof env === "string") return [env.trim()].filter(Boolean);
  if (Array.isArray(env?.ALL_GEMINI_KEYS)) return dedupe(env.ALL_GEMINI_KEYS.map((k) => String(k).trim()));
  return dedupe([...splitKeys(env?.GEMINI_API_KEYS), ...splitKeys(env?.GEMINI_API_KEY)]);
}

export function getElevenKeys(env) {
  if (Array.isArray(env?.ALL_ELEVEN_KEYS)) return dedupe(env.ALL_ELEVEN_KEYS.map((k) => String(k).trim()));
  return dedupe([
    ...splitKeys(env?.ELEVENLABS_API_KEYS),
    ...splitKeys(env?.ELEVENLABS_API_KEY),
    ...splitKeys(env?.ELEVENLABS_API_KEY_2),
    ...splitKeys(env?.ELEVENLABS_API_KEY_3),
  ]);
}

function orderKeys(provider, keys) {
  const unique = dedupe(keys);
  const now = Date.now();
  const healthy = unique.filter((k) => (keyCooldown.get(keyId(provider, k)) || 0) <= now);
  return healthy.length > 0 ? healthy : unique;
}

function markKey(provider, key, kind) {
  let ttl = 0;
  if (kind === "quota") ttl = provider === "elevenlabs" ? 10 * 60_000 : 90_000;
  else if (kind === "bad_key") ttl = 30 * 60_000;
  else if (kind === "busy") ttl = 5_000;
  if (ttl > 0) keyCooldown.set(keyId(provider, key), Date.now() + ttl);
}

export function resetKeyCooldowns() {
  keyCooldown.clear();
}

function normalizeError(provider, e) {
  if (e instanceof AppError) return e;
  if (e?.isTimeout) return providerError("timeout", "انتهت المهلة", provider);
  return providerError("busy", e?.message || "خطأ اتصال", provider);
}

// يجرّب المفاتيح بالترتيب:
//  - خطأ في النص نفسه (bad_input) يوقف الحلقة فوراً (لا فائدة من تجربة مفتاح آخر)
//  - مفتاح منتهي الحصة أو غير صالح -> ينتقل للتالي ويضعه في "راحة"
//  - بطء أو انقطاع -> يجرّب مفتاحاً واحداً إضافياً فقط
export async function callWithKeys(provider, keys, run) {
  const ordered = orderKeys(provider, keys);
  if (ordered.length === 0) {
    throw new AppError(
      provider === "gemini"
        ? "لم يتم ضبط مفاتيح Gemini في السيرفر (GEMINI_API_KEYS)."
        : "لم يتم توفير مفتاح ElevenLabs.",
      "no_keys",
      503
    );
  }
  let lastErr = null;
  let transient = 0;
  for (const key of ordered) {
    try {
      return await run(key);
    } catch (e) {
      const err = normalizeError(provider, e);
      lastErr = err;
      console.error(`[${provider}] ${err.code}: ${err.details || err.message}`);
      if (err.code === "bad_input") throw err;
      markKey(provider, key, err.code);
      if (err.code === "busy" || err.code === "timeout") {
        transient += 1;
        if (transient >= 2) break;
      }
    }
  }
  throw lastErr;
}

// ---------------------------------------------------------------------
// 3) تصنيف أخطاء المزوّدين
// ---------------------------------------------------------------------
export async function readGeminiError(res) {
  const data = await res.json().catch(() => ({}));
  return {
    status: res.status,
    message: String(data?.error?.message || ""),
    apiStatus: String(data?.error?.status || ""),
  };
}

export function classifyGemini({ status, message, apiStatus }) {
  const m = String(message || "").toLowerCase();
  if (status === 429 || apiStatus === "RESOURCE_EXHAUSTED" || /quota|rate limit|exhausted/.test(m)) return "quota";
  if (status === 401 || status === 403 || /api key|api_key|permission denied|expired/.test(m)) return "bad_key";
  if (status === 408 || apiStatus === "DEADLINE_EXCEEDED") return "timeout";
  if (status >= 500 || apiStatus === "UNAVAILABLE") return "busy";
  return "bad_input";
}

export async function readElevenError(res) {
  const text = await res.text().catch(() => "");
  let code = "";
  let message = text;
  try {
    const parsed = JSON.parse(text);
    const d = parsed?.detail;
    if (d && typeof d === "object") {
      code = String(d.status || "");
      message = String(d.message || "");
    } else if (typeof d === "string") {
      message = d;
    } else if (parsed?.message) {
      message = String(parsed.message);
    }
  } catch (_) {}
  return { status: res.status, code, message: String(message || "").slice(0, 300) };
}

export function classifyEleven({ status, code, message }) {
  const c = String(code || "").toLowerCase();
  const m = String(message || "").toLowerCase();
  if (c === "quota_exceeded" || /quota|credits/.test(m)) return "quota";
  if (c === "too_many_concurrent_requests" || c === "system_busy") return "busy";
  if (c === "detected_unusual_activity" || c === "invalid_api_key" || status === 401 || status === 403) return "bad_key";
  if (status === 429) return "busy";
  if (status === 408) return "timeout";
  if (status >= 500) return "busy";
  return "bad_input";
}

// ---------------------------------------------------------------------
// 4) الوسوم الصوتية (التفاعلات)
// ---------------------------------------------------------------------
const TAG_RE = /\[([A-Za-z][A-Za-z-]*)\]/g;

// Gemini 3.8: وسوم أصلية بين أقواس زاوية (تُقرأ كصوت وليس ككلمات)
const GEMINI_TAG_MAP = {
  "laugh-short": "<chuckle>",
  "laugh-long": "<laugh>",
  "laugh-loud": "<laugh>",
  laugh: "<laugh>",
  giggle: "<giggle>",
  chuckle: "<chuckle>",
  "laugh-nervous": "<giggle>",
  "laugh-evil": "<cackle>",
  sigh: "<sigh>",
  "sigh-relief": "<phew>",
  "sigh-sad": "<sigh>",
  "sigh-tired": "<exhales>",
  whisper: "<whispers>",
  whispers: "<whispers>",
  gasp: "<gasp>",
  cry: "<cry>",
  cries: "<cry>",
  sob: "<sob>",
  hesitation: "<short pause>",
  hmm: " ممم.. ",
  breath: "<breath>",
  sniff: "<breath>",
  cough: "<cough>",
  "clear-throat": "<throat-clearing>",
  yawn: "<yawn>",
  hum: " ممم.. ",
  "pause-short": "<short pause>",
  "pause-long": "<long pause>",
};

// ElevenLabs + النماذج الأقدم: تحويل الوسم إلى حروف/علامات ترقيم طبيعية
const TEXT_TAG_MAP = {
  "laugh-short": " ههه، ",
  giggle: " ههه، ",
  chuckle: " ههه، ",
  "laugh-long": " ههههه! ",
  "laugh-loud": " ههههه! ",
  laugh: " ههههه! ",
  "laugh-nervous": " هه.. ",
  "laugh-evil": " هاهاها! ",
  sigh: " ... ",
  "sigh-relief": " ... ",
  "sigh-sad": " ... ",
  "sigh-tired": " ... ",
  breath: " ... ",
  sniff: " ... ",
  gasp: " ! ",
  whisper: " ",
  whispers: " ",
  cry: " ... ",
  cries: " ... ",
  sob: " ... ",
  hesitation: " ممم.. ",
  hmm: " ممم.. ",
  cough: " ... ",
  "clear-throat": " ... ",
  yawn: " ... ",
  hum: " ... ",
};

function tidySpaces(s) {
  return String(s)
    .replace(/[ \t]{2,}/g, " ")
    .replace(/[ \t]*\n[ \t]*/g, "\n")
    .trim();
}

// pauseStyle: "break" لـ ElevenLabs (SSML)، "dots" للنماذج التي لا تدعمه
export function convertTagsForSpeech(text, pauseStyle = "dots") {
  if (!text) return "";
  const pauses =
    pauseStyle === "break"
      ? { "pause-short": ' <break time="0.5s" /> ', "pause-long": ' <break time="1.2s" /> ' }
      : { "pause-short": " ... ", "pause-long": " ...... " };
  const out = String(text).replace(TAG_RE, (match, name) => {
    const key = name.toLowerCase();
    if (key in pauses) return pauses[key];
    if (key in TEXT_TAG_MAP) return TEXT_TAG_MAP[key];
    return match; // وسم غير معروف أو نص بين معقوفين: يبقى كما كتبه المستخدم
  });
  return tidySpaces(out);
}

export function convertTagsForGeminiNative(text) {
  if (!text) return "";
  const out = String(text).replace(TAG_RE, (match, name) => {
    const key = name.toLowerCase();
    return key in GEMINI_TAG_MAP ? ` ${GEMINI_TAG_MAP[key]} ` : match;
  });
  return tidySpaces(out);
}

export function adaptReactionsForElevenLabs(text) {
  return convertTagsForSpeech(text, "break");
}

// ---------------------------------------------------------------------
// 5) أسلوب الأداء + اللهجة (لـ Gemini 3.8 عبر speech_metadata.style)
// ---------------------------------------------------------------------
const DIALECTS = {
  msa: "بالعربية الفصحى الواضحة",
  levantine: "باللهجة الشامية",
  egyptian: "باللهجة المصرية",
  gulf: "باللهجة الخليجية",
  maghrebi: "باللهجة المغاربية",
};

export function buildGeminiStyle(stylePrompt, dialect) {
  const parts = [];
  const s = String(stylePrompt || "").trim().slice(0, 200);
  if (s) parts.push(s);
  const d = DIALECTS[String(dialect || "").trim()];
  if (d) parts.push(d);
  return parts.join("، ");
}

// ---------------------------------------------------------------------
// 6) ElevenLabs: إعدادات الأسلوب
// ---------------------------------------------------------------------
const NATURAL_PROFILE = {
  el: { stability: 0.65, similarity_boost: 0.85, style: 0.05, use_speaker_boost: true },
};

const STYLE_PROFILES = [
  { key: "دافئة وحنونة", el: { stability: 0.55, similarity_boost: 0.85, style: 0.25, use_speaker_boost: true } },
  { key: "حماسية", el: { stability: 0.45, similarity_boost: 0.85, style: 0.5, use_speaker_boost: true } },
  { key: "حزينة", el: { stability: 0.5, similarity_boost: 0.85, style: 0.4, use_speaker_boost: true } },
  { key: "هادئة ومسترخية", el: { stability: 0.7, similarity_boost: 0.8, style: 0.1, use_speaker_boost: false } },
  { key: "حازمة", el: { stability: 0.6, similarity_boost: 0.85, style: 0.3, use_speaker_boost: true } },
  { key: "قلقة", el: { stability: 0.45, similarity_boost: 0.8, style: 0.45, use_speaker_boost: true } },
  { key: "غاضبة", el: { stability: 0.35, similarity_boost: 0.85, style: 0.65, use_speaker_boost: true } },
  { key: "ساخرة", el: { stability: 0.5, similarity_boost: 0.85, style: 0.4, use_speaker_boost: true } },
  { key: "غامضة", el: { stability: 0.55, similarity_boost: 0.85, style: 0.4, use_speaker_boost: true } },
  { key: "همس عاطفي", el: { stability: 0.5, similarity_boost: 0.8, style: 0.5, use_speaker_boost: false } },
];

function getStyleProfile(emotion) {
  const e = String(emotion || "").trim();
  if (!e) return NATURAL_PROFILE;
  const found = STYLE_PROFILES.find((p) => e.includes(p.key));
  return found || { el: { stability: 0.5, similarity_boost: 0.85, style: 0.3, use_speaker_boost: true } };
}

export function getElevenLabsEmotionSettings(emotion, text) {
  const t = String(text || "");
  const profile = getStyleProfile(emotion);

  if (/\[whisper/i.test(t)) {
    return { stability: 0.45, similarity_boost: 0.85, style: 0.4, use_speaker_boost: false };
  }
  if (/\[(cry|sob)/i.test(t)) {
    return { stability: 0.35, similarity_boost: 0.85, style: 0.55, use_speaker_boost: true };
  }
  if (/\[(laugh|giggle|chuckle)/i.test(t)) {
    return { stability: 0.4, similarity_boost: 0.85, style: 0.55, use_speaker_boost: true };
  }
  return { ...profile.el };
}

// ---------------------------------------------------------------------
// 7) نقطة الدخول: handleTextToSpeech
// ---------------------------------------------------------------------
const GEMINI_TTS_DEFAULT_MODEL = "gemini-3.8-flash-tts";
const GEMINI_VOICE_RE = /^[A-Za-z][A-Za-z0-9_-]{1,40}$/;
const ELEVEN_VOICE_RE = /^[A-Za-z0-9]{10,40}$/;

function isLegacyGeminiModel(model) {
  // 2.x و 3.0 إلى 3.7 (مثل gemini-3.1-flash-tts-preview) تستخدم الصيغة القديمة
  return /^gemini-(2\.|3\.[0-7](\D|$))/.test(String(model || ""));
}

export function getMaxTextChars(env) {
  return Number(env?.MAX_TEXT_CHARS) || 4000;
}

export async function handleTextToSpeech(text, voiceName, stylePrompt, envOrKey, options = {}) {
  const env = typeof envOrKey === "string" ? { ALL_GEMINI_KEYS: [envOrKey] } : envOrKey || {};
  const cleanRawText = String(text ?? "").trim();

  if (!cleanRawText) {
    throw new AppError("النص المراد تحويله فارغ.", "bad_input", 400);
  }
  const maxChars = getMaxTextChars(env);
  if (cleanRawText.length > maxChars) {
    throw new AppError(
      `النص طويل جداً (${cleanRawText.length} حرفاً). الحد الأقصى للطلب الواحد ${maxChars} حرفاً.`,
      "too_large",
      413
    );
  }

  const voice = String(voiceName || "Charon").trim();
  if (/^(bark|cosy|f5|hf):/.test(voice)) {
    throw new AppError("هذا الصوت لم يعد متاحاً. اختر صوتاً من Gemini أو ElevenLabs.", "bad_input", 400);
  }

  const promptEmotion = String(stylePrompt || "").trim();

  if (voice.startsWith("el:")) {
    return elevenTextToSpeech({ text: cleanRawText, voice, promptEmotion, env });
  }
  return geminiTextToSpeech({
    text: cleanRawText,
    voice,
    promptEmotion,
    dialect: options.dialect,
    env,
  });
}

// ----- ElevenLabs -----
async function elevenTextToSpeech({ text, voice, promptEmotion, env }) {
  const voiceId = voice.slice(3).trim();
  if (!ELEVEN_VOICE_RE.test(voiceId)) {
    throw new AppError("معرّف صوت ElevenLabs غير صالح.", "bad_input", 400);
  }

  const adaptedText = convertTagsForSpeech(text, "break");
  if (!adaptedText) {
    throw new AppError("النص لا يحتوي كلاماً قابلاً للنطق.", "bad_input", 400);
  }
  const settings = getElevenLabsEmotionSettings(promptEmotion, text);

  return callWithKeys("elevenlabs", getElevenKeys(env), (apiKey) =>
    withTimeout(45_000, async (signal) => {
      const res = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voiceId)}`, {
        method: "POST",
        signal,
        headers: {
          "xi-api-key": apiKey,
          "Content-Type": "application/json",
          Accept: "audio/mpeg",
        },
        body: JSON.stringify({
          text: adaptedText,
          model_id: "eleven_multilingual_v2",
          voice_settings: settings,
        }),
      });
      if (!res.ok) {
        const info = await readElevenError(res);
        throw providerError(classifyEleven(info), info.message || info.code, "ElevenLabs");
      }
      return await res.arrayBuffer();
    })
  );
}

// ----- Gemini -----
// ذاكرة قصيرة لتجنّب إعادة تجربة صيغة رفضها الخادم سابقاً
let styleMetaRejected = false;
let simpleVoiceConfig = false;

function buildGeminiBody({ text, voiceName, style, useMeta, simpleVoice }) {
  const part = { text };
  if (useMeta && style) part.speech_metadata = { style };
  return {
    contents: [{ role: "user", parts: [part] }],
    generationConfig: {
      responseModalities: ["AUDIO"],
      speechConfig: {
        voiceConfig: simpleVoice ? { voice: voiceName } : { prebuiltVoiceConfig: { voiceName } },
      },
    },
  };
}

async function postGemini(apiKey, model, body) {
  return withTimeout(45_000, async (signal) => {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
      {
        method: "POST",
        signal,
        headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
        body: JSON.stringify(body),
      }
    );
    if (!res.ok) {
      return { ok: false, error: await readGeminiError(res) };
    }
    return { ok: true, data: await res.json() };
  });
}

function extractGeminiAudio(data) {
  const parts = data?.candidates?.[0]?.content?.parts || [];
  const audioPart = parts.find((p) => p?.inlineData?.data || p?.inline_data?.data);
  const inline = audioPart?.inlineData || audioPart?.inline_data;
  if (!inline?.data) return null;
  return { data: inline.data, mimeType: inline.mimeType || inline.mime_type || "" };
}

async function geminiTextToSpeech({ text, voice, promptEmotion, dialect, env }) {
  if (!GEMINI_VOICE_RE.test(voice)) {
    throw new AppError("اسم صوت Gemini غير صالح.", "bad_input", 400);
  }
  const model = String(env?.GEMINI_TTS_MODEL || "").trim() || GEMINI_TTS_DEFAULT_MODEL;
  const native = !isLegacyGeminiModel(model) && String(env?.TTS_NATIVE_MODE ?? "1") !== "0";

  const spokenText = native ? convertTagsForGeminiNative(text) : convertTagsForSpeech(text, "dots");
  if (!spokenText) {
    throw new AppError("النص لا يحتوي كلاماً قابلاً للنطق.", "bad_input", 400);
  }
  const style = native ? buildGeminiStyle(promptEmotion, dialect) : "";

  return callWithKeys("gemini", getGeminiKeys(env), async (apiKey) => {
    let useMeta = Boolean(style) && !styleMetaRejected;
    let simpleVoice = simpleVoiceConfig;
    let emptyRetries = 0;

    for (let round = 0; round < 5; round++) {
      const body = buildGeminiBody({ text: spokenText, voiceName: voice, style, useMeta, simpleVoice });
      const result = await postGemini(apiKey, model, body);

      if (!result.ok) {
        const err = result.error;
        const msg = err.message || "";
        if (err.status === 400 && useMeta && /speech_?metadata/i.test(msg)) {
          styleMetaRejected = true; // النموذج لا يقبل حقل الأسلوب: أعد المحاولة بدونه
          useMeta = false;
          continue;
        }
        if (err.status === 400 && !simpleVoice && /prebuilt|voice_?name|voice_?config/i.test(msg)) {
          simpleVoiceConfig = true;
          simpleVoice = true;
          continue;
        }
        throw providerError(classifyGemini(err), msg || err.apiStatus, "Gemini");
      }

      const audio = extractGeminiAudio(result.data);
      if (audio) {
        const rawBuf = base64ToArrayBuffer(audio.data);
        const header = new Uint8Array(rawBuf, 0, Math.min(4, rawBuf.byteLength));
        const isAlreadyWav =
          String(audio.mimeType).toLowerCase().includes("wav") ||
          (header.length >= 4 && header[0] === 0x52 && header[1] === 0x49 && header[2] === 0x46 && header[3] === 0x46);
        if (isAlreadyWav) return rawBuf;
        const rateMatch = String(audio.mimeType).match(/rate=(\d+)/i);
        const sampleRate = rateMatch ? Number(rateMatch[1]) : 24000;
        return pcmBufferToWavBuffer(rawBuf, sampleRate || 24000);
      }

      if (result.data?.promptFeedback?.blockReason) {
        throw providerError("bad_input", `حجب Gemini النص (${result.data.promptFeedback.blockReason}).`, "Gemini");
      }
      // أحياناً يعيد النموذج نصاً بدل الصوت: نعيد المحاولة مرة واحدة على نفس المفتاح
      emptyRetries += 1;
      if (emptyRetries > 1) {
        throw providerError("busy", "لم يُرجع Gemini بيانات صوتية.", "Gemini");
      }
    }
    throw providerError("busy", "تعذر إكمال طلب Gemini.", "Gemini");
  });
}

// ---------------------------------------------------------------------
// 8) أدوات الصوت
// ---------------------------------------------------------------------
export function base64ToArrayBuffer(base64Str) {
  const binaryStr = atob(base64Str);
  const len = binaryStr.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binaryStr.charCodeAt(i);
  }
  return bytes.buffer;
}

export function pcmBufferToWavBuffer(pcmBuffer, sampleRate = 24000) {
  const pcmLen = pcmBuffer.byteLength;
  const wavBuffer = new ArrayBuffer(44 + pcmLen);
  const view = new DataView(wavBuffer);

  const writeStr = (offset, str) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeStr(0, "RIFF");
  view.setUint32(4, 36 + pcmLen, true);
  writeStr(8, "WAVE");
  writeStr(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, "data");
  view.setUint32(40, pcmLen, true);

  new Uint8Array(wavBuffer, 44).set(new Uint8Array(pcmBuffer));
  return wavBuffer;
}
