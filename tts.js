// تحويل النص إلى صوت بتعبيرات ووقفات بشرية حقيقية - بدون نطق أي وسوم أو تعليمات نهائياً

export function splitKeys(value) {
  if (!value) return [];
  if (Array.isArray(value)) {
    return value.map((k) => String(k || "").trim()).filter(Boolean);
  }
  return String(value)
    .split(/[\s,;]+/)
    .map((k) => k.trim())
    .filter(Boolean);
}

export function getElevenKeys(env) {
  if (!env || typeof env !== "object") return [];
  if (Array.isArray(env.ALL_ELEVEN_KEYS) && env.ALL_ELEVEN_KEYS.length > 0) {
    return [...new Set(env.ALL_ELEVEN_KEYS.map((k) => String(k || "").trim()).filter(Boolean))];
  }
  return [
    ...new Set([
      ...splitKeys(env.ELEVENLABS_API_KEYS),
      ...splitKeys(env.ELEVENLABS_API_KEY),
      ...splitKeys(env.ELEVENLABS_API_KEY_2),
      ...splitKeys(env.ELEVENLABS_API_KEY_3),
    ]),
  ];
}

export function getMaxTextChars(env) {
  const n = Number(env?.MAX_TEXT_CHARS);
  return Number.isFinite(n) && n > 0 ? n : 5000;
}

