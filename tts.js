// تحويل النص إلى صوت بتعبيرات بشرية حقيقية - بدون نطق التوجيهات أو إفساد النبرة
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
    const elevenKeys = envOrKey?.ALL_ELEVEN_KEYS || [
      ...(envOrKey?.ELEVENLABS_API_KEYS ? envOrKey.ELEVENLABS_API_KEYS.split(",") : []),
      envOrKey?.ELEVENLABS_API_KEY,
      envOrKey?.ELEVENLABS_API_KEY_2,
      envOrKey?.ELEVENLABS_API_KEY_3,
    ].map((k) => k && k.trim()).filter(Boolean);

    if (elevenKeys.length === 0) {
      throw new Error("لم يتم توفير مفتاح ElevenLabs API.");
    }

    // تنظيف النص تماماً من أي وسوم معقوفة حتى لا تُنطق
    const adaptedText = adaptReactionsForElevenLabs(cleanRawText);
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

        const errText = await res.text().catch(() => "");
        let errDetail = "";
        try {
          const parsed = JSON.parse(errText);
          errDetail = parsed?.detail?.message || parsed?.detail || parsed?.message || "";
        } catch (_) {
          errDetail = errText;
        }
        lastElevenErr = errDetail
          ? `خطأ ElevenLabs (${res.status}): ${errDetail}`
          : `خطأ ElevenLabs (${res.status})`;
      } catch (e) {
        lastElevenErr = e.message;
      }
    }
    throw new Error(lastElevenErr);
  }

  // 2. الأصوات الرسمية: Gemini TTS
  const geminiKeys = typeof envOrKey === "string"
    ? [envOrKey]
    : (envOrKey?.ALL_GEMINI_KEYS || [
        ...(envOrKey?.GEMINI_API_KEYS ? envOrKey.GEMINI_API_KEYS.split(",") : []),
        envOrKey?.GEMINI_API_KEY,
      ].map((k) => k && k.trim()).filter(Boolean));

  if (geminiKeys.length === 0) {
    throw new Error("لم يتم ضبط متغير GEMINI_API_KEYS في السيرفر.");
  }

  // تنظيف النص الصوتي بحيث يحتوي فقط على الكلام وعلامات الترقيم
  const cleanSpokenText = convertTagsForSpeech(cleanRawText);
  // التعليمات الإخراجية للنبرة تُرسل عبر system_instruction وليس داخل نص القراءة
  const directorInstruction = buildDirectorInstruction(cleanRawText, promptEmotion);
  const ttsModel = (typeof envOrKey === "object" && envOrKey?.GEMINI_TTS_MODEL) || "gemini-3.1-flash-tts-preview";

  let lastGeminiError = "فشل التوليد عبر Gemini";
  for (const apiKey of geminiKeys) {
    try {
      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${ttsModel}:generateContent?key=${encodeURIComponent(apiKey)}`;

      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          system_instruction: {
            parts: [{ text: directorInstruction }],
          },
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

// دالة تنظيف الوسوم وتحويلها لأصوات طبيعية دون وضع أي كلمات وصفية تُقرأ
export function convertTagsForSpeech(text) {
  if (!text) return "";
  return String(text)
    // الضحكات: علامات ترقيم مع صوت الضحك البسيط المقروء طبيعياً
    .replace(/\[(laugh-short|giggle|chuckle)\]/gi, " ههه، ")
    .replace(/\[(laugh-long|laugh-loud|laugh)\]/gi, " ههههه! ")
    .replace(/\[laugh-nervous\]/gi, " هه.. ")
    .replace(/\[laugh-evil\]/gi, " هاهاها! ")
    // التنهد والأنفاس: وقفة طبيعية (نقط أو فواصل) حتى لا تنطق أي كلمة
    .replace(/\[(sigh|sigh-relief|sigh-sad|sigh-tired|breath|sniff)\]/gi, " ... ")
    // الشهقة
    .replace(/\[gasp\]/gi, " ! ")
    // الهمس: حذف الوسم تماماً حتى لا يقرأ أو يفسد النبرة
    .replace(/\[whispers?\]/gi, " ")
    // البكاء والنحيب: وقفات متهدجة
    .replace(/\[(cry|cries|sob)\]/gi, " ... ")
    // التردد والتفكير
    .replace(/\[(hesitation|hmm)\]/gi, " ممم.. ")
    // أي صوت آخر
    .replace(/\[(cough|clear-throat|yawn|hum)\]/gi, " ... ")
    // قاعدة أمان قطعية: حذف أي وسم متبقٍ بين معقوفين تماماً مهما كان اسمه
    .replace(/\[[^\]]*\]/gi, " ")
    .replace(/\s{2,}/g, " ")
    .trim();
}

// تعليمات المخرج لـ Gemini تُرسل في system_instruction فقط
function buildDirectorInstruction(originalText, emotion) {
  const profile = getStyleProfile(emotion);
  const t = String(originalText || "");

  const hasLaugh = /\[(laugh|giggle|chuckle)/i.test(t);
  const hasWhisper = /\[whisper/i.test(t);
  const hasCry = /\[(cry|sob)/i.test(t);

  const rules = [
    "أنت معلق صوتي بشري محترف. مهمتك قراءة النص المرفق بصوت بشري واضح وواقعي.",
    `نبرة الأداء المطلوبة: ${profile.gemini}. التزم بهذه النبرة في الأداء.`,
    "قاعدة صارمة: اقرأ كلمات النص فقط. ممنوع قراءة أي تعليمات أو شروحات أو عبارات بين قوسين بصوتك نهائياً.",
    "التزم بعلامات الترقيم والنقاط لإعطاء الوقفات والتنفس البشري الطبيعي.",
  ];

  if (hasLaugh) {
    rules.push("عند مصادفة 'ههه' ادمج ضحكة عفوية خفيفة في صوتك دون تهجئة الحروف ككلمة جامدة.");
  }
  if (hasWhisper) {
    rules.push("اخفض طبقة الصوت برقة عند الجمل المخصصة لذلك.");
  }
  if (hasCry) {
    rules.push("اجعل النبرة مؤثرة ومتهدجة مع الوقفات.");
  }

  return rules.join(" ");
}

// أساليب الأداء المعتمدة
const NATURAL_PROFILE = {
  gemini: "طبيعية معتدلة كحديث يومي هادئ وواضح، بإيقاع متزن وبدون أي مبالغة",
  el: { stability: 0.65, similarity_boost: 0.85, style: 0.05, use_speaker_boost: true },
};

const STYLE_PROFILES = [
  { key: "دافئة وحنونة",  gemini: "دافئة وحنونة ومتعاطفة، بصوت لطيف وإيقاع هادئ",
    el: { stability: 0.55, similarity_boost: 0.85, style: 0.25, use_speaker_boost: true } },
  { key: "حماسية",        gemini: "حماسية مبهجة مليئة بالطاقة والحيوية",
    el: { stability: 0.45, similarity_boost: 0.85, style: 0.50, use_speaker_boost: true } },
  { key: "حزينة",         gemini: "حزينة هادئة مشوبة بالشجن والأسى",
    el: { stability: 0.50, similarity_boost: 0.85, style: 0.40, use_speaker_boost: true } },
  { key: "هادئة ومسترخية", gemini: "هادئة ومسترخية ومريحة للأعصاب",
    el: { stability: 0.70, similarity_boost: 0.80, style: 0.10, use_speaker_boost: false } },
  { key: "حازمة",         gemini: "حازمة وقوية وواثقة كقائد رسمي",
    el: { stability: 0.60, similarity_boost: 0.85, style: 0.30, use_speaker_boost: true } },
  { key: "قلقة",          gemini: "قلقة ومتوترة ومتوجسة بإيقاع متقطع خفيف",
    el: { stability: 0.45, similarity_boost: 0.80, style: 0.45, use_speaker_boost: true } },
  { key: "غاضبة",         gemini: "غاضبة وحادة بانفعال شديد وقوي",
    el: { stability: 0.35, similarity_boost: 0.85, style: 0.65, use_speaker_boost: true } },
  { key: "ساخرة",         gemini: "ساخرة مازحة بنبرة متهكمة لطيفة",
    el: { stability: 0.50, similarity_boost: 0.85, style: 0.40, use_speaker_boost: true } },
  { key: "غامضة",         gemini: "غامضة ومشوقة كسرد الحكايات والروايات",
    el: { stability: 0.55, similarity_boost: 0.85, style: 0.40, use_speaker_boost: true } },
  { key: "همس عاطفي",     gemini: "همس عاطفي خافت ورقيق جداً كحديث سرّي",
    el: { stability: 0.50, similarity_boost: 0.80, style: 0.50, use_speaker_boost: false } },
];

function getStyleProfile(emotion) {
  const e = String(emotion || "").trim();
  if (!e) return NATURAL_PROFILE;
  const found = STYLE_PROFILES.find((p) => e.includes(p.key));
  return found || { gemini: e, el: { stability: 0.50, similarity_boost: 0.85, style: 0.30, use_speaker_boost: true } };
}

// تجهيز النص لـ ElevenLabs مع حذف كل الوسوم المعقوفة
export function adaptReactionsForElevenLabs(text) {
  return convertTagsForSpeech(text);
}

// إعدادات ElevenLabs التلقائية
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
