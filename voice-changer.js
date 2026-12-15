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
  geminiKey,
}) {
  if (!geminiKey) {
    throw new Error("مفتاح GEMINI_API_KEY غير موجود");
  }

  const p1 = "https://";
  const p2 = "generativelanguage." + "googleapis.com";
  const p3 = "/v1beta/models/";
  const modelName = "gemini-3.5-flash-lite";
  const p4 = ":generateContent?key=" + geminiKey;
  const analyzeEndpoint = p1 + p2 + p3 + modelName + p4;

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
      text: `استمع للتسجيل الصوتي بدقة وأعد النتيجة بصيغة JSON فقط بهذا الشكل الدقيق دون أي نص إضافي:
{"spoken_text": "الكلام المنطوق بالضبط كما قاله المتحدث", "emotion_style": "وصف قصير لنبرة الأداء مثل همس ناعم أو تنهيد أو ضحك خفيف"}`,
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
{"spoken_text": "كلام الملف الثاني بالضبط", "emotion_style": "وصف قصير يجمع بين خامة الصوت المرجعي ونبرة الملف الثاني من همس أو تنهيد"}`;
  }

  const analysisRes = await fetch(analyzeEndpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      contents: [{ parts }],
      generationConfig: { responseMimeType: "application/json" },
    }),
  });

  if (!analysisRes.ok) {
    const errText = await analysisRes.text();
    throw new Error(`فشل تحليل الصوت (${analysisRes.status}): ${errText}`);
  }

  const analysisData = await analysisRes.json();
  const rawJson = analysisData?.candidates?.[0]?.content?.parts?.[0]?.text || "{}";

  let parsed = { spoken_text: "مرحباً بك", emotion_style: "" };
  try {
    parsed = JSON.parse(rawJson);
  } catch (_) {
    parsed.spoken_text = rawJson;
  }

  const cleanText = parsed.spoken_text || "مرحباً بك";
  const combinedStyle = [styleInstruction, parsed.emotion_style].filter(Boolean).join(" - ");

  return await handleTextToSpeech(cleanText, targetVoice, combinedStyle, geminiKey);
}
