// تحويل النص إلى صوت بتعبيرات بشرية حقيقية (ضحكات، همسات، تنهدات):
// Bark + CosyVoice/F5 + ElevenLabs + Gemini 3.8 + Hugging Face
export async function handleTextToSpeech(text, voiceName, stylePrompt, envOrKey) {
  const cleanText = (text || "").trim();
  if (!cleanText) {
    throw new Error("النص المراد تحويله فارغ.");
  }

  const promptEmotion = (stylePrompt || "").trim();
  const hfToken = envOrKey?.HF_TOKEN || null;

  // 1. إذا كان الصوت المختار من عائلة Bark التعبيرية (يبدأ بـ bark:)
  if (voiceName && voiceName.startsWith("bark:")) {
    const barkVoiceId = voiceName.slice(5).trim() || "v2/ar_speaker_1";
    return await generateViaBarkTTS(cleanText, barkVoiceId, hfToken);
  }

  // 2. إذا كان الصوت المختار من عائلة CosyVoice / F5-TTS العاطفية (يبدأ بـ cosy: أو f5:)
  if (voiceName && (voiceName.startsWith("cosy:") || voiceName.startsWith("f5:"))) {
    return await generateViaCosyOrF5(cleanText, voiceName, promptEmotion, hfToken);
  }

  // 3. إذا كان الصوت المختار من ElevenLabs (يبدأ بـ el:)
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

    // تنظيف النص وتكييف رموز المشاعر مع ElevenLabs
    const adaptedText = adaptReactionsForElevenLabs(cleanText);
    const emotionSettings = getElevenLabsEmotionSettings(promptEmotion, cleanText);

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

  // 4. إذا كان الصوت المختار من Hugging Face Neural (يبدأ بـ hf:)
  if (voiceName && voiceName.startsWith("hf:")) {
    return await generateViaHuggingFaceTTS(cleanText, voiceName.slice(3).trim(), hfToken);
  }

  // 5. الأصوات الافتراضية: Gemini 3.8 Flash TTS مع تفسير المشاعر والتعبيرات البشرية
  const geminiKeys = typeof envOrKey === "string"
    ? [envOrKey]
    : (envOrKey?.ALL_GEMINI_KEYS || [
        ...(envOrKey?.GEMINI_API_KEYS ? envOrKey.GEMINI_API_KEYS.split(",") : []),
        envOrKey?.GEMINI_API_KEY,
      ].map((k) => k && k.trim()).filter(Boolean));

  if (geminiKeys.length === 0) {
    throw new Error("لم يتم ضبط متغير GEMINI_API_KEYS في السيرفر.");
  }

  const geminiPromptText = buildGeminiExpressivePrompt(cleanText, promptEmotion);
  const ttsModel = (typeof envOrKey === "object" && envOrKey?.GEMINI_TTS_MODEL) || "gemini-3.1-flash-tts-preview";

  let lastGeminiError = "فشل التوليد عبر Gemini";
  for (const apiKey of geminiKeys) {
    try {
      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${ttsModel}:generateContent?key=${encodeURIComponent(apiKey)}`;

      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [{ parts: [{ text: geminiPromptText }] }],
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

// 1. توليد الأصوات التعبيرية عبر Bark AI (يدعم الضحك والهمس والتنهيد مباشرة)
async function generateViaBarkTTS(text, barkSpeaker, hfToken) {
  const authHeaders = hfToken ? { Authorization: `Bearer ${hfToken}` } : {};
  const barkSpace = "https://suno-bark.hf.space";

  try {
    const res = await fetch(`${barkSpace}/api/generate`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...authHeaders },
      body: JSON.stringify({
        text: text,
        history_prompt: barkSpeaker || "v2/ar_speaker_1",
      }),
    });

    if (res.ok) {
      const audioBuf = await res.arrayBuffer();
      if (audioBuf.byteLength > 200) return audioBuf;
    }
  } catch (_) {}

  // بديل مرآة سريع لـ Bark عبر Gradio
  const mirrorSpace = "https://hf-mirror.com/api/spaces/suno/bark/predict";
  try {
    const mRes = await fetch(mirrorSpace, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...authHeaders },
      body: JSON.stringify({ data: [text, barkSpeaker || "v2/ar_speaker_1"] }),
    });
    if (mRes.ok) {
      const data = await mRes.json().catch(() => null);
      const audioUrl = data?.data?.[0]?.name || data?.data?.[0];
      if (typeof audioUrl === "string" && audioUrl.startsWith("http")) {
        const aRes = await fetch(audioUrl);
        if (aRes.ok) return await aRes.arrayBuffer();
      }
    }
  } catch (_) {}

  throw new Error("سيرفر Bark التعبيري مشغول حالياً، يرجى المحاولة بعد لحظات.");
}

// 2. توليد الأصوات عبر CosyVoice 2 / F5-TTS
async function generateViaCosyOrF5(text, voiceName, stylePrompt, hfToken) {
  const authHeaders = hfToken ? { Authorization: `Bearer ${hfToken}` } : {};
  const spaceUrl = "https://funasr-cosyvoice2.hf.space";

  try {
    const res = await fetch(`${spaceUrl}/api/tts`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...authHeaders },
      body: JSON.stringify({
        text,
        voice: voiceName.replace(/^(cosy|f5):/, ""),
        style: stylePrompt || "natural",
      }),
    });
    if (res.ok) {
      const buf = await res.arrayBuffer();
      if (buf.byteLength > 200) return buf;
    }
  } catch (_) {}

  throw new Error("سيرفر CosyVoice/F5 مشغول حالياً، يرجى تجربة صوت آخر أو المحاولة لاحقاً.");
}

// تكييف نصوص المشاعر التعبيرية مع Gemini
function buildGeminiExpressivePrompt(text, emotion) {
  let prompt = text
    .replace(/\[laughs?\]/gi, " (يضحك بخفة وعفوية) ")
    .replace(/\[whispers?\]/gi, " (بصوت هامس وخافت جداً) ")
    .replace(/\[sighs?\]/gi, " (يتنهد بارتياح أو حزن) ")
    .replace(/\[gasp\]/gi, " (يأخذ شهقة مفاجئة من الدهشة) ")
    .replace(/\[hesitation\]/gi, " أم.. يعني.. ")
    .replace(/\[cries?\]/gi, " (بنبرة باكية متهدجة) ")
    .replace(/\[breath\]/gi, " ... ");

  const directorNotes = emotion
    ? `تقمص ببراعة مشاعر (${emotion}) بأداء بشري فائق الواقعية مع التجاوب التام مع أي ضحكات أو همسات أو علامات ترقيم تعبيرية داخل النص.`
    : `ألقِ النص بأداء بشري حيوي واقعي مع التجاوب الطبيعي التام مع أي تعبيرات صوتية أو انفعالات موضوعة بين قوسين.`;

  return `[تعليمات الإخراج الصوتي: ${directorNotes}]\n\nالنص المُراد إلقاؤه:\n${prompt}`;
}

// تكييف نصوص المشاعر مع ElevenLabs
function adaptReactionsForElevenLabs(text) {
  return text
    .replace(/\[laughs?\]/gi, " ...ههه... ")
    .replace(/\[whispers?\]/gi, " ... ")
    .replace(/\[sighs?\]/gi, " ...آه... ")
    .replace(/\[gasp\]/gi, " ! ")
    .replace(/\[hesitation\]/gi, " أم.. ")
    .replace(/\[cries?\]/gi, " ... ")
    .replace(/\[breath\]/gi, " ... ");
}

function getElevenLabsEmotionSettings(emotion, text) {
  const e = (emotion || "").toLowerCase();
  const t = (text || "").toLowerCase();

  const hasWhisper = t.includes("[whisper") || e.includes("همس");
  const hasLaugh = t.includes("[laugh") || e.includes("فرح") || e.includes("حماس");
  const hasCry = t.includes("[crie") || t.includes("[cry") || e.includes("حزن");

  if (hasWhisper) {
    return { stability: 0.32, similarity_boost: 0.75, style: 0.70, use_speaker_boost: false };
  }
  if (hasCry) {
    return { stability: 0.28, similarity_boost: 0.80, style: 0.65, use_speaker_boost: true };
  }
  if (hasLaugh) {
    return { stability: 0.32, similarity_boost: 0.85, style: 0.65, use_speaker_boost: true };
  }

  if (e.includes("غضب") || e.includes("انفعال")) {
    return { stability: 0.25, similarity_boost: 0.85, style: 0.75, use_speaker_boost: true };
  }
  if (e.includes("هدوء") || e.includes("استرخاء")) {
    return { stability: 0.65, similarity_boost: 0.75, style: 0.20, use_speaker_boost: false };
  }
  if (e.includes("حازم") || e.includes("ثقة")) {
    return { stability: 0.55, similarity_boost: 0.90, style: 0.30, use_speaker_boost: true };
  }

  return { stability: 0.45, similarity_boost: 0.80, style: 0.35, use_speaker_boost: true };
}

// محرك Edge-TTS البديل
async function generateViaHuggingFaceTTS(text, neuralVoiceId, hfToken) {
  const cleanId = (neuralVoiceId || "").trim();
  const normalizedVoice = cleanId.endsWith("Neural") ? cleanId : `${cleanId}Neural`;
  const authHeaders = hfToken ? { Authorization: `Bearer ${hfToken}` } : {};

  const endpoints = [
    {
      url: "https://hf-mirror.com/api/spaces/matthoffner/tts/predict",
      fn: async (endpointUrl) => {
        const r = await fetch(endpointUrl, {
          method: "POST",
          headers: { "Content-Type": "application/json", ...authHeaders },
          body: JSON.stringify({ data: [text, normalizedVoice] }),
        });
        if (!r.ok) return null;
        const resJson = await r.json().catch(() => null);
        const audioUrl = resJson?.data?.[0]?.name || resJson?.data?.[0];
        if (typeof audioUrl === "string" && audioUrl.startsWith("http")) {
          const a = await fetch(audioUrl);
          return a.ok ? await a.arrayBuffer() : null;
        }
        return null;
      },
    },
    {
      url: "https://edge-tts.vercel.app/api/tts",
      fn: async (endpointUrl) => {
        const r = await fetch(`${endpointUrl}?voice=${encodeURIComponent(normalizedVoice)}&text=${encodeURIComponent(text)}`);
        return r.ok ? await r.arrayBuffer() : null;
      },
    },
    {
      url: "https://api.streamelements.com/kappa/v2/speech",
      fn: async (endpointUrl) => {
        const seVoice = normalizedVoice.includes("ar-") ? "Tariq" : "Brian";
        const r = await fetch(`${endpointUrl}?voice=${seVoice}&text=${encodeURIComponent(text)}`);
        return r.ok ? await r.arrayBuffer() : null;
      },
    },
  ];

  let lastErr = "";
  for (const ep of endpoints) {
    try {
      const buffer = await ep.fn(ep.url);
      if (buffer && buffer.byteLength > 200) {
        return buffer;
      }
    } catch (e) {
      lastErr = e.message;
    }
  }

  throw new Error(`تعذر توليد صوت Hugging Face/Neural حالياً (${lastErr || "انتهت مهلة الخوادم البديلة"}).`);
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
