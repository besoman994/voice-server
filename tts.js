// توليد الصوت عبر محرك ElevenLabs مع التدوير التلقائي للمفاتيح
async function generateViaElevenLabs(text, voiceId, stylePrompt, elevenKeys) {
  if (!elevenKeys || elevenKeys.length === 0) {
    throw new Error("NO_ELEVENLABS_KEYS");
  }

  let stability = 0.45;
  let similarityBoost = 0.80;
  let styleValue = 0.25;

  if (stylePrompt.includes("همس")) {
    stability = 0.30;
    styleValue = 0.55;
  } else if (stylePrompt.includes("حماس")) {
    stability = 0.35;
    styleValue = 0.70;
  } else if (stylePrompt.includes("درامية")) {
    stability = 0.32;
    styleValue = 0.65;
  } else if (stylePrompt.includes("عفوية")) {
    stability = 0.40;
    styleValue = 0.45;
  }

  let lastError = "فشلت جميع مفاتيح ElevenLabs";

  for (const apiKey of elevenKeys) {
    try {
      const protocol = "https://";
      const host = "api.elevenlabs.io";
      const endpoint = `${protocol}${host}/v1/text-to-speech/${voiceId}`;

      const res = await fetch(endpoint, {
        method: "POST",
        headers: {
          "xi-api-key": apiKey,
          "Content-Type": "application/json",
          "Accept": "audio/mpeg",
        },
        body: JSON.stringify({
          text,
          model_id: "eleven_multilingual_v2",
          voice_settings: {
            stability,
            similarity_boost: similarityBoost,
            style: styleValue,
            use_speaker_boost: true,
          },
        }),
      });

      if (res.ok) {
        return await res.arrayBuffer();
      } else {
        const errText = await res.text();
        lastError = `ElevenLabs (${res.status}): ${errText.slice(0, 120)}`;
        if (res.status === 401 || res.status === 402 || res.status === 429 || res.status === 400) {
          continue;
        }
        break;
      }
    } catch (e) {
      lastError = e.message;
    }
  }

  throw new Error(lastError);
}
// توليد الصوت عبر محرك Hugging Face Neural (Microsoft Neural Voices)
async function generateViaHuggingFace(text, neuralVoiceId, hfToken) {
  const authHeaders = hfToken ? { "Authorization": `Bearer ${hfToken}` } : {};
  const shortId = (neuralVoiceId || "ar-SY-AmanyNeural").trim();
  const baseUrl = "https://" + "innoai-" + "edge-tts-text-to-speech." + "hf.space";

  let endpoint = "/gradio_api/call/tts_interface";
  try {
    const cfgRes = await fetch(baseUrl + "/config", { headers: authHeaders });
    if (cfgRes.ok) {
      const cfg = await cfgRes.json();
      const dep = (cfg.dependencies || []).find(
        (d) => d.api_name && (d.api_name.includes("tts") || d.api_name.includes("predict"))
      );
      if (dep && dep.api_name) {
        endpoint = `/gradio_api/call/${dep.api_name.replace(/^\//, "")}`;
      }
    }
  } catch (_) {}

  const fullNames = {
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

  const candidates = [shortId, fullNames[shortId]].filter(Boolean);

  for (const candidateVoice of candidates) {
    const initRes = await fetch(baseUrl + endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...authHeaders },
      body: JSON.stringify({ data: [text, candidateVoice, 0, 0] }),
    });

    if (!initRes.ok) continue;

    const { event_id } = await initRes.json();
    const resultRes = await fetch(baseUrl + `${endpoint}/${event_id}`, {
      headers: authHeaders,
    });

    const streamText = await resultRes.text();
    if (streamText.includes("event: error")) continue;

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
  }

  throw new Error("HF_UNAVAILABLE");
}

function splitTextIntoChunks(text, maxLen = 350) {
  if (text.length <= maxLen) return [text];
  const sentences = text.split(/(?<=[.!?،؟\n])\s+/);
  const chunks = [];
  let current = "";
  for (const s of sentences) {
    if ((current + " " + s).trim().length <= maxLen) {
      current = (current + " " + s).trim();
    } else {
      if (current) chunks.push(current);
      current = s.trim();
    }
  }
  if (current) chunks.push(current);
  return chunks.length > 0 ? chunks : [text];
}

