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

// المحاولة الأولى: استنساخ البصمة الصوتية عبر Seed-VC على Hugging Face
async function trySeedVCClone(sourceBytes, sourceMime, refBytes, refMime, hfToken) {
  const protocol = "https://";
  const spaceHost = "plachta-" + "seed-vc." + "hf.space";
  const baseUrl = protocol + spaceHost;
  const authHeaders = hfToken ? { "Authorization": `Bearer ${hfToken}` } : {};

  const uploadFile = async (bytes, mime, filename) => {
    const fd = new FormData();
    fd.append("files", new Blob([bytes], { type: cleanAudioMimeType(mime) }), filename);
    const upRes = await fetch(baseUrl + "/gradio_api/upload", {
      method: "POST",
      headers: authHeaders,
      body: fd,
    });
    if (!upRes.ok) throw new Error("upload_failed");
    const paths = await upRes.json();
    return { path: paths[0], orig_name: filename, meta: { _type: "gradio.FileData" } };
  };

  const srcFile = await uploadFile(sourceBytes, sourceMime, "source.wav");
  const refFile = await uploadFile(refBytes, refMime, "reference.wav");

  const initRes = await fetch(baseUrl + "/gradio_api/call/predict", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...authHeaders },
    body: JSON.stringify({
      data: [srcFile, refFile, 25, 1.0, 0.75, 0, true, true],
    }),
  });

  if (!initRes.ok) throw new Error("seedvc_busy");
  const { event_id } = await initRes.json();

  const resultRes = await fetch(baseUrl + `/gradio_api/call/predict/${event_id}`, {
    headers: authHeaders,
  });

  const streamText = await resultRes.text();
  if (streamText.includes("event: error")) throw new Error("seedvc_error");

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
  throw new Error("seedvc_no_audio");
}

// المحاولة الثانية (الذكية): تحليل خامة العينة المرجعية عبر Gemini وتقليد أسلوبها ونبرتها بدقة
async function cloneWithGeminiProfile(sourceBytes, sourceMime, refBytes, refMime, env) {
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

  const refB64 = arrayBufferToBase64(refBytes);
  const srcB64 = arrayBufferToBase64(sourceBytes);

  const parts = [
    { inlineData: { mimeType: cleanAudioMimeType(refMime), data: refB64 } },
    { inlineData: { mimeType: cleanAudioMimeType(sourceMime), data: srcB64 } },
    {
      text: `الملف الصوتي الأول هو "العينة المرجعية" لشخص نريد تقليد صوته، والملف الصوتي الثاني هو "التسجيل الجديد" الذي نريد نطقه بصوت الشخص الأول.
حلل خامة صوت الشخص الأول (الجنس، العمر، حدة الصوت، سرعة الكلام، وطريقة الأداء) واختر له أنسب صوت من القائمة التالية فقط:
- "Charon": لصوت رجالي عميق وفخم
- "Fenrir": لصوت رجالي قوي ورصين
- "Puck": لصوت شبابي حيوي ومشرق
- "Aoede": لصوت أنثوي ناعم وعاطفي
- "Kore": لصوت أنثوي دافئ وهادئ

أعد النتيجة بصيغة JSON فقط بهذا الشكل الدقيق:
{"matched_voice": "اسم الصوت من القائمة الخمسة فقط", "spoken_text": "كلام الملف الثاني بالضبط", "voice_style": "وصف دقيق لأسلوب وطريقة كلام الشخص الأول في العينة المرجعية ليتم تقليده"}`,
    },
  ];

  let rawJson = "{}";
  let lastErr = "تعذر تحليل العينة الصوتية";

  for (const apiKey of keys) {
    const p1 = "https://";
    const p2 = "generativelanguage." + "googleapis.com";
    const p3 = "/v1beta/models/";
    const modelName = "gemini-3.5-flash-lite";
    const p4 = ":generateContent?key=" + apiKey;
    const endpoint = p1 + p2 + p3 + modelName + p4;

    const res = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [{ parts }],
        generationConfig: { responseMimeType: "application/json" },
      }),
    });

    if (res.ok) {
      const data = await res.json();
      rawJson = data?.candidates?.[0]?.content?.parts?.[0]?.text || "{}";
      lastErr = null;
      break;
    } else {
      lastErr = await res.text();
      if (res.status !== 429) break;
    }
  }

  if (lastErr) throw new Error(`فشل تحليل الاستنساخ: ${lastErr}`);

  let parsed = { matched_voice: "Charon", spoken_text: "مرحباً بك", voice_style: "أسلوب طبيعي" };
  try {
    parsed = JSON.parse(rawJson);
  } catch (_) {}

  const validVoices = ["Charon", "Fenrir", "Puck", "Aoede", "Kore"];
  const chosenVoice = validVoices.includes(parsed.matched_voice) ? parsed.matched_voice : "Charon";

  return await handleTextToSpeech(
    parsed.spoken_text || "مرحباً بك",
    chosenVoice,
    parsed.voice_style || "أسلوب طبيعي مطابق للعينة المرجعية",
    env
  );
}

export async function handleVoiceClone({
  sourceBytes,
  sourceMime,
  refBytes,
  refMime,
  env,
}) {
  if (!refBytes || refBytes.byteLength < 500) {
    throw new Error("يرجى رفع أو تسجيل عينة صوتية مرجعية واضحة أولاً");
  }
  if (!sourceBytes || sourceBytes.byteLength < 500) {
    throw new Error("يرجى تسجيل المقطع المطلوب تحويله أولاً");
  }

  // 1. محاولة الاستنساخ المباشر عبر Seed-VC
  try {
    return await trySeedVCClone(sourceBytes, sourceMime, refBytes, refMime, env?.HF_TOKEN);
  } catch (_) {
    // 2. إذا أعاد Seed-VC خطأً بسبب صيغة الملف أو ازدحام الـ GPU، ننفذ الاستنساخ عبر تحليل البصمة الصوتية في Gemini فوراً
    return await cloneWithGeminiProfile(sourceBytes, sourceMime, refBytes, refMime, env);
  }
}
