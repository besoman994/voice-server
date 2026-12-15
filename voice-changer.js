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
  targetVoice = "Aoede",
  styleInstruction = "",
  refAudioBytes = null,
  refMimeType = null,
  env,
}) {
  const keys = [env?.GEMINI_API_KEY, env?.GEMINI_API_KEY_2, env?.GEMINI_API_KEY_3].filter(Boolean);
  if (keys.length === 0) {
    throw new Error("لا يوجد أي مفتاح GEMINI_API_KEY في إعدادات Cloudflare");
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
      text: `استمع للتسجيل الصوتي بدقة وأعد النتيجة بصيغة JSON فقط بهذا الشكل الدقيق:
{"spoken_text": "الكلام المنطوق بالضبط كما قاله المتحدث", "detected_tone": "صف نبرة المتحدث الحقيقية فقط مثل: نبرة طبيعية واضحة، أو صوت جهوري، أو همس، أو ضحك، أو حماس - لا تكتب همس إلا إذا كان المتحدث يهمس فعلاً"}`,
    },
  ];

  if (refAudioBytes && refAudioBytes.byteLength >= 500) {
    const refB64 = arrayBufferToBase64(refAudioBytes);
    const safeRefMime = cleanAudioMimeType(refMimeType);
    parts.unshift({
      inlineData: {
        mimeType: safeRefMime,
        data: refB64,
      },
    });
    parts[parts.length - 1].text = `الملف الصوتي الأول هو الصوت المرجعي، والثاني هو التسجيل المطلوب تحويله. أعد النتيجة بصيغة JSON فقط بهذا الشكل:
{"spoken_text": "كلام الملف الثاني بالضبط", "detected_tone": "صف أسلوب الصوت المرجعي مع نبرة الملف الثاني الحقيقية دون افتراض الهمس إلا إذا كان موجوداً فعلاً"}`;
  }

  let rawJson = "{}";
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

  if (lastErr) {
    throw new Error(`فشل تحليل الصوت: ${lastErr}`);
  }

  let parsed = { spoken_text: "مرحباً بك", detected_tone: "نبرة طبيعية واضحة" };
  try {
    parsed = JSON.parse(rawJson);
  } catch (_) {
    parsed.spoken_text = rawJson;
  }

  const cleanText = parsed.spoken_text || "مرحباً بك";
  // إذا اختار المستخدم أسلوباً محدداً من القائمة نطبقه هو، وإلا نلتزم بنبرته الحقيقية المكتشفة
  const finalStyle = styleInstruction ? styleInstruction : parsed.detected_tone;

  return await handleTextToSpeech(cleanText, targetVoice, finalStyle, env);
}
