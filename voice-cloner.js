import {
  AppError,
  adaptReactionsForElevenLabs,
  classifyEleven,
  getElevenKeys,
  getElevenLabsEmotionSettings,
  getMaxTextChars,
  providerError,
  readElevenError,
  splitKeys,
  withTimeout,
} from "./tts.js";

// استنساخ الصوت:
//  1) ElevenLabs Instant Voice Cloning (يحتاج غالباً باقة مدفوعة)
//  2) بديل مجاني تجريبي: Chatterbox Multilingual على Hugging Face (قد يتوقف أو يتغير)

// مفاتيح ثبت أنها لا تدعم الاستنساخ الفوري (باقة مجانية مثلاً): نتجاوزها لفترة بدل تكرار الفشل
const ivcBlocked = new Map();
const keyTag = (k) => `${k.length}:${k.slice(-8)}`;

export async function handleVoiceClone({ sourceBytes, sourceMime, refBytes, refMime, textToSpeak, env }) {
  if (!refBytes || refBytes.byteLength === 0) {
    throw new AppError("العينة الصوتية المرجعية فارغة.", "bad_input", 400);
  }

  const text = String(textToSpeak || "").trim();
  const maxChars = getMaxTextChars(env);
  if (text.length > maxChars) {
    throw new AppError(`النص طويل جداً. الحد الأقصى ${maxChars} حرفاً.`, "too_large", 413);
  }

  const cleanRefMime = (refMime || "audio/webm").split(";")[0].trim() || "audio/webm";
  const refExt = extFromMime(cleanRefMime);
  const cleanSourceMime = (sourceMime || "audio/webm").split(";")[0].trim() || "audio/webm";
  const sourceExt = extFromMime(cleanSourceMime);

  const now = Date.now();
  const elevenKeys = getElevenKeys(env).filter((k) => (ivcBlocked.get(keyTag(k)) || 0) <= now);

  let lastElevenErr = "";

  for (const apiKey of elevenKeys) {
    let createdVoiceId = null;
    try {
      const addInfo = await withTimeout(60_000, async (signal) => {
        const addForm = new FormData();
        addForm.append("name", `SyllaClone_${Date.now()}`);
        addForm.append("description", "Temporary instant voice clone");
        addForm.append("remove_background_noise", "true");
        addForm.append("files", new Blob([refBytes], { type: cleanRefMime }), `reference_sample.${refExt}`);

        const addRes = await fetch("https://api.elevenlabs.io/v1/voices/add", {
          method: "POST",
          signal,
          headers: { "xi-api-key": apiKey },
          body: addForm,
        });
        if (!addRes.ok) return { ok: false, info: await readElevenError(addRes) };
        const data = await addRes.json().catch(() => ({}));
        return { ok: true, voiceId: data?.voice_id || null };
      });

      if (!addInfo.ok) {
        const info = addInfo.info;
        const kind = classifyEleven(info);
        lastElevenErr = `(${info.status}) ${info.message || info.code}`.trim();
        const planProblem =
          /instant_voice_cloning|subscription|upgrade|plan|payment/i.test(`${info.code} ${info.message}`) ||
          info.status === 402;
        if (planProblem || kind === "bad_key") {
          ivcBlocked.set(keyTag(apiKey), Date.now() + 30 * 60_000);
        } else if (kind === "quota") {
          ivcBlocked.set(keyTag(apiKey), Date.now() + 10 * 60_000);
        } else if (kind === "bad_input") {
          break; // العينة نفسها مرفوضة: لا فائدة من تجربة مفاتيح أخرى
        }
        continue;
      }

      createdVoiceId = addInfo.voiceId;
      if (!createdVoiceId) continue;

      if (text) {
        const out = await withTimeout(60_000, async (signal) => {
          const ttsRes = await fetch(
            `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(createdVoiceId)}`,
            {
              method: "POST",
              signal,
              headers: { "xi-api-key": apiKey, "Content-Type": "application/json", Accept: "audio/mpeg" },
              body: JSON.stringify({
                text: adaptReactionsForElevenLabs(text),
                model_id: "eleven_multilingual_v2",
                voice_settings: { ...getElevenLabsEmotionSettings("", text), similarity_boost: 0.92 },
              }),
            }
          );
          if (!ttsRes.ok) {
            const info = await readElevenError(ttsRes);
            lastElevenErr = `خطأ التوليد (${info.status}) ${info.message}`.trim();
            return null;
          }
          return await ttsRes.arrayBuffer();
        });
        if (out) return out;
      } else if (sourceBytes && sourceBytes.byteLength > 0) {
        const out = await withTimeout(90_000, async (signal) => {
          const stsForm = new FormData();
          stsForm.append("audio", new Blob([sourceBytes], { type: cleanSourceMime }), `source.${sourceExt}`);
          stsForm.append("model_id", "eleven_multilingual_sts_v2");
          stsForm.append("remove_background_noise", "true");
          stsForm.append(
            "voice_settings",
            JSON.stringify({ stability: 0.45, similarity_boost: 0.92, use_speaker_boost: true })
          );
          const stsRes = await fetch(
            `https://api.elevenlabs.io/v1/speech-to-speech/${encodeURIComponent(createdVoiceId)}`,
            { method: "POST", signal, headers: { "xi-api-key": apiKey, Accept: "audio/mpeg" }, body: stsForm }
          );
          if (!stsRes.ok) {
            const info = await readElevenError(stsRes);
            lastElevenErr = `خطأ التحويل (${info.status}) ${info.message}`.trim();
            return null;
          }
          return await stsRes.arrayBuffer();
        });
        if (out) return out;
      }
    } catch (e) {
      lastElevenErr = e?.isTimeout ? "انتهت مهلة ElevenLabs" : e?.message || String(e);
    } finally {
      if (createdVoiceId) {
        try {
          await withTimeout(15_000, (signal) =>
            fetch(`https://api.elevenlabs.io/v1/voices/${encodeURIComponent(createdVoiceId)}`, {
              method: "DELETE",
              signal,
              headers: { "xi-api-key": apiKey },
            })
          );
        } catch (_) {}
      }
    }
  }

  const finalText = adaptReactionsForElevenLabs(text);
  if (!finalText) {
    throw new AppError(
      `لاستنساخ الصوت بدون باقة ElevenLabs مدفوعة، يرجى كتابة النص المراد نطقه بالصوت المستنسخ.${
        lastElevenErr ? ` (تفاصيل ElevenLabs: ${lastElevenErr})` : ""
      }`,
      "bad_input",
      400
    );
  }

  const hfToken = splitKeys(env?.HF_TOKENS)[0] || splitKeys(env?.HF_TOKEN)[0] || null;
  try {
    return await cloneViaHuggingFaceZeroShot(refBytes, cleanRefMime, refExt, finalText, hfToken);
  } catch (e) {
    if (e instanceof AppError) throw e;
    if (e?.isTimeout) throw providerError("timeout", "انتهت مهلة خدمة الاستنساخ المجانية", "Chatterbox");
    throw new AppError(
      "خدمة الاستنساخ المجانية (تجريبية) غير متاحة حالياً. حاول لاحقاً.",
      "busy",
      503,
      String(e?.message || e).slice(0, 300)
    );
  }
}

