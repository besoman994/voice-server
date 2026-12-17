import { adaptReactionsForElevenLabs, getElevenLabsEmotionSettings } from "./tts.js";

// استنساخ الصوت الفعلي عبر ElevenLabs Instant Voice Cloning + بديل Zero-Shot متعدد اللغات يدعم العربية
export async function handleVoiceClone({ sourceBytes, sourceMime, refBytes, refMime, textToSpeak, env }) {
  if (!refBytes || refBytes.byteLength === 0) {
    throw new Error("العينة الصوتية المرجعية فارغة.");
  }

  const elevenKeys = env?.ALL_ELEVEN_KEYS || [
    ...(env?.ELEVENLABS_API_KEYS ? env.ELEVENLABS_API_KEYS.split(",") : []),
    env?.ELEVENLABS_API_KEY,
    env?.ELEVENLABS_API_KEY_2,
    env?.ELEVENLABS_API_KEY_3,
  ].map((k) => k && k.trim()).filter(Boolean);

  const hfToken = env?.HF_TOKEN || null;

  const cleanRefMime = (refMime || "audio/webm").split(";")[0].trim() || "audio/webm";
  const refExt = extFromMime(cleanRefMime);
  const cleanSourceMime = (sourceMime || "audio/webm").split(";")[0].trim() || "audio/webm";
  const sourceExt = extFromMime(cleanSourceMime);

  let lastElevenErr = "";

  for (const apiKey of elevenKeys) {
    let createdVoiceId = null;
    try {
      const addForm = new FormData();
      addForm.append("name", `SyllaClone_${Date.now()}`);
      addForm.append("description", "Temporary instant voice clone");
      addForm.append("remove_background_noise", "true");
      addForm.append(
        "files",
        new Blob([refBytes], { type: cleanRefMime }),
        `reference_sample.${refExt}`
      );

      const addRes = await fetch("https://api.elevenlabs.io/v1/voices/add", {
        method: "POST",
        headers: { "xi-api-key": apiKey },
        body: addForm,
      });

      if (!addRes.ok) {
        const errBody = await addRes.text().catch(() => "");
        lastElevenErr = `(${addRes.status}) ${errBody}`.trim();
        continue;
      }

      const addData = await addRes.json();
      createdVoiceId = addData.voice_id;
      if (!createdVoiceId) {
        continue;
      }

      if (textToSpeak && textToSpeak.trim()) {
        const ttsRes = await fetch(
          `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(createdVoiceId)}`,
          {
            method: "POST",
            headers: {
              "xi-api-key": apiKey,
              "Content-Type": "application/json",
              "Accept": "audio/mpeg",
            },
            body: JSON.stringify({
              text: adaptReactionsForElevenLabs(textToSpeak),
              model_id: "eleven_multilingual_v2",
              voice_settings: {
                ...getElevenLabsEmotionSettings("", textToSpeak),
                similarity_boost: 0.92,
              },
            }),
          }
        );

        if (ttsRes.ok) {
          return await ttsRes.arrayBuffer();
        }
        lastElevenErr = `خطأ التوليد (${ttsRes.status})`;
      } else if (sourceBytes && sourceBytes.byteLength > 0) {
        const stsForm = new FormData();
        stsForm.append(
          "audio",
          new Blob([sourceBytes], { type: cleanSourceMime }),
          `source.${sourceExt}`
        );
        stsForm.append("model_id", "eleven_multilingual_sts_v2");
        stsForm.append("remove_background_noise", "true");
        stsForm.append(
          "voice_settings",
          JSON.stringify({ stability: 0.45, similarity_boost: 0.92, use_speaker_boost: true })
        );

        const stsRes = await fetch(
          `https://api.elevenlabs.io/v1/speech-to-speech/${encodeURIComponent(createdVoiceId)}`,
          {
            method: "POST",
            headers: { "xi-api-key": apiKey, "Accept": "audio/mpeg" },
            body: stsForm,
          }
        );

        if (stsRes.ok) {
          return await stsRes.arrayBuffer();
        }
        lastElevenErr = `خطأ التحويل (${stsRes.status})`;
      }
    } catch (e) {
      lastElevenErr = e.message;
    } finally {
      if (createdVoiceId) {
        try {
          await fetch(`https://api.elevenlabs.io/v1/voices/${encodeURIComponent(createdVoiceId)}`, {
            method: "DELETE",
            headers: { "xi-api-key": apiKey },
          });
        } catch (_) {}
      }
    }
  }

  const finalText = adaptReactionsForElevenLabs(textToSpeak || "");
  if (!finalText) {
    throw new Error(
      `لاستنساخ الصوت مجاناً بدون باقة ElevenLabs مدفوعة، يرجى كتابة النص المراد نطقه بالصوت المستنسخ.${
        lastElevenErr ? ` (تفاصيل ElevenLabs: ${lastElevenErr})` : ""
      }`
    );
  }

  return await cloneViaHuggingFaceZeroShot(refBytes, cleanRefMime, refExt, finalText, hfToken);
}

