import {
  AppError,
  callWithKeys,
  classifyEleven,
  classifyGemini,
  getElevenKeys,
  getGeminiKeys,
  handleTextToSpeech,
  providerError,
  readElevenError,
  readGeminiError,
  withTimeout,
} from "./tts.js";

// تحويل الصوت:
//  - صوت ElevenLabs  -> Speech-to-Speech الحقيقي (يحافظ على نبرتك وإيقاعك)
//  - صوت Gemini       -> تفريغ النص من التسجيل ثم إعادة نطقه بالصوت المختار (إعادة نطق وليس تحويلاً)
export async function handleVoiceTransform({ audioBytes, mimeType, targetVoice, styleInstruction, dialect, env }) {
  if (!audioBytes || audioBytes.byteLength === 0) {
    throw new AppError("ملف الصوت المراد تحويله فارغ.", "bad_input", 400);
  }

  const cleanMime = (mimeType || "audio/webm").split(";")[0].trim() || "audio/webm";
  const fileExt = extFromMime(cleanMime);
  const voice = String(targetVoice || "Charon").trim();

  // 1) ElevenLabs Speech-to-Speech
  if (voice.startsWith("el:")) {
    const rawVoiceId = voice.slice(3).trim();
    if (!/^[A-Za-z0-9]{10,40}$/.test(rawVoiceId)) {
      throw new AppError("معرّف صوت ElevenLabs غير صالح.", "bad_input", 400);
    }

    return callWithKeys("elevenlabs", getElevenKeys(env), (apiKey) =>
      withTimeout(90_000, async (signal) => {
        const formData = new FormData();
        formData.append("audio", new Blob([audioBytes], { type: cleanMime }), `input.${fileExt}`);
        formData.append("model_id", "eleven_multilingual_sts_v2");
        formData.append("remove_background_noise", "true");
        formData.append(
          "voice_settings",
          JSON.stringify({ stability: 0.5, similarity_boost: 0.85, use_speaker_boost: true })
        );

        const res = await fetch(`https://api.elevenlabs.io/v1/speech-to-speech/${encodeURIComponent(rawVoiceId)}`, {
          method: "POST",
          signal,
          headers: { "xi-api-key": apiKey, Accept: "audio/mpeg" },
          body: formData,
        });
        if (!res.ok) {
          const info = await readElevenError(res);
          throw providerError(classifyEleven(info), info.message || info.code, "ElevenLabs");
        }
        return await res.arrayBuffer();
      })
    );
  }

  // 2) Gemini: تفريغ ثم إعادة نطق
  const geminiKeys = getGeminiKeys(env);
  const audioBase64 = arrayBufferToBase64(audioBytes);
  const textModel = env?.GEMINI_TEXT_MODEL || "gemini-3.5-flash-lite";

  const transcribed = await callWithKeys("gemini", geminiKeys, (apiKey) =>
    withTimeout(60_000, async (signal) => {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(textModel)}:generateContent`,
        {
          method: "POST",
          signal,
          headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
          body: JSON.stringify({
            contents: [
              {
                parts: [
                  { inlineData: { mimeType: cleanMime, data: audioBase64 } },
                  {
                    text: "استمع إلى هذا التسجيل الصوتي واكتب النص المنطوق حرفياً بالضبط بدون أي مقدمات أو شروحات إضافية.",
                  },
                ],
              },
            ],
            generationConfig: { temperature: 0 },
          }),
        }
      );

      if (!res.ok) {
        const err = await readGeminiError(res);
        const kind = classifyGemini(err);
        if (kind === "bad_input" && /mime|unsupported|audio|format/i.test(err.message)) {
          throw new AppError(
            "صيغة التسجيل غير مدعومة. جرّب ملف WAV أو MP3.",
            "bad_input",
            400,
            `Gemini: ${err.message}`.slice(0, 300)
          );
        }
        throw providerError(kind, err.message || err.apiStatus, "Gemini");
      }

      const data = await res.json();
      const parts = data?.candidates?.[0]?.content?.parts || [];
      const textOut = parts
        .map((p) => (typeof p?.text === "string" ? p.text : ""))
        .join("")
        .trim();
      if (!textOut) {
        throw providerError("busy", "لم يتم التعرف على كلام في التسجيل.", "Gemini");
      }
      return textOut;
    })
  );

  return handleTextToSpeech(transcribed, voice, styleInstruction || "", env, { dialect });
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

function arrayBufferToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = "";
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode.apply(null, chunk);
  }
  return btoa(binary);
}
