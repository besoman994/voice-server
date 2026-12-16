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
