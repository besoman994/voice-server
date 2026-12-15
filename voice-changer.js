import { pcmToWav } from "./tts.js";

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

export async function handleVoiceTransform({
  audioBytes,
  mimeType,
  targetVoice = "Kore",
  styleInstruction = "",
  env,
}) {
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

  // تحويل أسماء أصوات Hugging Face إلى أقرب صوت بشري واضح في Gemini
  let geminiVoice = targetVoice;
  if (targetVoice && targetVoice.startsWith("hf:")) {
    const isFemale =
      targetVoice.includes("Amany") ||
      targetVoice.includes("Salma") ||
      targetVoice.includes("Zariyah") ||
      targetVoice.includes("Emma");
    geminiVoice = isFemale ? "Kore" : "Charon";
  }

  const userAudioB64 = arrayBufferToBase64(audioBytes);
  const safeMime = cleanAudioMimeType(mimeType);

  const instruction = styleInstruction
    ? `استمع جيداً للتسجيل الصوتي المرفق، وأعد نطق نفس الكلام بالضبط وبنفس السرعة والإيقاع والتوقفات، ولكن بصوت الشخصية المختارة وبأسلوب (${styleInstruction}) وبوضوح تام دون همس أو تقطيع:`
    : `استمع جيداً للتسجيل الصوتي المرفق، وأعد نطق نفس الكلام بالضبط وبنفس اللهجة والسرعة والإيقاع والمشاعر الموجودة في التسجيل الأصلي، بصوت بشري واضح ومتصل تماماً دون همس أو تقطيع:`;

  let lastError = "تعذر تحويل الصوت مباشرة";

  for (const apiKey of keys) {
    try {
      const protocol = "https://";
      const host = "generativelanguage." + "googleapis.com";
      const endpoint =
        protocol +
        host +
        "/v1beta/models/gemini-2.5-flash-preview-tts:generateContent?key=" +
        apiKey;

      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [
            {
              parts: [
                { text: instruction },
                { inlineData: { mimeType: safeMime, data: userAudioB64 } },
              ],
            },
          ],
          generationConfig: {
            responseModalities: ["AUDIO"],
            speechConfig: {
              voiceConfig: {
                prebuiltVoiceConfig: { voiceName: geminiVoice },
              },
            },
          },
        }),
      });

      if (res.ok) {
        const data = await res.json();
        const base64Audio =
          data?.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
        if (base64Audio) {
          const binaryStr = atob(base64Audio);
          const pcmBytes = new Uint8Array(binaryStr.length);
          for (let i = 0; i < binaryStr.length; i++) {
            pcmBytes[i] = binaryStr.charCodeAt(i);
          }
          return pcmToWav(pcmBytes.buffer, 24000);
        }
      } else {
        const errText = await res.text();
        lastError = `Gemini (${res.status}): ${errText}`;
        if (res.status !== 429) break;
      }
    } catch (e) {
      lastError = e.message;
    }
  }

  throw new Error(lastError);
}
