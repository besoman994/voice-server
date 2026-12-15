export async function handleTextToSpeech(text, voiceName = "Charon", stylePrompt = "", geminiKey) {
  if (!geminiKey) {
    throw new Error("مفتاح GEMINI_API_KEY غير موجود في إعدادات Cloudflare");
  }

  const protocol = "https://";
  const host = "generativelanguage." + "googleapis.com";
  const endpoint = protocol + host + "/v1beta/models/gemini-2.5-flash-preview-tts:generateContent?key=" + geminiKey;

  const promptText = stylePrompt
    ? `أدِّ النص التالي بأسلوب (${stylePrompt}) وبمشاعر طبيعية حقيقية:\n${text}`
    : `اقرأ النص التالي بصوت بشري طبيعي معبر ودافئ:\n${text}`;

  const res = await fetch(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      contents: [{ parts: [{ text: promptText }] }],
      generationConfig: {
        responseModalities: ["AUDIO"],
        speechConfig: {
          voiceConfig: {
            prebuiltVoiceConfig: { voiceName: voiceName },
          },
        },
      },
    }),
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`خطأ من Gemini (${res.status}): ${errText}`);
  }

  const data = await res.json();
  const base64Audio = data?.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
  if (!base64Audio) {
    throw new Error("لم يُرجع Gemini بيانات صوتية");
  }

  const binaryStr = atob(base64Audio);
  const pcmBytes = new Uint8Array(binaryStr.length);
  for (let i = 0; i < binaryStr.length; i++) {
    pcmBytes[i] = binaryStr.charCodeAt(i);
  }

  return pcmToWav(pcmBytes.buffer, 24000);
}

export function pcmToWav(pcmBytes, sampleRate = 24000) {
  const numChannels = 1;
  const bitsPerSample = 16;
  const byteRate = (sampleRate * numChannels * bitsPerSample) / 8;
  const blockAlign = (numChannels * bitsPerSample) / 8;
  const dataSize = pcmBytes.byteLength;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  const writeString = (offset, str) => {
    for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i));
  };

  writeString(0, "RIFF");
  view.setUint32(4, 36 + dataSize, true);
  writeString(8, "WAVE");
  writeString(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitsPerSample, true);
  writeString(36, "data");
  view.setUint32(40, dataSize, true);

  new Uint8Array(buffer, 44).set(new Uint8Array(pcmBytes));
  return buffer;
}
