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

// تحويل الصوت المباشر عبر ElevenLabs Speech-to-Speech مع تدوير المفاتيح
async function transformViaElevenLabsSTS(audioBytes, mimeType, voiceId, styleInstruction, elevenKeys) {
  if (!elevenKeys || elevenKeys.length === 0) {
    throw new Error("NO_ELEVENLABS_KEYS");
  }

  let stability = 0.45;
  let styleValue = 0.30;
  if (styleInstruction.includes("همس")) {
    stability = 0.30;
    styleValue = 0.55;
  } else if (styleInstruction.includes("حماس")) {
    stability = 0.35;
    styleValue = 0.70;
  }

  const safeMime = cleanAudioMimeType(mimeType);
  const ext = safeMime.includes("wav") ? "wav" : safeMime.includes("webm") ? "webm" : "m4a";
  let lastError = "فشلت جميع مفاتيح ElevenLabs STS";

  for (const apiKey of elevenKeys) {
    try {
      const formData = new FormData();
      formData.append("audio", new Blob([audioBytes], { type: safeMime }), `input.${ext}`);
      formData.append("model_id", "eleven_multilingual_sts_v2");
      formData.append(
        "voice_settings",
        JSON.stringify({
          stability,
          similarity_boost: 0.85,
          style: styleValue,
          use_speaker_boost: true,
        })
      );

      const protocol = "https://";
      const host = "api.elevenlabs.io";
      const endpoint = `${protocol}${host}/v1/speech-to-speech/${voiceId}`;

      const res = await fetch(endpoint, {
        method: "POST",
        headers: {
          "xi-api-key": apiKey,
          "Accept": "audio/mpeg",
        },
        body: formData,
      });

      if (res.ok) {
        return await res.arrayBuffer();
      } else {
        const errText = await res.text();
        lastError = `ElevenLabs STS (${res.status}): ${errText.slice(0, 120)}`;
        if (res.status === 401 || res.status === 402 || res.status === 429 || res.status === 400) {
          continue;
        }
        break;
      }
    } catch (e) {
      lastError = e.message;
    }
  }

  throw new Error(lastError);
}

