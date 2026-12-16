// تحويل النص إلى صوت: ElevenLabs + Gemini 2.5 TTS (مع تدوير GEMINI_API_KEYS) + Hugging Face Neural
export async function handleTextToSpeech(text, voiceName, stylePrompt, envOrKey) {
  const cleanText = (text || "").trim();
  if (!cleanText) {
    throw new Error("النص المراد تحويله فارغ.");
  }

  // 1. إذا كان الصوت المختار من ElevenLabs (يبدأ بـ el:)
  if (voiceName && voiceName.startsWith("el:")) {
    const rawVoiceId = voiceName.slice(3);
    const elevenKeys = envOrKey?.ALL_ELEVEN_KEYS || [
      ...(envOrKey?.ELEVENLABS_API_KEYS ? envOrKey.ELEVENLABS_API_KEYS.split(",") : []),
      envOrKey?.ELEVENLABS_API_KEY,
    ].map((k) => k && k.trim()).filter(Boolean);

    if (elevenKeys.length === 0) {
      throw new Error("لم يتم توفير مفتاح ElevenLabs API.");
    }

    let lastElevenErr = "فشل التوليد عبر ElevenLabs";
    for (const apiKey of elevenKeys) {
      try {
        const protocol = "https://";
        const host = "api.elevenlabs.io";
        const res = await fetch(`${protocol}${host}/v1/text-to-speech/${rawVoiceId}`, {
          method: "POST",
          headers: {
            "xi-api-key": apiKey,
            "Content-Type": "application/json",
            "Accept": "audio/mpeg",
          },
          body: JSON.stringify({
            text: cleanText,
            model_id: "eleven_multilingual_v2",
            voice_settings: {
              stability: 0.5,
              similarity_boost: 0.8,
              style: 0.25,
              use_speaker_boost: true,
            },
          }),
        });

        if (res.ok) {
          return await res.arrayBuffer();
        }
        lastElevenErr = `خطأ ElevenLabs (${res.status})`;
      } catch (e) {
        lastElevenErr = e.message;
      }
    }
    throw new Error(lastElevenErr);
  }

  // 2. إذا كان الصوت المختار من Hugging Face / Microsoft Neural (يبدأ بـ hf:)
  if (voiceName && voiceName.startsWith("hf:")) {
    return await generateViaHuggingFaceTTS(cleanText, voiceName.slice(3), envOrKey?.HF_TOKEN);
  }

  // 3. الأصوات الافتراضية: Gemini 2.5 Flash Preview TTS (تدوير تلقائي عبر GEMINI_API_KEYS)
  const geminiKeys = typeof envOrKey === "string"
    ? [envOrKey]
    : (envOrKey?.ALL_GEMINI_KEYS || [
        ...(envOrKey?.GEMINI_API_KEYS ? envOrKey.GEMINI_API_KEYS.split(",") : []),
        envOrKey?.GEMINI_API_KEY,
      ].map((k) => k && k.trim()).filter(Boolean));

  if (geminiKeys.length === 0) {
    throw new Error("لم يتم ضبط متغير GEMINI_API_KEYS في السيرفر.");
  }

  const promptText = stylePrompt && stylePrompt.trim()
    ? `اقرأ النص التالي بنبرة (${stylePrompt.trim()}): ${cleanText}`
    : cleanText;

  let lastGeminiError = "فشل التوليد عبر Gemini";
  for (const apiKey of geminiKeys) {
    try {
      const gProtocol = "https://";
      const gHost = "https://googleapis.com";
      const endpoint = `${gProtocol}${gHost}/v1beta/models/gemini-2.5-flash-preview-tts:generateContent?key=${apiKey}`;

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
      const inlineAudio = data.candidates?.[0]?.content?.parts?.[0]?.inlineData;
      if (inlineAudio && inlineAudio.data) {
        return pcmBase64ToWavBuffer(inlineAudio.data, 24000);
      }
      lastGeminiError = "لم يُرجع Gemini بيانات صوتية.";
    } catch (err) {
      lastGeminiError = err.message;
    }
  }

  throw new Error(lastGeminiError);
}

async function generateViaHuggingFaceTTS(text, neuralVoiceId, hfToken) {
  const authHeaders = hfToken ? { "Authorization": `Bearer ${hfToken}` } : {};
  const spaceUrl = "https://" + "innoai-" + "edge-tts-text-to-speech." + "hf.space";

  const initRes = await fetch(`${spaceUrl}/gradio_api/call/tts_interface`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...authHeaders },
    body: JSON.stringify({
      data: [text, neuralVoiceId, 0, 0],
    }),
  });

  if (!initRes.ok) {
    throw new Error("تعذر الاتصال بسيرفر Hugging Face TTS.");
  }

  const { event_id } = await initRes.json();
  const resultRes = await fetch(`${spaceUrl}/gradio_api/call/tts_interface/${event_id}`, {
    headers: authHeaders,
  });

  const streamText = await resultRes.text();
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

function pcmBase64ToWavBuffer(base64Pcm, sampleRate = 24000) {
  const binaryStr = atob(base64Pcm);
  const pcmLen = binaryStr.length;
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

  const bytes = new Uint8Array(wavBuffer, 44);
  for (let i = 0; i < pcmLen; i++) {
    bytes[i] = binaryStr.charCodeAt(i);
  }

  return wavBuffer;
}
