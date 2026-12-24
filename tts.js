// تحويل النص إلى صوت:
// - عند عدم اختيار لهجة: Gemini 3.1 Flash TTS (مع الوسوم الرسمية)
// - عند اختيار لهجة عربية: Gemini 2.5 Flash TTS (مع تعليمة اللكنة الحقيقية) + رجوع تلقائي إلى 3.1
// - ElevenLabs: v2 للوقفات الزمنية <break> و v3 للوسوم التعبيرية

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

// الوسوم الرسمية المدعومة في Google Gemini 3.1 Flash TTS
const GEMINI_OFFICIAL_TAGS = new Set([
  "short pause",
  "medium pause",
  "long pause",
  "sigh",
  "laughing",
  "chuckle",
  "gasp",
  "whispering",
  "shouting",
  "uhm",
  "cough",
  "throat clearing",
  "yawn",
  "sarcastic",
  "excited",
  "tired",
]);

const GEMINI_TAG_ALIASES = {
  "pause-short": "short pause",
  "pause 0.5s": "short pause",
  "pause 1s": "medium pause",
  "pause-long": "long pause",
  "pause 2s": "long pause",
  "pause": "medium pause",
  "laugh-short": "chuckle",
  "chuckles": "chuckle",
  "giggle": "chuckle",
  "giggles": "chuckle",
  "laugh": "laughing",
  "laughs": "laughing",
  "laugh-long": "laughing",
  "laugh-loud": "laughing",
  "laugh-nervous": "chuckle",
  "laugh-evil": "laughing",
  "sighs": "sigh",
  "sigh-sad": "sigh",
  "sigh-relief": "sigh",
  "sigh-tired": "sigh",
  "breath": "sigh",
  "whisper": "whispering",
  "whispers": "whispering",
  "clear-throat": "throat clearing",
  "clears throat": "throat clearing",
  "coughs": "cough",
  "hesitation": "uhm",
  "hmm": "uhm",
};

const GEMINI_25_ACCENT_PROMPTS = {
  syrian: "in a natural, authentic Syrian Damascene Arabic accent",
  lebanese: "in a natural, authentic Lebanese Beirut Arabic accent",
  iraqi: "in a natural, authentic Iraqi Baghdadi Arabic accent",
  egyptian: "in a natural, authentic Egyptian Cairo Arabic accent",
  gulf: "in a natural, authentic Gulf Arabic accent",
};

function getGemini25StyleHint(stylePrompt) {
  const s = String(stylePrompt || "").trim();
  if (!s || /طبيعي|معتدل/.test(s)) return "";
  if (/حماس|فرح|مبهج/.test(s)) return "cheerfully and energetically";
  if (/حزن|شجن|أسى/.test(s)) return "sadly and emotionally";
  if (/غضب|انفعال/.test(s)) return "angrily and intensely";
  if (/سخر|تهكم/.test(s)) return "sarcastically";
  if (/همس|خافت/.test(s)) return "softly in a whisper";
  if (/قلق|توتر|متوجس/.test(s)) return "nervously and anxiously";
  if (/هدوء|استرخاء|تأمل/.test(s)) return "calmly and gently";
  if (/حنان|دافئ|تعاطف/.test(s)) return "warmly and tenderly";
  if (/حزم|ثقة|قياد/.test(s)) return "confidently and firmly";
  return "";
}

function getGeminiStyleTag(stylePrompt) {
  const s = String(stylePrompt || "").trim();
  if (!s || /طبيعي|معتدل/.test(s)) return "";
  if (/حماس|فرح|مبهج/.test(s)) return "[excited]";
  if (/سخر|تهكم/.test(s)) return "[sarcastic]";
  if (/همس|خافت/.test(s)) return "[whispering]";
  if (/غضب|انفعال/.test(s)) return "[shouting]";
  if (/حزن|شجن|أسى/.test(s)) return "[sigh]";
  if (/قلق|توتر|متوجس/.test(s)) return "[uhm]";
  if (/تعب|إرهاق/.test(s)) return "[tired]";
  return "";
}

function prepareGeminiTtsText(text, stylePrompt) {
  if (!text) return "";
  const cleaned = String(text)
    .replace(/\[([^\]]+)\]/g, (_, inner) => {
      const key = String(inner || "").trim().toLowerCase().replace(/\s+/g, " ");
      const mapped = GEMINI_TAG_ALIASES[key] || key;
      if (GEMINI_OFFICIAL_TAGS.has(mapped)) {
        return ` [${mapped}] `;
      }
      return " ";
    })
    .replace(/\([^\)]*\)/g, " ")
    .replace(/\s{2,}/g, " ")
    .trim();

  const styleTag = getGeminiStyleTag(stylePrompt);
  if (styleTag && !cleaned.startsWith("[")) {
    return `${styleTag} ${cleaned}`;
  }
  return cleaned;
}

