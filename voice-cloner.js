// استنساخ الصوت الفعلي عبر ElevenLabs Instant Voice Cloning + بديل Zero-Shot حقيقي مجاني
export async function handleVoiceClone({ sourceBytes, sourceMime, refBytes, refMime, textToSpeak, env }) {
  const elevenKeys = env?.ALL_ELEVEN_KEYS || [];
  const hfToken = env?.HF_TOKEN || null;

  // 1. المحاولة الأولى: استنساخ فوري رسمي عبر ElevenLabs (إذا كان المفتاح يدعم ميزة Cloning)
  for (const apiKey of elevenKeys) {
    let createdVoiceId = null;
    try {
      const protocol = "https://";
      const host = "api.elevenlabs.io";

      // أ) رفع العينة الصوتية لاستخراج البصمة الحقيقية
      const addForm = new FormData();
      addForm.append("name", `SyllaClone_${Date.now()}`);
      addForm.append("description", "Temporary instant voice clone");
      addForm.append("remove_background_noise", "true");
      addForm.append(
        "files",
        new Blob([refBytes], { type: refMime || "audio/webm" }),
        "reference_sample.webm"
      );

      const addRes = await fetch(`${protocol}${host}/v1/voices/add`, {
        method: "POST",
        headers: { "xi-api-key": apiKey },
        body: addForm,
      });

      if (!addRes.ok) {
        continue; // الباقة المجانية في ElevenLabs لا تدعم /v1/voices/add، انتقل للمفتاح التالي أو البديل الحقيقي
      }

      const addData = await addRes.json();
      createdVoiceId = addData.voice_id;

      // ب) توليد الصوت بالبصمة المستنسخة (إما من نص مكتوب أو تحويل تسجيل صوتي Speech-to-Speech)
      if (textToSpeak && textToSpeak.trim()) {
        const ttsRes = await fetch(`${protocol}${host}/v1/text-to-speech/${createdVoiceId}`, {
          method: "POST",
          headers: {
            "xi-api-key": apiKey,
            "Content-Type": "application/json",
            "Accept": "audio/mpeg",
          },
          body: JSON.stringify({
            text: textToSpeak.trim(),
            model_id: "eleven_multilingual_v2",
            voice_settings: {
              stability: 0.45,
              similarity_boost: 0.92,
              style: 0.30,
              use_speaker_boost: true,
            },
          }),
        });

        if (ttsRes.ok) {
          return await ttsRes.arrayBuffer();
        }
      } else if (sourceBytes && sourceBytes.byteLength > 0) {
        const stsForm = new FormData();
        stsForm.append("audio", new Blob([sourceBytes], { type: sourceMime || "audio/webm" }), "source.webm");
        stsForm.append("model_id", "eleven_multilingual_sts_v2");
        stsForm.append("remove_background_noise", "true");
        stsForm.append(
          "voice_settings",
          JSON.stringify({ stability: 0.45, similarity_boost: 0.92, use_speaker_boost: true })
        );

        const stsRes = await fetch(`${protocol}${host}/v1/speech-to-speech/${createdVoiceId}`, {
          method: "POST",
          headers: { "xi-api-key": apiKey, "Accept": "audio/mpeg" },
          body: stsForm,
        });

        if (stsRes.ok) {
          return await stsRes.arrayBuffer();
        }
      }
    } catch (_) {
    } finally {
      // ج) حذف البصمة المؤقتة فوراً لتفريغ مساحة حسابك
      if (createdVoiceId) {
        try {
          await fetch(`https://elevenlabs.io{createdVoiceId}`, {
            method: "DELETE",
            headers: { "xi-api-key": apiKey },
          });
        } catch (_) {}
      }
    }
  }

  // 2. المحاولة الثانية: استنساخ Zero-Shot حقيقي مجاني عبر Hugging Face (Chatterbox / F5-TTS)
  const finalText = (textToSpeak || "").trim();
  if (!finalText) {
    throw new Error("لاستنساخ الصوت مجاناً بدون باقة ElevenLabs مدفوعة، يرجى كتابة النص المراد نطقه بالصوت المستنسخ.");
  }

  return await cloneViaHuggingFaceZeroShot(refBytes, refMime, finalText, hfToken);
}

async function cloneViaHuggingFaceZeroShot(refBytes, refMime, textToSpeak, hfToken) {
  const authHeaders = hfToken ? { "Authorization": `Bearer ${hfToken}` } : {};
  const spaceUrl = "https://" + "resembleai-" + "chatterbox." + "hf.space";

  // رفع ملف العينة الصوتية إلى سبيس الاستنساخ
  const uploadForm = new FormData();
  uploadForm.append("files", new Blob([refBytes], { type: refMime || "audio/wav" }), "ref_voice.wav");

  const upRes = await fetch(`${spaceUrl}/gradio_api/upload`, {
    method: "POST",
    headers: authHeaders,
    body: uploadForm,
  });

  if (!upRes.ok) {
    throw new Error("سيرفر الاستنساخ المجاني مشغول حالياً؛ أضف مفتاح ElevenLabs مدفوع (Starter+) أو أعد المحاولة بعد دقيقة.");
  }

  const uploadedPaths = await upRes.json();
  const serverFilePath = Array.isArray(uploadedPaths) ? uploadedPaths[0] : null;
  if (!serverFilePath) {
    throw new Error("تعذر رفع العينة الصوتية لسيرفر الاستنساخ.");
  }

  // استدعاء توليد الصوت المستنسخ من البصمة الصوتية المرفوعة
  const initRes = await fetch(`${spaceUrl}/gradio_api/call/generate`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...authHeaders },
    body: JSON.stringify({
      data: [
        textToSpeak,
        { path: serverFilePath, meta: { _type: "gradio.FileData" } },
        0.5, // exaggeration
        0.8, // temperature
        0,   // seed
        0.5, // cfg_weight
      ],
    }),
  });

  if (!initRes.ok) {
    throw new Error("تعذر بدء معالجة الاستنساخ الصوتي على السيرفر.");
  }

  const { event_id } = await initRes.json();
  const resultRes = await fetch(`${spaceUrl}/gradio_api/call/generate/${event_id}`, {
    headers: authHeaders,
  });

  const streamText = await resultRes.text();
  for (const line of streamText.split("\n")) {
    if (line.startsWith("data: ")) {
      try {
        const parsed = JSON.parse(line.slice(6));
        if (Array.isArray(parsed) && parsed[0]) {
          const item = parsed[0];
          const rawUrl = typeof item === "string" ? item : item.url || (item.path ? `/gradio_api/file=${item.path}` : null);
          if (rawUrl) {
            const fullUrl = rawUrl.startsWith("http") ? rawUrl : `${spaceUrl}${rawUrl.startsWith("/") ? rawUrl : "/" + rawUrl}`;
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
