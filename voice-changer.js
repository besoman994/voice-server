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

// محرك استنساخ البصمة الصوتية الحقيقية من العينة المرجعية (Seed-VC)
async function cloneWithSeedVC(sourceBytes, sourceMime, refBytes, refMime, hfToken) {
  const protocol = "https://";
  const spaceHost = "plachta-" + "seed-vc." + "hf.space";
  const baseUrl = protocol + spaceHost;
  const authHeaders = hfToken ? { "Authorization": `Bearer ${hfToken}` } : {};

  // اكتشاف اسم دالة الاستنساخ الحقيقية من إعدادات المساحة
  let apiEndpoint = "/gradio_api/call/predict";
  try {
    const cfgRes = await fetch(baseUrl + "/config", { headers: authHeaders });
    if (cfgRes.ok) {
      const cfg = await cfgRes.json();
      const dep = (cfg.dependencies || []).find(
        (d) => d.api_name && (d.api_name.includes("vc") || d.api_name.includes("predict") || d.api_name.includes("infer"))
      );
      if (dep && dep.api_name) {
        apiEndpoint = `/gradio_api/call/${dep.api_name.replace(/^\//, "")}`;
      }
    }
  } catch (_) {}

  const uploadFile = async (bytes, mime, filename) => {
    const fd = new FormData();
    fd.append("files", new Blob([bytes], { type: mime }), filename);
    const upRes = await fetch(baseUrl + "/gradio_api/upload", {
      method: "POST",
      headers: authHeaders,
      body: fd,
    });
    if (!upRes.ok) {
      throw new Error(`فشل رفع الملف الصوتي إلى محرك الاستنساخ (${upRes.status})`);
    }
    const paths = await upRes.json();
    return { path: paths[0], orig_name: filename, meta: { _type: "gradio.FileData" } };
  };

  const srcFile = await uploadFile(sourceBytes, sourceMime, "source.wav");
  const refFile = await uploadFile(refBytes, refMime, "reference.wav");

  const initRes = await fetch(baseUrl + apiEndpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...authHeaders },
    body: JSON.stringify({
      data: [
        srcFile,
        refFile,
        25,    // خطوات الجودة
        1.0,   // طول المقطع
        0.7,   // قوة مطابقة البصمة الصوتية
        0,     // بدون تغيير طبقة
        true,  // الحفاظ على المشاعر والهمسات
        true   // ضبط التردد تلقائياً
      ],
    }),
  });

  if (!initRes.ok) {
    const errText = await initRes.text();
    throw new Error(`محرك الاستنساخ غير جاهز (${initRes.status}): ${errText.slice(0, 120)}`);
  }

  const { event_id } = await initRes.json();
  const resultRes = await fetch(baseUrl + `${apiEndpoint}/${event_id}`, {
    headers: authHeaders,
  });

  const streamText = await resultRes.text();
  for (const line of streamText.split("\n")) {
    if (line.startsWith("data: ")) {
      try {
        const parsed = JSON.parse(line.slice(6));
        if (Array.isArray(parsed) && parsed.length > 0) {
          const outItem = parsed[parsed.length - 1] || parsed[0];
          let audioUrl = typeof outItem === "string" ? outItem : outItem?.url;
          if (audioUrl) {
            if (audioUrl.startsWith("/")) audioUrl = baseUrl + audioUrl;
            const finalAudio = await fetch(audioUrl, { headers: authHeaders });
            if (finalAudio.ok) return await finalAudio.arrayBuffer();
          }
        }
      } catch (_) {}
    }
  }

  throw new Error(`رد محرك الاستنساخ (${apiEndpoint}): ${streamText.slice(0, 180)}`);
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
  const safeMime = cleanAudioMimeType(mimeType);

  if (refAudioBytes && refAudioBytes.byteLength >= 500) {
    const safeRefMime = cleanAudioMimeType(refMimeType);
    return await cloneWithSeedVC(audioBytes, safeMime, refAudioBytes, safeRefMime, env?.HF_TOKEN);
  }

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

  const userAudioB64 = arrayBufferToBase64(audioBytes);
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
  const finalStyle = styleInstruction ? styleInstruction : parsed.detected_tone;

  return await handleTextToSpeech(cleanText, targetVoice, finalStyle, env);
}