// الوسوم التعبيرية الرسمية المدعومة في ElevenLabs v3 (eleven_v3)
const ELEVEN_V3_AUDIO_TAGS = new Set([
  "whispers",
  "laughs",
  "chuckles",
  "giggles",
  "sighs",
  "gasp",
  "cries",
  "clears throat",
  "coughs",
  "sniffs",
  "groans",
  "exhales",
  "inhales deeply",
  "excited",
  "sad",
  "angry",
  "sarcastic",
  "nervous",
  "calm",
  "cheerful",
  "shouting",
]);

const ELEVEN_V3_ALIASES = {
  "whisper": "whispers",
  "whispering": "whispers",
  "laugh": "laughs",
  "laughing": "laughs",
  "laugh-long": "laughs",
  "laugh-loud": "laughs",
  "laugh-short": "chuckles",
  "chuckle": "chuckles",
  "giggle": "giggles",
  "sigh": "sighs",
  "sigh-sad": "sighs",
  "sigh-relief": "sighs",
  "sigh-tired": "sighs",
  "cry": "cries",
  "sob": "cries",
  "clear-throat": "clears throat",
  "throat clearing": "clears throat",
  "cough": "coughs",
  "sniff": "sniffs",
};

const ELEVEN_PAUSE_MAP_V2 = {
  "pause 0.5s": '<break time="0.5s" />',
  "pause 1s": '<break time="1.0s" />',
  "pause 1.5s": '<break time="1.5s" />',
  "pause 2s": '<break time="2.0s" />',
  "pause 3s": '<break time="3.0s" />',
  "short pause": '<break time="0.5s" />',
  "medium pause": '<break time="1.0s" />',
  "long pause": '<break time="2.0s" />',
  "pause-short": '<break time="0.5s" />',
  "pause-long": '<break time="2.0s" />',
  "pause": '<break time="1.0s" />',
};

const ELEVEN_PAUSE_MAP_V3 = {
  "pause 0.5s": "[short pause]",
  "pause 1s": "... ",
  "pause 1.5s": "[long pause]",
  "pause 2s": "[long pause]",
  "pause 3s": "[long pause]",
  "short pause": "[short pause]",
  "medium pause": "... ",
  "long pause": "[long pause]",
  "pause-short": "[short pause]",
  "pause-long": "[long pause]",
  "pause": "... ",
};

function getElevenV3StyleTag(stylePrompt) {
  const s = String(stylePrompt || "").trim();
  if (!s || /طبيعي|معتدل/.test(s)) return "";
  if (/حماس|فرح|مبهج/.test(s)) return "[excited]";
  if (/حزن|شجن|أسى/.test(s)) return "[sad]";
  if (/غضب|انفعال/.test(s)) return "[angry]";
  if (/سخر|تهكم/.test(s)) return "[sarcastic]";
  if (/همس|خافت/.test(s)) return "[whispers]";
  if (/قلق|توتر|متوجس/.test(s)) return "[nervous]";
  if (/هدوء|استرخاء|تأمل/.test(s)) return "[calm]";
  if (/حنان|دافئ|تعاطف/.test(s)) return "[cheerful]";
  return "";
}

