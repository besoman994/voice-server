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

export async function handleVoiceTransform({
  audioBytes,
  mimeType,
  targetVoice = "Kore",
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

  if (keys.length === 0) {
    throw new Error("لا يوجد أي مفتاح GEMINI_API_KEY في إعدادات Cloudflare");
  }

  // توجيه أصوات Hugging Face إلى أقرب صوت بشري واضح وغير همّاس في Gemini
  let finalVoice = targetVoice;
  if (targetVoice && targetVoice.startsWith("hf:")) {
    const isFemale =
      targetVoice.includes("Amany") ||
      targetVoice.includes("Salma") ||
      targetVoice.includes("Zariyah") ||
      targetVoice.includes("Emma");
    finalVoice = isFemale ? "Kore" : "Charon";
  }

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
      text: `استمع للتسجيل الصوتي بدقة وأعد النتيجة بصيغة JSON فقط بهذا الشكل:
{"spoken_text": "اكتب الكلام المنطوق بالضبط وبنفس اللهجة دون تقطيع أو تغيير", "detected_tone": "صف سرعة المتحدث ونبرته مثل: نطق متصل وسريع وواضح جداً، أو نبرة حماسية قوية، أو حديث طبيعي متدفق"}`,
    },
  ];

  let rawJson = "{}";
  let lastErr = "تعذر تحليل الصوت";

  for (const apiKey of keys) {
    const p1 = "https://";
    const p2 = "generativelanguage." + "googleapis.com";
    const p3 = "/v1beta/models/gemini-3.5-flash-lite:generateContent?key=";
    const analyzeEndpoint = p1 + p2 + p3 + apiKey;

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

  if (lastErr) {
    throw new Error(`فشل تحليل الصوت: ${lastErr}`);
  }

  let parsed = { spoken_text: "مرحباً بك", detected_tone: "نطق متصل وواضح وطبيعي" };
  try {
    parsed = JSON.parse(rawJson);
  } catch (_) {
    parsed.spoken_text = rawJson;
  }

  const cleanText = parsed.spoken_text || "مرحباً بك";
  const finalStyle = styleInstruction
    ? styleInstruction
    : `${parsed.detected_tone}، بصوت واضح متصل وسلس بدون همس أو تبطيء`;

  return await handleTextToSpeech(cleanText, finalVoice, finalStyle, env);
}