async function discoverGradioEndpoint(spaceUrl, authHeaders) {
  try {
    const infoRes = await fetch(`${spaceUrl}/gradio_api/info`, { headers: authHeaders });
    if (!infoRes.ok) return null;
    const info = await infoRes.json().catch(() => null);
    const named = info?.named_endpoints;
    if (!named || typeof named !== "object") return null;

    const entries = Object.entries(named);
    const isTtsEndpoint = ([, def]) => {
      const params = Array.isArray(def?.parameters) ? def.parameters : [];
      const hasFile = params.some((p) =>
        /audio|file|blob/i.test(String(p?.component || p?.type?.type || p?.parameter_name || ""))
      );
      const hasText = params.some((p) =>
        /text|str/i.test(String(p?.component || p?.type?.type || p?.parameter_name || ""))
      );
      return hasFile && hasText;
    };

    // الأولوية للدالة التي اسمها يدل على التوليد وليس تغيير اللغة أو الأمثلة
    const match =
      entries.find(([name, def]) => /generate|tts|synth|infer|predict/i.test(name) && isTtsEndpoint([name, def])) ||
      entries.find(isTtsEndpoint) ||
      entries[0];

    if (!match) return null;
    return {
      apiName: match[0].replace(/^\//, ""),
      parameters: Array.isArray(match[1]?.parameters) ? match[1].parameters : [],
    };
  } catch {
    return null;
  }
}

function pickLanguageOption(param, isArabic) {
  const choices = Array.isArray(param?.type?.enum) ? param.type.enum : [];
  const targetCode = isArabic ? "ar" : "en";
  const targetWord = isArabic ? "arabic" : "english";

  if (choices.length > 0) {
    const exact = choices.find((c) => String(c).toLowerCase() === targetCode);
    if (exact) return exact;
    const byWord = choices.find((c) => String(c).toLowerCase().includes(targetWord));
    if (byWord) return byWord;
    const byPrefix = choices.find((c) => String(c).toLowerCase().startsWith(targetCode));
    if (byPrefix) return byPrefix;
  }
  return targetCode;
}

async function cloneViaHuggingFaceZeroShot(refBytes, refMime, refExt, textToSpeak, hfToken) {
  const authHeaders = hfToken ? { "Authorization": `Bearer ${hfToken}` } : {};
  const spaceUrl = "https://resembleai-chatterbox-multilingual-tts.hf.space";
  const fileName = `ref_voice.${refExt}`;
  const isArabic = /[\u0600-\u06FF]/.test(textToSpeak);

  const uploadForm = new FormData();
  uploadForm.append("files", new Blob([refBytes], { type: refMime }), fileName);

  const upRes = await fetch(`${spaceUrl}/gradio_api/upload`, {
    method: "POST",
    headers: authHeaders,
    body: uploadForm,
  });

  if (!upRes.ok) {
    const upErr = await upRes.text().catch(() => "");
    throw new Error(
      `سيرفر الاستنساخ متعدد اللغات مشغول حالياً (${upRes.status}) ${upErr ? `- ${upErr}` : ""}`
    );
  }

  const uploadedPaths = await upRes.json().catch(() => []);
  const firstItem = Array.isArray(uploadedPaths) ? uploadedPaths[0] : null;
  const serverFilePath = typeof firstItem === "string" ? firstItem : firstItem?.path || null;

  if (!serverFilePath) {
    throw new Error("تعذر رفع العينة الصوتية لسيرفر الاستنساخ.");
  }

  const fileDataObj = {
    path: serverFilePath,
    orig_name: fileName,
    mime_type: refMime,
    meta: { _type: "gradio.FileData" },
  };

  const discovered = await discoverGradioEndpoint(spaceUrl, authHeaders);
  const apiName = discovered?.apiName || "generate_tts_audio";
  let payloadData;

  if (discovered && discovered.parameters.length > 0) {
    let textSet = false;
    let audioSet = false;
    let langSet = false;
    payloadData = discovered.parameters.map((p) => {
      const comp = String(p?.component || "").toLowerCase();
      const name = String(p?.parameter_name || p?.label || "").toLowerCase();
      const type = String(p?.type?.type || "").toLowerCase();

      if (!audioSet && (comp.includes("audio") || comp.includes("file") || name.includes("audio") || name.includes("ref") || name.includes("prompt"))) {
        audioSet = true;
        return fileDataObj;
      }
      if (!langSet && (name.includes("lang") || comp.includes("dropdown"))) {
        langSet = true;
        return pickLanguageOption(p, isArabic);
      }
      if (!textSet && (comp.includes("text") || comp.includes("textbox") || type === "string" || name.includes("text"))) {
        textSet = true;
        return textToSpeak;
      }
      return p?.parameter_has_default ? p.parameter_default : null;
    });

    if (!textSet || !audioSet) {
      const paramNames = discovered.parameters.map((p) => `${p?.parameter_name || p?.label}(${p?.component})`).join(", ");
      throw new Error(`تعذر مطابقة مدخلات الاستنساخ على الدالة (${apiName}): [${paramNames}]`);
    }
  } else {
    payloadData = [textToSpeak, isArabic ? "ar" : "en", fileDataObj, 0.5, 0.8, 0, 0.5];
  }

  const initRes = await fetch(`${spaceUrl}/gradio_api/call/${apiName}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...authHeaders },
    body: JSON.stringify({ data: payloadData }),
  });

  if (!initRes.ok) {
    const initErr = await initRes.text().catch(() => "");
    throw new Error(
      `تعذر بدء معالجة الاستنساخ الصوتي على السيرفر (${initRes.status}): ${initErr || "السيرفر المجاني متوقف أو تغيرت إعداداته"}`
    );
  }

  const initData = await initRes.json().catch(() => ({}));
  const event_id = initData?.event_id;
  if (!event_id) {
    throw new Error("لم يستجب سيرفر الاستنساخ المجاني برقم جلسة صالح.");
  }

  const resultRes = await fetch(`${spaceUrl}/gradio_api/call/${apiName}/${event_id}`, {
    headers: authHeaders,
  });

  if (!resultRes.ok) {
    const resErr = await resultRes.text().catch(() => "");
    throw new Error(`تعذر استلام نتيجة الاستنساخ الصوتي (${resultRes.status}): ${resErr}`);
  }

  const streamText = await resultRes.text();
  if (streamText.includes("event: error")) {
    throw new Error(`حدث خطأ داخل سيرفر الاستنساخ المجاني: ${streamText.slice(0, 200)}`);
  }

  for (const line of streamText.split("\n")) {
    if (line.startsWith("data: ")) {
      try {
        const parsed = JSON.parse(line.slice(6));
        if (Array.isArray(parsed) && parsed[0]) {
          const item = parsed[0];
          const rawUrl =
            typeof item === "string"
              ? item
              : item.url || (item.path ? `/gradio_api/file=${item.path}` : null);
          if (rawUrl) {
            const fullUrl = rawUrl.startsWith("http")
              ? rawUrl
              : `${spaceUrl}${rawUrl.startsWith("/") ? rawUrl : "/" + rawUrl}`;
            const audioRes = await fetch(fullUrl, { headers: authHeaders });
            if (audioRes.ok) {
              return await audioRes.arrayBuffer();
            }
          }
        }
      } catch (_) {}
    }
  }

  throw new Error("انتهت مهلة الاستنساخ الصوتي المجاني، يرجى المحاولة مرة أخرى.");
}

function extFromMime(mime) {
  const m = (mime || "").toLowerCase();
  if (m.includes("wav") || m.includes("wave")) return "wav";
  if (m.includes("mpeg") || m.includes("mp3")) return "mp3";
  if (m.includes("mp4") || m.includes("m4a") || m.includes("aac")) return "m4a";
  if (m.includes("ogg")) return "ogg";
  if (m.includes("flac")) return "flac";
  return "webm";
}