export class AppError extends Error {
  constructor(message, code = "error", status = 500, details = "") {
    super(message);
    this.name = "AppError";
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

export function providerError(code, message, provider = "") {
  const statusMap = {
    bad_input: 400,
    bad_key: 401,
    quota: 402,
    too_large: 413,
    rate_limit: 429,
    busy: 503,
    timeout: 504,
  };
  const status = statusMap[code] || 502;
  const details = provider ? `Provider: ${provider}` : "";
  return new AppError(message, code, status, details);
}

export async function withTimeout(ms, fn) {
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, ms);

  try {
    return await fn(controller.signal);
  } catch (err) {
    if (timedOut || err?.name === "AbortError") {
      const timeoutErr = new Error(`انتهت المهلة بعد ${Math.round(ms / 1000)} ثانية`);
      timeoutErr.isTimeout = true;
      throw timeoutErr;
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

export async function readElevenError(res) {
  const status = res?.status || 500;
  const raw = await res.text().catch(() => "");
  let code = "";
  let message = "";
  try {
    const parsed = JSON.parse(raw);
    if (parsed?.detail && typeof parsed.detail === "object") {
      code = String(parsed.detail.status || parsed.detail.code || "");
      message = String(parsed.detail.message || "");
    } else if (typeof parsed?.detail === "string") {
      message = parsed.detail;
    } else {
      code = String(parsed?.code || parsed?.error?.code || "");
      message = String(parsed?.message || parsed?.error?.message || "");
    }
  } catch (_) {
    message = raw;
  }
  return {
    status,
    code: code.trim(),
    message: (message || raw || `HTTP ${status}`).trim().slice(0, 300),
  };
}

export function classifyEleven(info) {
  const status = Number(info?.status || 0);
  const text = `${info?.code || ""} ${info?.message || ""}`.toLowerCase();
  if (status === 401 || /invalid_api_key|unauthorized|unauthenticated/.test(text)) {
    return "bad_key";
  }
  if (
    status === 402 ||
    status === 429 ||
    /quota|credit|limit|exceeded|insufficient|payment|subscription/.test(text)
  ) {
    return "quota";
  }
  if (
    status === 400 ||
    status === 422 ||
    /invalid|corrupt|too_short|too_long|unsupported|bad_input/.test(text)
  ) {
    return "bad_input";
  }
  return "provider_error";
}

export async function handleTextToSpeech(text, voiceName, stylePrompt, envOrKey) {
  const cleanRawText = (text || "").trim();
  if (!cleanRawText) {
    throw new Error("النص المراد تحويله فارغ.");
  }

  const promptEmotion = (stylePrompt || "").trim();

  // أصوات المحركات الملغاة
  if (voiceName && /^(bark|cosy|f5|hf):/.test(voiceName)) {
    throw new Error("هذا الصوت لم يعد متاحاً. اختر صوتاً من Gemini أو ElevenLabs.");
  }

  // 1. إذا كان الصوت المختار من ElevenLabs (el:)
  if (voiceName && voiceName.startsWith("el:")) {
    const rawVoiceId = voiceName.slice(3).trim();
    const elevenKeys = getElevenKeys(envOrKey);

    if (elevenKeys.length === 0) {
      throw new Error("لم يتم توفير مفتاح ElevenLabs API.");
    }

    // تنظيف النص تماماً من أي وسوم معقوفة
    const adaptedText = convertTagsForSpeech(cleanRawText);
    const emotionSettings = getElevenLabsEmotionSettings(promptEmotion, cleanRawText);

    let lastElevenErr = "فشل التوليد عبر ElevenLabs";
    for (const apiKey of elevenKeys) {
      try {
        const res = await fetch(
          `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(rawVoiceId)}`,
          {
            method: "POST",
            headers: {
              "xi-api-key": apiKey,
              "Content-Type": "application/json",
              "Accept": "audio/mpeg",
            },
            body: JSON.stringify({
              text: adaptedText,
              model_id: "eleven_multilingual_v2",
              voice_settings: emotionSettings,
            }),
          }
        );

        if (res.ok) {
          return await res.arrayBuffer();
        }

        const info = await readElevenError(res);
        lastElevenErr = info.message
          ? `خطأ ElevenLabs (${res.status}): ${info.message}`
          : `خطأ ElevenLabs (${res.status})`;
      } catch (e) {
        lastElevenErr = e.message;
      }
    }
    throw new Error(lastElevenErr);
  }

  // 2. أصوات Gemini الرسمية
  const geminiKeys =
    typeof envOrKey === "string"
      ? [envOrKey]
      : envOrKey?.ALL_GEMINI_KEYS ||
        [...splitKeys(envOrKey?.GEMINI_API_KEYS), ...splitKeys(envOrKey?.GEMINI_API_KEY)];

  if (geminiKeys.length === 0) {
    throw new Error("لم يتم ضبط متغير GEMINI_API_KEYS في السيرفر.");
  }

  // تنظيف النص 100% مع تحويل الوقفات والتعبيرات إلى علامات ترقيم ونبرات طبيعية
  const cleanSpokenText = convertTagsForSpeech(cleanRawText);
  const ttsModel =
    (typeof envOrKey === "object" && envOrKey?.GEMINI_TTS_MODEL) ||
    "gemini-3.1-flash-tts-preview";

  let lastGeminiError = "فشل التوليد عبر Gemini";
  for (const apiKey of geminiKeys) {
    try {
      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${ttsModel}:generateContent?key=${encodeURIComponent(apiKey)}`;

      // إرسال النص الصافي فقط لتجنب أخطاء developer instruction ولضمان عدم قراءة التوجيهات
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [{ parts: [{ text: cleanSpokenText }] }],
          generationConfig: {
            responseModalities: ["AUDIO"],
            speechConfig: {
              voiceConfig: {
                prebuiltVoiceConfig: {
                  voiceName: voiceName || "Charon",
                },
              },
            },
          },
        }),
      });

      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        lastGeminiError = errData.error?.message || `خطأ Gemini (${res.status})`;
        continue;
      }

      const data = await res.json();
      const parts = data.candidates?.[0]?.content?.parts || [];
      const audioPart = parts.find((p) => p?.inlineData?.data);
      const inlineAudio = audioPart?.inlineData;

      if (inlineAudio && inlineAudio.data) {
        const rawBuf = base64ToArrayBuffer(inlineAudio.data);
        const header = new Uint8Array(rawBuf, 0, Math.min(4, rawBuf.byteLength));
        const isAlreadyWav =
          String(inlineAudio.mimeType || "").toLowerCase().includes("wav") ||
          (header.length >= 4 &&
            header[0] === 0x52 &&
            header[1] === 0x49 &&
            header[2] === 0x46 &&
            header[3] === 0x46);

        if (isAlreadyWav) {
          return rawBuf;
        }

        const rateMatch = String(inlineAudio.mimeType || "").match(/rate=(\d+)/i);
        const sampleRate = rateMatch ? Number(rateMatch[1]) : 24000;
        return pcmBufferToWavBuffer(rawBuf, sampleRate || 24000);
      }
      lastGeminiError = "لم يُرجع Gemini بيانات صوتية.";
    } catch (err) {
      lastGeminiError = err.message;
    }
  }

  throw new Error(lastGeminiError);
}

// دالة تنظيف وتكييف الوسوم والوقفات لتُؤدى صوتياً بشكل طبيعي وبدون نطق أسماء الوسوم
export function convertTagsForSpeech(text) {
  if (!text) return "";
  return String(text)
    // الوقفات البشرية
    .replace(/\[pause-short\]/gi, "، ")
    .replace(/\[pause-long\]/gi, " ... ")
    // الضحكات: ضحك طبيعي سياقي
    .replace(/\[(laugh-short|giggle|chuckle)\]/gi, " ههه، ")
    .replace(/\[(laugh-long|laugh-loud|laugh)\]/gi, " ههههه! ")
    .replace(/\[laugh-nervous\]/gi, " هه.. ")
    .replace(/\[laugh-evil\]/gi, " هاهاها! ")
    // التنهدات والأنفاس: وقفات تنفس وزفير طبيعية
    .replace(/\[(sigh|sigh-relief|sigh-sad|sigh-tired|breath|sniff)\]/gi, " ... ")
    // الشهقة
    .replace(/\[gasp\]/gi, " ! ")
    // الهمس: حذف الوسم لعدم النطق اللفظي
    .replace(/\[whispers?\]/gi, " ")
    // البكاء والنحيب: وقفات صوتية متهدجة
    .replace(/\[(cry|cries|sob)\]/gi, " ... ")
    // التفكير والتردد
    .replace(/\[(hesitation|hmm)\]/gi, " ممم.. ")
    // أي صوت آخر
    .replace(/\[(cough|clear-throat|yawn|hum)\]/gi, " ... ")
    // حذف إجباري لأي وسم معقوف متبقٍ إطلاقاً
    .replace(/\[[^\]]*\]/gi, " ")
    // حذف أي أقواس دائرية متبقية
    .replace(/\([^\)]*\)/gi, " ")
    .replace(/\s{2,}/g, " ")
    .trim();
}

// أساليب الأداء لـ ElevenLabs
const NATURAL_PROFILE = {
  el: { stability: 0.65, similarity_boost: 0.85, style: 0.05, use_speaker_boost: true },
};

const STYLE_PROFILES = [
  { key: "دافئة وحنونة",  el: { stability: 0.55, similarity_boost: 0.85, style: 0.25, use_speaker_boost: true } },
  { key: "حماسية",        el: { stability: 0.45, similarity_boost: 0.85, style: 0.50, use_speaker_boost: true } },
  { key: "حزينة",         el: { stability: 0.50, similarity_boost: 0.85, style: 0.40, use_speaker_boost: true } },
  { key: "هادئة ومسترخية", el: { stability: 0.70, similarity_boost: 0.80, style: 0.10, use_speaker_boost: false } },
  { key: "حازمة",         el: { stability: 0.60, similarity_boost: 0.85, style: 0.30, use_speaker_boost: true } },
  { key: "قلقة",          el: { stability: 0.45, similarity_boost: 0.80, style: 0.45, use_speaker_boost: true } },
  { key: "غاضبة",         el: { stability: 0.35, similarity_boost: 0.85, style: 0.65, use_speaker_boost: true } },
  { key: "ساخرة",         el: { stability: 0.50, similarity_boost: 0.85, style: 0.40, use_speaker_boost: true } },
  { key: "غامضة",         el: { stability: 0.55, similarity_boost: 0.85, style: 0.40, use_speaker_boost: true } },
  { key: "همس عاطفي",     el: { stability: 0.50, similarity_boost: 0.80, style: 0.50, use_speaker_boost: false } },
];

function getStyleProfile(emotion) {
  const e = String(emotion || "").trim();
  if (!e) return NATURAL_PROFILE;
  const found = STYLE_PROFILES.find((p) => e.includes(p.key));
  return found || { el: { stability: 0.50, similarity_boost: 0.85, style: 0.30, use_speaker_boost: true } };
}

export function adaptReactionsForElevenLabs(text) {
  return convertTagsForSpeech(text);
}

export function getElevenLabsEmotionSettings(emotion, text) {
  const t = String(text || "");
  const profile = getStyleProfile(emotion);

  if (/\[whisper/i.test(t)) {
    return { stability: 0.45, similarity_boost: 0.85, style: 0.40, use_speaker_boost: false };
  }
  if (/\[(cry|sob)/i.test(t)) {
    return { stability: 0.35, similarity_boost: 0.85, style: 0.55, use_speaker_boost: true };
  }
  if (/\[(laugh|giggle|chuckle)/i.test(t)) {
    return { stability: 0.40, similarity_boost: 0.85, style: 0.55, use_speaker_boost: true };
  }

  return { ...profile.el };
}

function base64ToArrayBuffer(base64Str) {
  const binaryStr = atob(base64Str);
  const len = binaryStr.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binaryStr.charCodeAt(i);
  }
  return bytes.buffer;
}

function pcmBufferToWavBuffer(pcmBuffer, sampleRate = 24000) {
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
