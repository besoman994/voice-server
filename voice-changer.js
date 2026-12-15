import { handleTextToSpeech } from "./tts.js";

function arrayBufferToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function cleanAudioMimeType(rawMime) {
  if (!rawMime) return "audio/mp4";
  const baseMime = rawMime.split(";")[0].trim().toLowerCase();
  if (baseMime.includes("m4a") || baseMime.includes("mp4")) return "audio/mp4";
  if (baseMime.includes("wav")) return "audio/wav";
  if (baseMime.includes("webm")) return "audio/webm";
  if (baseMime.includes("ogg")) return "audio/ogg";
  return "audio/mp3";
}

// استماع احتياطي مجاني عبر Hugging Face Whisper إذا انتهت حصة Gemini
async function transcribeWithHuggingFace(audioBytes, mimeType, hfToken) {
  if (!hfToken) throw new Error("لا يوجد مفتاح HF_TOKEN");
  const protocol = "https://";
  const endpoint = protocol + "router.huggingface." + "co/hf-inference/models/openai/whisper-large-v3-turbo";
  const res = await fetch(endpoint, {
    method: "POST",
    headers: {
      "Authorization": `Bearer ${hfToken}`,
      "Content-Type": cleanAudioMimeType(mimeType),
    },
    body: audioBytes,
  });
  if (!res.ok) throw new Error(`فشل Whisper (${res.status})`);
  const data = await res.json();
  return data.text || "مرحباً بك";
}

export async function handleVoiceTransform({
  audioBytes,
  mimeType,
  targetVoice = "Aoede",
  styleInstruction = "",
  env,
}) {
  const keys = [
    env?.GEMINI_API_KEY,
    env?.GEMINI_API_KEY_2,
    env?.GEMINI_API_KEY_3,
    env?.GEMINI_API_KEY_4,
    env?.GEMINI_API_KEY_5,
  ].filter(Boolean);

  const userAudioB64 = arrayBufferToBase64(audioBytes);
  const safeMime = cleanAudioMimeType(mimeType);

  const parts = [
    {
      inlineData: {
        mimeType: safeMime,
        data: userAudioB64,
      },
    },
    {
      text: `استمع للتسجيل الصوتي بدقة وأعد النتيجة بصيغة JSON فقط بهذا الشكل الدقيق:
{"spoken_text": "الكلام المنطوق بالضبط كما قاله المتحدث", "detected_tone": "صف نبرة المتحدث الحقيقية فقط مثل: نبرة طبيعية واضحة، أو صوت جهوري، أو همس، أو ضحك، أو حماس"}`,
    },
  ];

  let rawJson = null;
  let lastErr = "تعذر تحليل الصوت";

  for (const apiKey of keys) {
    const p1 = "https://";
    const p2 = "generativelanguage." + "googleapis.com";
    const p3 = "/v1beta/models/";
    const modelName = "gemini-3.5-flash-lite";
    const p4 = ":generateContent?key=" + apiKey;
    const analyzeEndpoint = p1 + p2 + p3 + modelName + p4;

    const analysisRes = await fetch(analyzeEndpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [{ parts }],
        generationConfig: { responseMimeType: "application/json" },
      }),
    });

    if (analysisRes.ok) {
      const analysisData = await analysisRes.json();
      rawJson = analysisData?.candidates?.[0]?.content?.parts?.[0]?.text || "{}";
      lastErr = null;
      break;
    } else {
      lastErr = await analysisRes.text();
      if (analysisRes.status !== 429) break;
    }
  }

  let cleanText = "مرحباً بك";
  let detectedTone = "نبرة طبيعية واضحة";

  if (rawJson) {
    try {
      const parsed = JSON.parse(rawJson);
      cleanText = parsed.spoken_text || cleanText;
      detectedTone = parsed.detected_tone || detectedTone;
    } catch (_) {
      cleanText = rawJson;
    }
  } else {
    // التبديل التلقائي إلى Whisper على Hugging Face عند انتهاء رصيد Gemini
    cleanText = await transcribeWithHuggingFace(audioBytes, mimeType, env?.HF_TOKEN);
  }

  const finalStyle = styleInstruction ? styleInstruction : detectedTone;
  return await handleTextToSpeech(cleanText, targetVoice, finalStyle, env);
}