function prepareElevenLabsTtsPayload(text, stylePrompt) {
  let hasV3Tags = false;

  let v3Text = String(text || "")
    .replace(/<break\s+time=["']?(\d+(?:\.\d+)?)s["']?\s*\/?>/gi, " ... ")
    .replace(/\[([^\]]+)\]/g, (_, inner) => {
      const key = String(inner || "").trim().toLowerCase().replace(/\s+/g, " ");
      if (ELEVEN_PAUSE_MAP_V3[key]) {
        return ` ${ELEVEN_PAUSE_MAP_V3[key]} `;
      }
      const mapped = ELEVEN_V3_ALIASES[key] || key;
      if (ELEVEN_V3_AUDIO_TAGS.has(mapped)) {
        hasV3Tags = true;
        return ` [${mapped}] `;
      }
      return " ";
    })
    .replace(/\([^\)]*\)/g, " ")
    .replace(/\s{2,}/g, " ")
    .trim();

  const styleTag = getElevenV3StyleTag(stylePrompt);
  if (styleTag) {
    hasV3Tags = true;
    if (!v3Text.startsWith("[")) {
      v3Text = `${styleTag} ${v3Text}`;
    }
  }

  const v2WithBreaks = String(text || "")
    .replace(/\[([^\]]+)\]/g, (_, inner) => {
      const key = String(inner || "").trim().toLowerCase().replace(/\s+/g, " ");
      if (ELEVEN_PAUSE_MAP_V2[key]) {
        return ` ${ELEVEN_PAUSE_MAP_V2[key]} `;
      }
      if (/^(laugh|giggle|chuckle)/i.test(key)) return " ههه، ";
      if (/^(uhm|hesitation|hmm)/i.test(key)) return " ممم.. ";
      if (/^gasp/i.test(key)) return " ! ";
      if (/^(sigh|cry|sob|cough|yawn)/i.test(key)) return " ... ";
      return " ";
    })
    .replace(/\([^\)]*\)/g, " ")
    .replace(/\s{2,}/g, " ")
    .trim();

  const v2Text = v2WithBreaks || convertTagsForSpeech(text);

  return { hasV3Tags, v3Text, v2Text };
}

