// تحويل النص إلى صوت بمشاعر بشرية واقعية: ElevenLabs + Gemini 3.8 TTS + Hugging Face
export async function handleTextToSpeech(text, voiceName, stylePrompt, envOrKey) {
  const cleanText = (text || "").trim();
  if (!cleanText) {
    throw new Error("النص المراد تحويله فارغ.");
  }

  const promptEmotion = (stylePrompt || "").trim();

  // 1. إذا كان الصوت المختار من ElevenLabs (يبدأ بـ el:)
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

    // استخراج معايير المشاعر البشرية الحقيقية برمجياً لـ ElevenLabs
    const emotionSettings = getElevenLabsEmotionSettings(promptEmotion);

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
              text: cleanText,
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

  // 2. إذا كان الصوت المختار من Hugging Face / Microsoft Neural (يبدأ بـ hf:)
  if (voiceName && voiceName.startsWith("hf:")) {
    return await generateViaHuggingFaceTTS(cleanText, voiceName.slice(3).trim(), envOrKey?.HF_TOKEN);
  }

  // 3. الأصوات الافتراضية: Gemini 3.8 Flash TTS بتوجيه إخراج عاطفي بشري واقعي
  const geminiKeys = typeof envOrKey === "string"
    ? [envOrKey]
    : (envOrKey?.ALL_GEMINI_KEYS || [
        ...(envOrKey?.GEMINI_API_KEYS ? envOrKey.GEMINI_API_KEYS.split(",") : []),
        envOrKey?.GEMINI_API_KEY,
      ].map((k) => k && k.trim()).filter(Boolean));

  if (geminiKeys.length === 0) {
    throw new Error("لم يتم ضبط متغير GEMINI_API_KEYS في السيرفر.");
  }

  // صياغة توجيه إخراج درامي متخصص للمشاعر في Gemini
  const promptText = promptEmotion
    ? `[تعليمات الإخراج الصوتي: تقمص مشاعر (${promptEmotion}) بأسلوب بشري حي وواقعي جداً، مع تنفس طبيعي وتلوين نغمي وانفعال صوتي صادق يحاكي الإنسان تماماً بعيداً عن القراءة الروبوتية].\n\nالنص المراد إلقاؤه:\n${cleanText}`
    : cleanText;

  let lastGeminiError = "فشل التوليد عبر Gemini";
  for (const apiKey of geminiKeys) {
    try {
      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash-tts:generateContent?key=${encodeURIComponent(apiKey)}`;

      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [{ parts: [{ text: promptText }] }],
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

// دالة حساب معامِلات المشاعر الفيزيائية الحقيقية لمحرك ElevenLabs
function getElevenLabsEmotionSettings(emotion) {
  const e = (emotion || "").toLowerCase();

  // 1. همس وعاطفة رقيقة
  if (e.includes("همس") || e.includes("رقيق")) {
    return { stability: 0.35, similarity_boost: 0.75, style: 0.65, use_speaker_boost: false };
  }
  // 2. حزن وأسى وشجن
  if (e.includes("حزن") || e.includes("أسى") || e.includes("شجن")) {
    return { stability: 0.30, similarity_boost: 0.80, style: 0.55, use_speaker_boost: true };
  }
  // 3. حماس وفرح وبهجة
  if (e.includes("حماس") || e.includes("فرح") || e.includes("بهجة") || e.includes("طاقة")) {
    return { stability: 0.35, similarity_boost: 0.85, style: 0.60, use_speaker_boost: true };
  }
  // 4. غضب وانفعال حاد
  if (e.includes("غضب") || e.includes("انفعال") || e.includes("حاد")) {
    return { stability: 0.25, similarity_boost: 0.85, style: 0.75, use_speaker_boost: true };
  }
  // 5. قلق وتوتر وترقب
  if (e.includes("قلق") || e.includes("توتر") || e.includes("ترقب")) {
    return { stability: 0.28, similarity_boost: 0.80, style: 0.50, use_speaker_boost: true };
  }
  // 6. هدوء واسترخاء
  if (e.includes("هدوء") || e.includes("استرخاء") || e.includes("مريح")) {
    return { stability: 0.65, similarity_boost: 0.75, style: 0.20, use_speaker_boost: false };
  }
  // 7. حزم وثقة وقيادة
  if (e.includes("حازم") || e.includes("ثقة") || e.includes("قياد")) {
    return { stability: 0.55, similarity_boost: 0.90, style: 0.30, use_speaker_boost: true };
  }
  // 8. سخرية ومزاح وتهكم
  if (e.includes("سخرية") || e.includes("مزاح") || e.includes("تهكم")) {
    return { stability: 0.32, similarity_boost: 0.80, style: 0.60, use_speaker_boost: true };
  }
  // 9. غموض وتشويق سردي
  if (e.includes("غموض") || e.includes("تشويق") || e.includes("قصص")) {
    return { stability: 0.40, similarity_boost: 0.85, style: 0.45, use_speaker_boost: true };
  }
  // 10. حنان وتعاطف دافئ
  if (e.includes("دافئ") || e.includes("حنان") || e.includes("تعاطف")) {
    return { stability: 0.45, similarity_boost: 0.80, style: 0.40, use_speaker_boost: true };
  }

  // الوضع الافتراضي البشري المتزن
  return { stability: 0.50, similarity_boost: 0.80, style: 0.25, use_speaker_boost: true };
}

async function generateViaHuggingFaceTTS(text, neuralVoiceId, hfToken) {
  const authHeaders = hfToken ? { "Authorization": `Bearer ${hfToken}` } : {};
  const spaceUrl = "https://innoai-edge-tts-text-to-speech.hf.space";

  const initRes = await fetch(`${spaceUrl}/gradio_api/call/tts_interface`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...authHeaders },
    body: JSON.stringify({
      data: [text, neuralVoiceId, 0, 0],
    }),
  });

  if (!initRes.ok) {
    throw new Error(`تعذر الاتصال بسيرفر Hugging Face TTS (${initRes.status}).`);
  }

  const initData = await initRes.json().catch(() => ({}));
  const event_id = initData?.event_id;
  if (!event_id) {
    throw new Error("لم يستجب سيرفر Hugging Face TTS برقم جلسة صالح.");
  }

  const resultRes = await fetch(`${spaceUrl}/gradio_api/call/tts_interface/${event_id}`, {
    headers: authHeaders,
  });

  if (!resultRes.ok) {
    throw new Error(`فشل جلب الصوت من Hugging Face TTS (${resultRes.status}).`);
  }

  const streamText = await resultRes.text();
  if (streamText.includes("event: error")) {
    throw new Error("حدث خطأ أثناء معالجة الصوت في سيرفر Hugging Face TTS.");
  }

  for (const line of streamText.split("\n")) {
    if (line.startsWith("data: ")) {
      try {
        const parsed = JSON.parse(line.slice(6));
        if (Array.isArray(parsed) && parsed[0]) {
          const item = parsed[0];
          const rawUrl = typeof item === "string" ? item : item.url || (item.path ? `/gradio_api/file=${item.path}` : null);
          if (rawUrl) {
            const fullUrl = rawUrl.startsWith("http") ? rawUrl : `${spaceUrl}${rawUrl.startsWith("/") ? rawUrl : "/" + rawUrl}`;
            const audioRes = await fetch(fullUrl, { headers: authHeaders });
            if (audioRes.ok) {
              return await audioRes.arrayBuffer();
            }
          }
        }
      } catch (_) {}
    }
  }

  throw new Error("لم يتم استلام ملف صوتي من Hugging Face TTS.");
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
