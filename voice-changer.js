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
    throw new Error("مفتاح GEMINI_API_KEY غير موجود في إعدادات Cloudflare");
  }

  const protocol = "https://";
  const host = "generativelanguage." + "googleapis.com";
  const analyzeEndpoint = protocol + host + "/v1beta/models/gemini-2.5-flash:generateContent?key=" + geminiKey;

  const userAudioB64 = arrayBufferToBase64(audioBytes);
  const parts = [
    {
      inlineData: {
        mimeType: mimeType || "audio/webm",
        data: userAudioB64,
      },
    },
    {
      text: "استمع بدقة متناهية لهذا التسجيل الصوتي. استخرج الكلام المنطوق بالكامل مع وصف دقيق جداً لطريقة الأداء في كل جملة (هل المتحدث يهمس؟ يتنهد؟ يضحك؟ يتحدث بحماس أو حزن أو هدوء؟). أعد النتيجة كنص توجيهي واضح ليتم أداؤه بنفس المشاعر والهمسات والتنفس حرفياً دون زيادة أو نقصان.",
    },
  ];

  if (refAudioBytes) {
    const refB64 = arrayBufferToBase64(refAudioBytes);
    parts.unshift({
      inlineData: {
        mimeType: refMimeType || "audio/webm",
        data: refB64,
      },
    });
    parts[parts.length - 1].text =
      "الملف الصوتي الأول هو عينة الصوت المرجعي المطلوب تقليد خامته وأسلوبه، والملف الصوتي الثاني هو التسجيل المطلوب تحويله. استخرج كلام الملف الثاني مع وصف دقيق لخامة الصوت المرجعي وأسلوبه والهمسات والتنهيد في التسجيل الثاني لإعادة أدائه بنفس الروح تماماً.";
  }

  const analysisRes = await fetch(analyzeEndpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ contents: [{ parts }] }),
  });

  if (!analysisRes.ok) {
    const errText = await analysisRes.text();
    throw new Error(`خطأ في تحليل الصوت (${analysisRes.status}): ${errText}`);
  }

  const analysisData = await analysisRes.json();
  const performanceScript = analysisData?.candidates?.[0]?.content?.parts?.[0]?.text || "مرحباً بك";

  const finalStyle = styleInstruction
    ? `${styleInstruction} - مع الحفاظ التام على الهمسات والتنهيد ونبرة الأداء الأصلية`
    : "قم بأداء هذا النص بنفس المشاعر والهمسات والتنهيد وسرعة الكلام الموصوفة بدقة سينمائية";

  return await handleTextToSpeech(performanceScript, targetVoice, finalStyle, geminiKey);
}