export async function handleTextToSpeech(text, voiceName, stylePrompt, envOrKey, dialect = "") {
  const cleanRawText = (text || "").trim();
  if (!cleanRawText) {
    throw new Error("النص المراد تحويله فارغ.");
  }

  const promptEmotion = (stylePrompt || "").trim();
  const normalizedDialect = String(dialect || "").trim().toLowerCase();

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

    const prep = prepareElevenLabsTtsPayload(cleanRawText, promptEmotion);
    const emotionSettings = getElevenLabsEmotionSettings(promptEmotion, cleanRawText);

    const attempts = prep.hasV3Tags
      ? [
          {
            model_id: "eleven_v3",
            text: prep.v3Text,
            voice_settings: { stability: 0.5 },
          },
          {
            model_id: "eleven_multilingual_v2",
            text: prep.v2Text,
            voice_settings: emotionSettings,
          },
        ]
      : [
          {
            model_id: "eleven_multilingual_v2",
            text: prep.v2Text,
            voice_settings: emotionSettings,
          },
        ];

    let lastElevenErr = "فشل التوليد عبر ElevenLabs";
    for (const apiKey of elevenKeys) {
      for (const attempt of attempts) {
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
                text: attempt.text,
                model_id: attempt.model_id,
                voice_settings: attempt.voice_settings,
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

          if (res.status === 401 || res.status === 402 || res.status === 429) {
            break;
          }
        } catch (e) {
          lastElevenErr = e.message;
        }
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

  const defaultTtsModel =
    (typeof envOrKey === "object" && envOrKey?.GEMINI_TTS_MODEL) ||
    "gemini-3.1-flash-tts-preview";
  const accentPhrase = GEMINI_25_ACCENT_PROMPTS[normalizedDialect] || "";

  const geminiAttempts = [];
  if (accentPhrase) {
    const cleanTextFor25 = convertTagsForSpeech(cleanRawText);
    const styleHint = getGemini25StyleHint(promptEmotion);
    const directedText = `Speak ${accentPhrase}${styleHint ? `, ${styleHint}` : ""}: ${cleanTextFor25}`;
    geminiAttempts.push({
      model: "gemini-2.5-flash-preview-tts",
      text: directedText,
    });
  }
  geminiAttempts.push({
    model: defaultTtsModel,
    text: prepareGeminiTtsText(cleanRawText, promptEmotion),
  });

  // توزيع عشوائي للمفاتيح لتجنب الضغط على مفتاح واحد
  const startIdx = Math.floor(Math.random() * geminiKeys.length);
  const rotatedKeys = [...geminiKeys.slice(startIdx), ...geminiKeys.slice(0, startIdx)];

  let lastGeminiError = "فشل التوليد عبر Gemini";
  for (const attempt of geminiAttempts) {
    for (const apiKey of rotatedKeys) {
      try {
        const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${attempt.model}:generateContent?key=${encodeURIComponent(apiKey)}`;

        const res = await fetch(endpoint, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            contents: [{ parts: [{ text: attempt.text }] }],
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
          console.error(`Gemini TTS (${attempt.model}) error ${res.status}:`, lastGeminiError);
          // إذا لم يكن الموديل نفسه متاحاً ننتقل فوراً لمحاولة الموديل الاحتياطي
          if (res.status === 404) {
            break;
          }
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
  }

  throw new Error(lastGeminiError);
}

// دالة مساعدة لتحويل الوسوم إلى نص طبيعي نظيف لمحرك الاستنساخ المجاني (Chatterbox) و Gemini 2.5
export function convertTagsForSpeech(text) {
  if (!text) return "";
  return String(text)
    .replace(/\[(pause-short|short pause|pause 0\.5s)\]/gi, "، ")
    .replace(/\[(pause-long|medium pause|long pause|pause 1s|pause 2s|pause)\]/gi, " ... ")
    .replace(/\[(laugh-short|giggle|giggles|chuckle|chuckles)\]/gi, " ههه، ")
    .replace(/\[(laugh-long|laugh-loud|laugh|laughs|laughing)\]/gi, " ههههه! ")
    .replace(/\[laugh-nervous\]/gi, " هه.. ")
    .replace(/\[laugh-evil\]/gi, " هاهاها! ")
    .replace(/\[(sigh|sighs|sigh-relief|sigh-sad|sigh-tired|breath|sniff|sniffs|exhales)\]/gi, " ... ")
    .replace(/\[gasp\]/gi, " ! ")
    .replace(/\[(whispers?|whispering)\]/gi, " ")
    .replace(/\[(cry|cries|sob)\]/gi, " ... ")
    .replace(/\[(hesitation|hmm|uhm)\]/gi, " ممم.. ")
    .replace(/\[(cough|coughs|clear-throat|clears throat|throat clearing|yawn|hum)\]/gi, " ... ")
    .replace(/<[^>]+>/gi, " ")
    .replace(/\[[^\]]*\]/gi, " ")
    .replace(/\([^\)]*\)/gi, " ")
    .replace(/\s{2,}/g, " ")
    .trim();
}

// أساليب الأداء لـ ElevenLabs v2
const NATURAL_PROFILE = {
  el: { stability: 0.65, similarity_boost: 0.85, style: 0.05, use_speaker_boost: true },
};

const STYLE_PROFILES = [
  { regex: /حنان|دافئ|تعاطف/,  el: { stability: 0.55, similarity_boost: 0.85, style: 0.25, use_speaker_boost: true } },
  { regex: /حماس|فرح|مبهج/,   el: { stability: 0.45, similarity_boost: 0.85, style: 0.50, use_speaker_boost: true } },
  { regex: /حزن|شجن|أسى/,    el: { stability: 0.50, similarity_boost: 0.85, style: 0.40, use_speaker_boost: true } },
  { regex: /هدوء|استرخاء|تأمل/, el: { stability: 0.70, similarity_boost: 0.80, style: 0.10, use_speaker_boost: false } },
  { regex: /حزم|ثقة|قياد/,    el: { stability: 0.60, similarity_boost: 0.85, style: 0.30, use_speaker_boost: true } },
  { regex: /قلق|توتر|متوجس/,  el: { stability: 0.45, similarity_boost: 0.80, style: 0.45, use_speaker_boost: true } },
  { regex: /غضب|انفعال/,      el: { stability: 0.35, similarity_boost: 0.85, style: 0.65, use_speaker_boost: true } },
  { regex: /سخر|تهكم/,        el: { stability: 0.50, similarity_boost: 0.85, style: 0.40, use_speaker_boost: true } },
  { regex: /غموض|غامض/,       el: { stability: 0.55, similarity_boost: 0.85, style: 0.40, use_speaker_boost: true } },
  { regex: /همس|خافت/,        el: { stability: 0.50, similarity_boost: 0.80, style: 0.50, use_speaker_boost: false } },
];

function getStyleProfile(emotion) {
  const e = String(emotion || "").trim();
  if (!e || /طبيعي|معتدل/.test(e)) return NATURAL_PROFILE;
  const found = STYLE_PROFILES.find((p) => p.regex.test(e));
  return found || { el: { stability: 0.50, similarity_boost: 0.85, style: 0.30, use_speaker_boost: true } };
}

export function adaptReactionsForElevenLabs(text) {
  return convertTagsForSpeech(text);
}

export function getElevenLabsEmotionSettings(emotion, text) {
  const t = String(text || "");
  const profile = getStyleProfile(emotion);

  if (/\[(whisper|whispering)/i.test(t)) {
    return { stability: 0.45, similarity_boost: 0.85, style: 0.40, use_speaker_boost: false };
  }
  if (/\[(cry|cries|sob)/i.test(t)) {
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