async function discoverGradioEndpoint(spaceUrl, authHeaders) {
  try {
    const infoRes = await withTimeout(20_000, (signal) =>
      fetch(`${spaceUrl}/gradio_api/info`, { headers: authHeaders, signal })
    );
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
      const hasText = params.some((p) => /text|str/i.test(String(p?.component || p?.type?.type || p?.parameter_name || "")));
      return hasFile && hasText;
    };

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

// مطابقة مدخلات الدالة: الأولوية لنوع المكوّن (Audio/File) وليس للاسم
export function buildGradioPayload(parameters, { fileDataObj, textToSpeak, isArabic }) {
  const comp = (p) => String(p?.component || "").toLowerCase();
  const name = (p) => String(p?.parameter_name || p?.label || "").toLowerCase();

  let audioIdx = parameters.findIndex((p) => /audio|file/.test(comp(p)));
  if (audioIdx < 0) {
    audioIdx = parameters.findIndex((p) => /(ref|prompt|voice).*(audio|wav)|(audio|wav).*(ref|prompt)/.test(name(p)));
  }
  const langIdx = parameters.findIndex((p, i) => i !== audioIdx && name(p).includes("lang"));
  let textIdx = parameters.findIndex(
    (p, i) => i !== audioIdx && i !== langIdx && (/textbox|text/.test(comp(p)) || name(p).includes("text"))
  );
  if (textIdx < 0) {
    textIdx = parameters.findIndex(
      (p, i) => i !== audioIdx && i !== langIdx && String(p?.type?.type || "").toLowerCase() === "string"
    );
  }

  if (audioIdx < 0 || textIdx < 0) {
    const names = parameters.map((p) => `${p?.parameter_name || p?.label}(${p?.component})`).join(", ");
    throw new Error(`تعذر مطابقة مدخلات الاستنساخ: [${names}]`);
  }

  return parameters.map((p, i) => {
    if (i === audioIdx) return fileDataObj;
    if (i === langIdx) return pickLanguageOption(p, isArabic);
    if (i === textIdx) return textToSpeak;
    return p?.parameter_has_default ? p.parameter_default : null;
  });
}

async function cloneViaHuggingFaceZeroShot(refBytes, refMime, refExt, textToSpeak, hfToken) {
  const authHeaders = hfToken ? { Authorization: `Bearer ${hfToken}` } : {};
  const spaceUrl = "https://resembleai-chatterbox-multilingual-tts.hf.space";
  const fileName = `ref_voice.${refExt}`;
  const isArabic = /[\u0600-\u06FF]/.test(textToSpeak);

  const upRes = await withTimeout(60_000, (signal) => {
    const uploadForm = new FormData();
    uploadForm.append("files", new Blob([refBytes], { type: refMime }), fileName);
    return fetch(`${spaceUrl}/gradio_api/upload`, { method: "POST", headers: authHeaders, body: uploadForm, signal });
  });

  if (!upRes.ok) {
    const upErr = await upRes.text().catch(() => "");
    throw new Error(`سيرفر الاستنساخ مشغول حالياً (${upRes.status}) ${upErr ? `- ${upErr.slice(0, 120)}` : ""}`);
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
  const payloadData =
    discovered && discovered.parameters.length > 0
      ? buildGradioPayload(discovered.parameters, { fileDataObj, textToSpeak, isArabic })
      : [textToSpeak, isArabic ? "ar" : "en", fileDataObj, 0.5, 0.8, 0, 0.5];

  const initRes = await withTimeout(30_000, (signal) =>
    fetch(`${spaceUrl}/gradio_api/call/${apiName}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...authHeaders },
      body: JSON.stringify({ data: payloadData }),
      signal,
    })
  );
  if (!initRes.ok) {
    const initErr = await initRes.text().catch(() => "");
    throw new Error(`تعذر بدء الاستنساخ (${initRes.status}): ${initErr.slice(0, 150) || "الخدمة المجانية متوقفة أو تغيرت"}`);
  }

  const initData = await initRes.json().catch(() => ({}));
  const eventId = initData?.event_id;
  if (!eventId) {
    throw new Error("لم تستجب الخدمة المجانية برقم جلسة صالح.");
  }

  const streamText = await withTimeout(150_000, async (signal) => {
    const resultRes = await fetch(`${spaceUrl}/gradio_api/call/${apiName}/${eventId}`, { headers: authHeaders, signal });
    if (!resultRes.ok) {
      const resErr = await resultRes.text().catch(() => "");
      throw new Error(`تعذر استلام نتيجة الاستنساخ (${resultRes.status}): ${resErr.slice(0, 150)}`);
    }
    return await resultRes.text();
  });

  if (streamText.includes("event: error")) {
    throw new Error(`حدث خطأ داخل خدمة الاستنساخ المجانية: ${streamText.slice(0, 200)}`);
  }

  for (const line of streamText.split("\n")) {
    if (!line.startsWith("data: ")) continue;
    let parsed;
    try {
      parsed = JSON.parse(line.slice(6));
    } catch (_) {
      continue;
    }
    const item = Array.isArray(parsed) ? parsed[0] : null;
    if (!item) continue;
    const rawUrl = typeof item === "string" ? item : item.url || (item.path ? `/gradio_api/file=${item.path}` : null);
    if (!rawUrl) continue;
    const fullUrl = rawUrl.startsWith("http") ? rawUrl : `${spaceUrl}${rawUrl.startsWith("/") ? rawUrl : "/" + rawUrl}`;
    const audioRes = await withTimeout(60_000, (signal) => fetch(fullUrl, { headers: authHeaders, signal }));
    if (audioRes.ok) {
      return await audioRes.arrayBuffer();
    }
  }

  throw new Error("انتهت مهلة الاستنساخ المجاني، حاول مرة أخرى.");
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
