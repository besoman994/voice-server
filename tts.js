// تحويل النص إلى صوت بتعبيرات بشرية حقيقية (ضحكات، همسات، تنهدات):
// ElevenLabs + Gemini
export async function handleTextToSpeech(text, voiceName, stylePrompt, envOrKey) {
  const cleanText = (text || "").trim();
  if (!cleanText) {
    throw new Error("النص المراد تحويله فارغ.");
  }

  const promptEmotion = (stylePrompt || "").trim();

  // أصوات المحركات المحذوفة (Bark / CosyVoice / F5 / Microsoft Neural)
  if (voiceName && /^(bark|cosy|f5|hf):/.test(voiceName)) {
    throw new Error("هذا الصوت لم يعد متاحاً. اختر صوتاً من Gemini أو ElevenLabs.");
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