function concatUint8Arrays(arrays) {
  const totalLength = arrays.reduce((sum, arr) => sum + arr.length, 0);
  const result = new Uint8Array(totalLength);
  let offset = 0;
  for (const arr of arrays) {
    result.set(arr, offset);
    offset += arr.length;
  }
  return result;
}
async function generateSingleChunkGemini(chunkText, geminiVoice, stylePrompt, keys, startIndex = 0) {
  const promptText = stylePrompt
    ? `تقمّص دور إنسان حقيقي يتحدث بعفوية وواقعية تامة (وليس قارئاً آلياً)، وأدِّ النص التالي بأسلوب (${stylePrompt}) مع تنفس طبيعي وتوقفات واقعية ومشاعر صادقة:\n${chunkText}`
    : `تحدث كإنسان حقيقي بعفوية ودفء ووضوح تام دون أي طابع آلي:\n${chunkText}`;

  let lastError = "لم يتم تكوين مفتاح Gemini";

  const rotatedKeys = [
    ...keys.slice(startIndex % keys.length),
    ...keys.slice(0, startIndex % keys.length),
  ];

  for (const apiKey of rotatedKeys) {
    try {
      const protocol = "https://";
      const host = "generativelanguage." + "googleapis.com";
      const endpoint = protocol + host + "/v1beta/models/gemini-2.5-flash-preview-tts:generateContent?key=" + apiKey;

      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 20000);

      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({
          contents: [{ parts: [{ text: promptText }] }],
          generationConfig: {
            responseModalities: ["AUDIO"],
            speechConfig: {
              voiceConfig: {
                prebuiltVoiceConfig: { voiceName: geminiVoice },
              },
            },
          },
        }),
      });

      clearTimeout(timeoutId);

      if (res.ok) {
        const data = await res.json();
        const base64Audio = data?.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
        if (base64Audio) {
          const binaryStr = atob(base64Audio);
          const pcmBytes = new Uint8Array(binaryStr.length);
          for (let i = 0; i < binaryStr.length; i++) {
            pcmBytes[i] = binaryStr.charCodeAt(i);
          }
          return pcmBytes;
        }
      } else {
        const errText = await res.text();
        lastError = `Gemini (${res.status}): ${errText.slice(0, 120)}`;
        if (res.status !== 429 && res.status !== 524 && res.status !== 503) break;
      }
    } catch (e) {
      lastError = e.name === "AbortError" ? "انتهت مهلة المفتاح، جاري المحاولة بمفتاح آخر" : e.message;
    }
  }

  throw new Error(lastError);
}

async function generateViaGemini(text, geminiVoice, stylePrompt, keys) {
  const chunks = splitTextIntoChunks(text, 350);
  const pcmParts = await Promise.all(
    chunks.map((chunk, idx) => generateSingleChunkGemini(chunk, geminiVoice, stylePrompt, keys, idx))
  );

  const combinedPcm = concatUint8Arrays(pcmParts);
  return pcmToWav(combinedPcm.buffer, 24000);
}

export async function handleTextToSpeech(text, voiceName = "el:21m00Tcm4TlvDq8ikWAM", stylePrompt = "", envOrKey) {
  const hfToken = typeof envOrKey === "object" ? envOrKey?.HF_TOKEN : null;
  const elevenKeys = typeof envOrKey === "object" ? (envOrKey?.ALL_ELEVEN_KEYS || []) : [];
  const keys = typeof envOrKey === "string"
    ? [envOrKey]
    : [
        envOrKey?.GEMINI_API_KEY,
        envOrKey?.GEMINI_API_KEY_2,
        envOrKey?.GEMINI_API_KEY_3,
        envOrKey?.GEMINI_API_KEY_4,
        envOrKey?.GEMINI_API_KEY_5,
      ].filter(Boolean);

  if (voiceName && voiceName.startsWith("el:")) {
    const elevenVoiceId = voiceName.replace("el:", "").trim();
    try {
      return await generateViaElevenLabs(text, elevenVoiceId, stylePrompt, elevenKeys);
    } catch (elErr) {
      if (keys.length > 0) {
        const femaleIds = ["21m00Tcm4TlvDq8ikWAM", "EXAVITQu4vr4xnSDxMaL", "MF3mGyEYCl7XYWbV9V6O", "AZnzlk1XvdvUeBnXmlld", "ThT5KcBeYPX3keUQqHPh"];
        const fallbackGemini = femaleIds.includes(elevenVoiceId) ? "Kore" : "Charon";
        return await generateViaGemini(text, fallbackGemini, stylePrompt, keys);
      }
      throw elErr;
    }
  }

  if (voiceName && voiceName.startsWith("hf:")) {
    const cleanVoiceId = voiceName.replace("hf:", "");
    const isFemale = cleanVoiceId.includes("Amany") || cleanVoiceId.includes("Salma") || cleanVoiceId.includes("Zariyah") || cleanVoiceId.includes("Emma");
    const fastGeminiVoice = isFemale ? "Kore" : "Charon";
    return await generateViaGemini(text, fastGeminiVoice, stylePrompt, keys);
  }

  try {
    return await generateViaGemini(text, voiceName, stylePrompt, keys);
  } catch (geminiErr) {
    const isFemale = voiceName === "Aoede" || voiceName === "Kore";
    const isEnglish = /^[A-Za-z0-9\s.,!?'"-]+$/.test(text.trim());
    const fallbackId = isEnglish
      ? (isFemale ? "en-US-EmmaNeural" : "en-US-AndrewNeural")
      : (isFemale ? "ar-SY-AmanyNeural" : "ar-SY-LaithNeural");

    try {
      return await generateViaHuggingFace(text, fallbackId, hfToken);
    } catch (_) {
      throw geminiErr;
    }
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
