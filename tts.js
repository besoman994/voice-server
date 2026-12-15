// توليد الصوت عبر محرك Hugging Face Neural (Microsoft Neural Voices)
async function generateViaHuggingFace(text, neuralVoiceId, hfToken) {
  const authHeaders = hfToken ? { "Authorization": `Bearer ${hfToken}` } : {};
  const shortId = neuralVoiceId || "ar-SY-AmanyNeural";

  const spaces = [
    {
      host: "innoai-" + "edge-tts-text-to-speech." + "hf.space",
      endpoint: "/gradio_api/call/tts_interface",
      buildData: (txt, id) => {
        const names = {
          "ar-SA-HamedNeural": "ar-SA-HamedNeural - Arabic (Saudi Arabia)",
          "ar-SA-ZariyahNeural": "ar-SA-ZariyahNeural - Arabic (Saudi Arabia)",
          "ar-EG-ShakirNeural": "ar-EG-ShakirNeural - Arabic (Egypt)",
          "ar-EG-SalmaNeural": "ar-EG-SalmaNeural - Arabic (Egypt)",
          "ar-SY-LaithNeural": "ar-SY-LaithNeural - Arabic (Syria)",
          "ar-SY-AmanyNeural": "ar-SY-AmanyNeural - Arabic (Syria)",
          "ar-AE-HamdanNeural": "ar-AE-HamdanNeural - Arabic (United Arab Emirates)",
          "en-US-AndrewNeural": "en-US-AndrewNeural - English (United States)",
          "en-US-EmmaNeural": "en-US-EmmaNeural - English (United States)",
        };
        return [txt, names[id] || id, 0, 0];
      },
    },
    {
      host: "freddyaboulton-" + "edge-tts." + "hf.space",
      endpoint: "/gradio_api/call/predict",
      buildData: (txt, id) => [txt, id, 0, 0],
    },
  ];

  let lastDetail = "لم يُرجع محرك Hugging Face ملفاً صوتياً";

  for (const sp of spaces) {
    try {
      const baseUrl = "https://" + sp.host;
      const initRes = await fetch(baseUrl + sp.endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders },
        body: JSON.stringify({ data: sp.buildData(text, shortId) }),
      });

      if (!initRes.ok) {
        lastDetail = `Space ${sp.host} (${initRes.status})`;
        continue;
      }

      const { event_id } = await initRes.json();
      const resultRes = await fetch(baseUrl + `${sp.endpoint}/${event_id}`, {
        headers: authHeaders,
      });

      const streamText = await resultRes.text();
      for (const line of streamText.split("\n")) {
        if (line.startsWith("data: ")) {
          try {
            const parsed = JSON.parse(line.slice(6));
            if (Array.isArray(parsed)) {
              for (const item of parsed) {
                let rawUrl = null;
                if (typeof item === "string" && (item.includes(".mp3") || item.includes(".wav") || item.startsWith("http") || item.startsWith("/"))) {
                  rawUrl = item;
                } else if (item && typeof item === "object") {
                  rawUrl = item.url || (item.path ? `/gradio_api/file=${item.path}` : null);
                }

                if (rawUrl) {
                  const fullUrl = rawUrl.startsWith("http") ? rawUrl : baseUrl + (rawUrl.startsWith("/") ? rawUrl : "/" + rawUrl);
                  const audioRes = await fetch(fullUrl, { headers: authHeaders });
                  if (audioRes.ok) {
                    return await audioRes.arrayBuffer();
                  }
                }
              }
            }
          } catch (_) {}
        }
      }
      lastDetail = `استجابة غير مكتملة من ${sp.host}: ${streamText.slice(0, 120)}`;
    } catch (e) {
      lastDetail = e.message;
    }
  }

  throw new Error(lastDetail);
}

export async function handleTextToSpeech(text, voiceName = "Charon", stylePrompt = "", envOrKey) {
  const hfToken = typeof envOrKey === "object" ? envOrKey?.HF_TOKEN : null;

  // 1. باقة أصوات Hugging Face Neural المباشرة
  if (voiceName && voiceName.startsWith("hf:")) {
    const cleanVoiceId = voiceName.replace("hf:", "");
    return await generateViaHuggingFace(text, cleanVoiceId, hfToken);
  }

  // 2. باقة أصوات Gemini AI
  const keys = typeof envOrKey === "string"
    ? [envOrKey]
    : [
        envOrKey?.GEMINI_API_KEY,
        envOrKey?.GEMINI_API_KEY_2,
        envOrKey?.GEMINI_API_KEY_3,
        envOrKey?.GEMINI_API_KEY_4,
        envOrKey?.GEMINI_API_KEY_5,
      ].filter(Boolean);

  const promptText = stylePrompt
    ? `أدِّ النص التالي بأسلوب (${stylePrompt}) وبمشاعر طبيعية حقيقية:\n${text}`
    : `اقرأ النص التالي بصوت بشري طبيعي معبر ودافئ:\n${text}`;

  let lastError = "لم يتم تكوين مفتاح Gemini";

  for (const apiKey of keys) {
    try {
      const protocol = "https://";
      const host = "generativelanguage." + "googleapis.com";
      const endpoint = protocol + host + "/v1beta/models/gemini-2.5-flash-preview-tts:generateContent?key=" + apiKey;

      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [{ parts: [{ text: promptText }] }],
          generationConfig: {
            responseModalities: ["AUDIO"],
            speechConfig: {
              voiceConfig: {
                prebuiltVoiceConfig: { voiceName: voiceName },
              },
            },
          },
        }),
      });

      if (res.ok) {
        const data = await res.json();
        const base64Audio = data?.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
        if (base64Audio) {
          const binaryStr = atob(base64Audio);
          const pcmBytes = new Uint8Array(binaryStr.length);
          for (let i = 0; i < binaryStr.length; i++) {
            pcmBytes[i] = binaryStr.charCodeAt(i);
          }
          return pcmToWav(pcmBytes.buffer, 24000);
        }
      } else {
        const errText = await res.text();
        lastError = `Gemini (${res.status}): ${errText}`;
        if (res.status !== 429) break;
      }
    } catch (e) {
      lastError = e.message;
    }
  }

  // 3. التبديل الاحتياطي التلقائي إلى Hugging Face عند انتهاء حصة Gemini
  const isFemale = voiceName === "Aoede" || voiceName === "Kore";
  const isEnglish = /^[A-Za-z0-9\s.,!?'"-]+$/.test(text.trim());
  const fallbackId = isEnglish
    ? (isFemale ? "en-US-EmmaNeural" : "en-US-AndrewNeural")
    : (isFemale ? "ar-SY-AmanyNeural" : "ar-SY-LaithNeural");

  try {
    return await generateViaHuggingFace(text, fallbackId, hfToken);
  } catch (_) {
    throw new Error(lastError);
  }
}

export function pcmToWav(pcmBytes, sampleRate = 24000) {
  const numChannels = 1;
  const bitsPerSample = 16;
  const byteRate = (sampleRate * numChannels * bitsPerSample) / 8;
  const blockAlign = (numChannels * bitsPerSample) / 8;
  const dataSize = pcmBytes.byteLength;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  const writeString = (offset, str) => {
    for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i));
  };

  writeString(0, "RIFF");
  view.setUint32(4, 36 + dataSize, true);
  writeString(8, "WAVE");
  writeString(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitsPerSample, true);
  writeString(36, "data");
  view.setUint32(40, dataSize, true);

  new Uint8Array(buffer, 44).set(new Uint8Array(pcmBytes));
  return buffer;
}
