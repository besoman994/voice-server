import { handleTextToSpeech } from "./tts.js";

// تحويل الصوت (Speech-to-Speech): ElevenLabs + Gemini مع إرجاع النص الملتقط للتصحيح الاختياري
export async function handleVoiceTransform({ audioBytes, mimeType, targetVoice, styleInstruction, env }) {
  if (!audioBytes || audioBytes.byteLength === 0) {
    throw new Error("ملف الصوت المراد تحويله فارغ.");
  }

  const cleanMime = (mimeType || "audio/webm").split(";")[0].trim() || "audio/webm";
  const fileExt = extFromMime(cleanMime);

  // 1. إذا كان الصوت المستهدف من ElevenLabs (يبدأ بـ el:) -> استخدام Speech-to-Speech الرسمي مباشرة
  if (targetVoice && targetVoice.startsWith("el:")) {
    const rawVoiceId = targetVoice.slice(3).trim();
    const elevenKeys = env?.ALL_ELEVEN_KEYS || [
      ...(env?.ELEVENLABS_API_KEYS ? env.ELEVENLABS_API_KEYS.split(",") : []),
      env?.ELEVENLABS_API_KEY,
      env?.ELEVENLABS_API_KEY_2,
      env?.ELEVENLABS_API_KEY_3,
    ].map((k) => k && k.trim()).filter(Boolean);

    if (elevenKeys.length === 0) {
      throw new Error("لم يتم توفير مفتاح ElevenLabs API.");
    }

    let lastElevenErr = "فشل تحويل الصوت عبر ElevenLabs";
    for (const apiKey of elevenKeys) {
      try {
        const formData = new FormData();
        formData.append(
          "audio",
          new Blob([audioBytes], { type: cleanMime }),
          `input.${fileExt}`
        );
        formData.append("model_id", "eleven_multilingual_sts_v2");
        formData.append("remove_background_noise", "true");
        formData.append(
          "voice_settings",
          JSON.stringify({
            stability: 0.5,
            similarity_boost: 0.85,
            use_speaker_boost: true,
          })
        );

        const res = await fetch(
          `https://api.elevenlabs.io/v1/speech-to-speech/${encodeURIComponent(rawVoiceId)}`,
          {
            method: "POST",
            headers: {
              "xi-api-key": apiKey,
              "Accept": "audio/mpeg",
            },
            body: formData,
          }
        );

        if (res.ok) {
          return { audioBuffer: await res.arrayBuffer(), transcribedText: null };
        }

        const errText = await res.text().catch(() => "");
        let errDetail = "";
        try {
          const parsed = JSON.parse(errText);
          errDetail = parsed?.detail?.message || parsed?.detail || parsed?.message || "";
        } catch (_) {
          errDetail = errText;
        }
        lastElevenErr = errDetail
          ? `خطأ ElevenLabs Speech-to-Speech (${res.status}): ${errDetail}`
          : `خطأ ElevenLabs Speech-to-Speech (${res.status})`;
      } catch (e) {
        lastElevenErr = e.message;
      }
    }
    throw new Error(lastElevenErr);
  }

  // 2. إذا كان الصوت المستهدف من Gemini:
  const geminiKeys = env?.ALL_GEMINI_KEYS || [
    ...(env?.GEMINI_API_KEYS ? env.GEMINI_API_KEYS.split(",") : []),
    env?.GEMINI_API_KEY,
  ].map((k) => k && k.trim()).filter(Boolean);

  if (geminiKeys.length === 0) {
    throw new Error("لم يتم ضبط متغير GEMINI_API_KEYS في السيرفر.");
  }

  const audioBase64 = arrayBufferToBase64(audioBytes);
  const textModel = env?.GEMINI_TEXT_MODEL || "gemini-3.5-flash-lite";
  let transcribedText = "";
  const detectedTone = styleInstruction || "";
  let lastGeminiErr = "تعذر تحليل الصوت عبر Gemini";

  const transcribePrompt = `استمع بدقة شديدة إلى التسجيل الصوتي واكتب الكلام المنطوق حرفياً مع إيقاعه ونبرته.
قواعد صارمة إلزامية:
1. انتبه جداً للحرف الأخير والتأنيث/التذكير: إذا نطق المتحدث "أنا آسفة" أو "آسفه" فاكتبها "آسِفَة" بالتشكيل حتى لو كان صوت المتحدث رجلاً، وإذا نطق "أنا آسف" فاكتبها "آسِفْ".
2. لا تصحح القواعد ولا تبدّل الكلمات العامية إلى فصحى أبداً.
3. أضف علامات الترقيم (، ... ! ؟) في أماكن وقفات المتحدث وانفعاله ليعكس النص نفس الإيقاع والنبرة.
4. أعد النص فقط بدون أي مقدمات أو شروحات.`;

  for (const apiKey of geminiKeys) {
    try {
      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${textModel}:generateContent?key=${encodeURIComponent(apiKey)}`;

      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [
            {
              parts: [
                {
                  inlineData: {
                    mimeType: cleanMime,
                    data: audioBase64,
                  },
                },
                {
                  text: transcribePrompt,
                },
              ],
            },
          ],
          generationConfig: {
            temperature: 0.0,
          },
        }),
      });

      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        lastGeminiErr = errData.error?.message || `خطأ Gemini (${res.status})`;
        continue;
      }

      const data = await res.json();
      const textOut = data.candidates?.[0]?.content?.parts?.[0]?.text;
      if (textOut && textOut.trim()) {
        transcribedText = textOut.trim();
        break;
      }
    } catch (err) {
      lastGeminiErr = err.message;
    }
  }

  if (!transcribedText) {
    throw new Error(lastGeminiErr);
  }

  const audioBuffer = await handleTextToSpeech(transcribedText, targetVoice, detectedTone, env);
  return { audioBuffer, transcribedText };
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
