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

// استنساخ الصوت الفوري عبر ElevenLabs Instant Voice Cloning + Speech-to-Speech
async function cloneViaElevenLabs(sourceBytes, sourceMime, refBytes, refMime, elevenKeys) {
  if (!elevenKeys || elevenKeys.length === 0) {
    throw new Error("NO_ELEVENLABS_KEYS");
  }

  const cleanRefMime = cleanAudioMimeType(refMime);
  const refExt = cleanRefMime.includes("wav") ? "wav" : cleanRefMime.includes("webm") ? "webm" : "m4a";
  const cleanSrcMime = cleanAudioMimeType(sourceMime);
  const srcExt = cleanSrcMime.includes("wav") ? "wav" : cleanSrcMime.includes("webm") ? "webm" : "m4a";
  const baseApi = "https://" + "api.elevenlabs.io" + "/v1";

  let lastError = "فشل الاستنساخ عبر مفاتيح ElevenLabs";

  for (const apiKey of elevenKeys) {
    let createdVoiceId = null;
    try {
      // 1. إنشاء بصمة صوتية مؤقتة من العينة المرجعية
      const addForm = new FormData();
      addForm.append("name", `sylla_temp_${Date.now()}`);
      addForm.append("files", new Blob([refBytes], { type: cleanRefMime }), `ref.${refExt}`);

      const addRes = await fetch(`${baseApi}/voices/add`, {
        method: "POST",
        headers: { "xi-api-key": apiKey },
        body: addForm,
      });

      if (!addRes.ok) {
        const errText = await addRes.text();
        lastError = `ElevenLabs Clone Add (${addRes.status}): ${errText.slice(0, 120)}`;
        if (addRes.status === 401 || addRes.status === 402 || addRes.status === 429 || addRes.status === 400) {
          continue;
        }
        break;
      }

      const addData = await addRes.json();
      createdVoiceId = addData.voice_id;

      // 2. تحويل التسجيل الجديد إلى الصوت المستنسخ مباشرة
      const stsForm = new FormData();
      stsForm.append("audio", new Blob([sourceBytes], { type: cleanSrcMime }), `src.${srcExt}`);
      stsForm.append("model_id", "eleven_multilingual_sts_v2");
      stsForm.append(
        "voice_settings",
        JSON.stringify({
          stability: 0.45,
          similarity_boost: 0.90,
          style: 0.35,
          use_speaker_boost: true,
        })
      );

      const stsRes = await fetch(`${baseApi}/speech-to-speech/${createdVoiceId}`, {
        method: "POST",
        headers: {
          "xi-api-key": apiKey,
          "Accept": "audio/mpeg",
        },
        body: stsForm,
      });

      if (stsRes.ok) {
        return await stsRes.arrayBuffer();
      } else {
        const errText = await stsRes.text();
        lastError = `ElevenLabs Clone STS (${stsRes.status}): ${errText.slice(0, 120)}`;
      }
    } catch (e) {
      lastError = e.message;
    } finally {
      // 3. حذف البصمة المؤقتة فوراً لتفريغ خانات الحساب للمرات القادمة
      if (createdVoiceId) {
        try {
          await fetch(`${baseApi}/voices/${createdVoiceId}`, {
            method: "DELETE",
            headers: { "xi-api-key": apiKey },
          });
        } catch (_) {}
      }
    }
  }

  throw new Error(lastError);
}
// المحاولة الثانية: استنساخ البصمة الصوتية عبر Seed-VC على Hugging Face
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

// المحاولة الثالثة (الاحتياطية): تحليل خامة العينة المرجعية عبر Gemini
async function cloneWithGeminiProfile(sourceBytes, sourceMime, refBytes, refMime, env) {
  const keys = [
    env?.GEMINI_API_KEY,
    env?.GEMINI_API_KEY_2,
    env?.GEMINI_API_KEY_3,
    env?.GEMINI_API_KEY_4,
    env?.GEMINI_API_KEY_5,
  ].filter(Boolean);

  if (keys.length === 0) {
    throw new Error("لا يوجد أي مفتاح API متاح في إعدادات Cloudflare");
  }

  const refB64 = arrayBufferToBase64(refBytes);
  const srcB64 = arrayBufferToBase64(sourceBytes);

  const parts = [
    { inlineData: { mimeType: cleanAudioMimeType(refMime), data: refB64 } },
    { inlineData: { mimeType: cleanAudioMimeType(sourceMime), data: srcB64 } },
    {
      text: `الملف الصوتي الأول هو "العينة المرجعية" لشخص نريد تقليد صوته، والملف الصوتي الثاني هو "التسجيل الجديد" الذي نريد نطقه بصوت الشخص الأول.
حلل خامة صوت الشخص الأول واختر له أنسب صوت من القائمة التالية فقط:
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
    const p3 = "/v1beta/models/gemini-2.5-flash:generateContent?key=";
    const endpoint = p1 + p2 + p3 + apiKey;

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

  const elevenKeys = env?.ALL_ELEVEN_KEYS || [];

  // 1. الأولوية القصوى: الاستنساخ الحقيقي الفوري عبر ElevenLabs مع تدوير المفاتيح
  if (elevenKeys.length > 0) {
    try {
      return await cloneViaElevenLabs(sourceBytes, sourceMime, refBytes, refMime, elevenKeys);
    } catch (_) {}
  }

  // 2. المحاولة الثانية: Seed-VC على Hugging Face
  try {
    return await trySeedVCClone(sourceBytes, sourceMime, refBytes, refMime, env?.HF_TOKEN);
  } catch (_) {
    // 3. المحاولة الثالثة: تحليل البصمة الصوتية في Gemini كبديل طوارئ
    return await cloneWithGeminiProfile(sourceBytes, sourceMime, refBytes, refMime, env);
  }
}
