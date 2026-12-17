// تحويل النص إلى صوت بتعبيرات بشرية حقيقية (ضحكات، همسات، تنهدات):
// ElevenLabs + Gemini
export async function handleTextToSpeech(text, voiceName, stylePrompt, envOrKey) {
  const cleanText = (text || "").trim();
  if (!cleanText) {
    throw new Error("النص المراد تحويله فارغ.");
  }

  const promptEmotion = (stylePrompt || "").trim();

  // أصوات المحركات المحذوفة (Bark / CosyVoice / F5 / Microsoft Neural)
  if (voiceName && /^(bark|cosy|f5|hf):/.test(voiceName)) {
    throw new Error("هذا الصوت لم يعد متاحاً. اختر صوتاً من Gemini أو ElevenLabs.");
  }

  // 3. إذا كان الصوت المختار من ElevenLabs (يبدأ بـ el:)
  if (voiceName && voiceName.startsWith("el:")) {
    const rawVoiceId = voiceName.slice(3).trim();
    const elevenKeys = envOrKey?.ALL_ELEVEN_KEYS || [
      ...(envOrKey?.ELEVENLABS_API_KEYS ? envOrKey.ELEVENLABS_API_KEYS.split(",") : []),
      envOrKey?.ELEVENLABS_API_KEY,
      envOrKey?.ELEVENLABS_API_KEY_2,
      envOrKey?.ELEVENLABS_API_KEY_3,
    ].map((k) => k && k.trim()).filter(Boolean);

    if (elevenKeys.length === 0) {
      throw new Error("لم يتم توفير مفتاح ElevenLabs API.");
    }

    // تنظيف النص وتكييف رموز المشاعر مع ElevenLabs
    const adaptedText = adaptReactionsForElevenLabs(cleanText);
    const emotionSettings = getElevenLabsEmotionSettings(promptEmotion, cleanText);

    let lastElevenErr = "فشل التوليد عبر ElevenLabs";
    for (const apiKey of elevenKeys) {
      try {
        const res = await fetch(
          `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(rawVoiceId)}`,
          {
            method: "POST",
            headers: {
              "xi-api-key": apiKey,
              "Content-Type": "application/json",
              "Accept": "audio/mpeg",
            },
            body: JSON.stringify({
              text: adaptedText,
              model_id: "eleven_multilingual_v2",
              voice_settings: emotionSettings,
            }),
          }
        );

        if (res.ok) {
          return await res.arrayBuffer();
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
          ? `خطأ ElevenLabs (${res.status}): ${errDetail}`
          : `خطأ ElevenLabs (${res.status})`;
      } catch (e) {
        lastElevenErr = e.message;
      }
    }
    throw new Error(lastElevenErr);
  }

  // 5. الأصوات الافتراضية: Gemini 3.8 Flash TTS مع تفسير المشاعر والتعبيرات البشرية
  const geminiKeys = typeof envOrKey === "string"
    ? [envOrKey]
    : (envOrKey?.ALL_GEMINI_KEYS || [
        ...(envOrKey?.GEMINI_API_KEYS ? envOrKey.GEMINI_API_KEYS.split(",") : []),
        envOrKey?.GEMINI_API_KEY,
      ].map((k) => k && k.trim()).filter(Boolean));

  if (geminiKeys.length === 0) {
    throw new Error("لم يتم ضبط متغير GEMINI_API_KEYS في السيرفر.");
  }

  const geminiPromptText = buildGeminiExpressivePrompt(cleanText, promptEmotion);
  const ttsModel = (typeof envOrKey === "object" && envOrKey?.GEMINI_TTS_MODEL) || "gemini-3.1-flash-tts-preview";

  let lastGeminiError = "فشل التوليد عبر Gemini";
  for (const apiKey of geminiKeys) {
    try {
      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${ttsModel}:generateContent?key=${encodeURIComponent(apiKey)}`;

      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [{ parts: [{ text: geminiPromptText }] }],
          generationConfig: {
            responseModalities: ["AUDIO"],
            speechConfig: {
              voiceConfig: {
                prebuiltVoiceConfig: {
                  voiceName: voiceName || "Charon",
                },
              },
            },
          },
        }),
      });

      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        lastGeminiError = errData.error?.message || `خطأ Gemini (${res.status})`;
        continue;
      }

      const data = await res.json();
      const parts = data.candidates?.[0]?.content?.parts || [];
      const audioPart = parts.find((p) => p?.inlineData?.data);
      const inlineAudio = audioPart?.inlineData;

      if (inlineAudio && inlineAudio.data) {
        const rawBuf = base64ToArrayBuffer(inlineAudio.data);
        const header = new Uint8Array(rawBuf, 0, Math.min(4, rawBuf.byteLength));
        const isAlreadyWav =
          String(inlineAudio.mimeType || "").toLowerCase().includes("wav") ||
          (header.length >= 4 &&
            header[0] === 0x52 &&
            header[1] === 0x49 &&
            header[2] === 0x46 &&
            header[3] === 0x46);

        if (isAlreadyWav) {
          return rawBuf;
        }

        const rateMatch = String(inlineAudio.mimeType || "").match(/rate=(\d+)/i);
        const sampleRate = rateMatch ? Number(rateMatch[1]) : 24000;
        return pcmBufferToWavBuffer(rawBuf, sampleRate || 24000);
      }
      lastGeminiError = "لم يُرجع Gemini بيانات صوتية.";
    } catch (err) {
      lastGeminiError = err.message;
    }
  }

  throw new Error(lastGeminiError);
}

// ===== التعبيرات الصوتية البشرية =====
// لكل وسم بين معقوفين مثل [laugh-long]: تعليمة أداء لـ Gemini، ونص بديل لـ ElevenLabs.
// لإضافة تعبير جديد: أضف سطراً هنا، ثم أضف زراً له في التطبيق بالوسم نفسه.
const REACTIONS = {
  "laugh":         { gemini: "ضحكة طبيعية متوسطة قصيرة وصادقة", el: " ...ههه... " },
  "laugh-short":   { gemini: "ضحكة قصيرة وخاطفة بنفَس واحد سريع", el: " ههه. " },
  "laugh-long":    { gemini: "ضحكة طويلة متواصلة تعلو تدريجياً ثم تهدأ، بصوت ضحك حقيقي", el: " هههههههه... " },
  "laugh-loud":    { gemini: "قهقهة عالية من القلب بصوت مرتفع وانطلاق كامل", el: " ههههه! " },
  "laugh-nervous": { gemini: "ضحكة متوترة قصيرة فيها ارتباك وحرج", el: " هه.. هه.. " },
  "laugh-evil":    { gemini: "ضحكة شريرة ساخرة بنبرة منخفضة وبطيئة", el: " هاهاهاها... " },
  "giggle":        { gemini: "ضحكة خافتة مرحة متقطعة مثل القهقهة الخجولة", el: " هيهي... " },
  "chuckle":       { gemini: "ضحكة مكتومة هادئة من الحلق بدون انفتاح كامل", el: " هه هه... " },
  "whisper":       { gemini: "ابدأ من هنا بصوت هامس خافت جداً حتى نهاية الجملة", el: " ... " },
  "sigh":          { gemini: "تنهيدة طبيعية بنفَس مسموع", el: " ...آه... " },
  "sigh-relief":   { gemini: "تنهيدة ارتياح عميقة بزفير طويل مسترخٍ", el: " هووف... " },
  "sigh-sad":      { gemini: "تنهيدة حزينة ثقيلة بصوت منكسر وبطيء", el: " آآآه... " },
  "sigh-tired":    { gemini: "تنهيدة تعب وإرهاق بزفير متثاقل", el: " أوف... " },
  "gasp":          { gemini: "شهقة مفاجئة سريعة من الدهشة أو الخوف", el: " ! " },
  "breath":        { gemini: "نفَس عميق مسموع قبل المتابعة", el: " ... " },
  "sniff":         { gemini: "شهيق قصير مسموع من الأنف", el: " ... " },
  "cry":           { gemini: "بكاء خفيف بصوت متهدج ومخنوق", el: " ... " },
  "sob":           { gemini: "نحيب متقطع مع شهقات وبكاء حقيقي", el: " ... " },
  "hesitation":    { gemini: "تردد وتلعثم قصير مع وقفة تفكير", el: " أم.. " },
  "hmm":           { gemini: "صوت تفكير هادئ بفم مغلق: همم", el: " همم... " },
  "cough":         { gemini: "سعلة قصيرة", el: " ... " },
  "clear-throat":  { gemini: "تنحنح قصير لجلاء الحلق", el: " ... " },
  "yawn":          { gemini: "تثاؤب طويل بصوت مسموع", el: " ... " },
  "hum":           { gemini: "دندنة قصيرة بلحن بسيط بدون كلمات", el: " ... " },
};

// أسماء قديمة أو بديلة تُحوَّل إلى الاسم الأساسي
const REACTION_ALIASES = {
  laughs: "laugh", whispers: "whisper", sighs: "sigh", cries: "cry", gasps: "gasp",
  sobs: "sob", giggles: "giggle", chuckles: "chuckle", coughs: "cough", yawns: "yawn",
  breathe: "breath", hesitate: "hesitation",
};

const REACTION_TAG_RE = /\[([a-z][a-z-]*)\]/gi;

function findReaction(name) {
  const key = String(name || "").toLowerCase();
  return REACTIONS[REACTION_ALIASES[key] || key];
}

// يستبدل كل وسم بنص يحدده المحرك. الوسوم غير المعروفة تُحذف حتى لا تُقرأ بصوت عالٍ.
export function replaceReactionTags(text, pick) {
  return String(text || "")
    .replace(REACTION_TAG_RE, (_, name) => {
      const def = findReaction(name);
      return def ? pick(def) : " ";
    })
    .replace(/[ \t]{2,}/g, " ")
    .trim();
}

// Gemini: تعليمات أداء بين أقواس
function buildGeminiExpressivePrompt(text, emotion) {
  const prompt = replaceReactionTags(text, (def) => ` (${def.gemini}) `);

  const performanceRules =
    "أنت ممثل صوتي بشري. ألقِ النص بأداء حيوي واقعي. " +
    "أي عبارة بين قوسين هي تعليمة أداء وليست نصاً للقراءة: نفّذها كصوت بشري حقيقي في موضعها بالضبط " +
    "(ضحك أو نفَس أو همس أو بكاء...) ولا تنطق كلمات التعليمة أبداً، ولا تحوّل الضحك إلى حروف مثل «ها ها». " +
    "بعد كل تعبير تابع النص بنبرته الطبيعية، إلا إذا كانت التعليمة همساً فاستمر به حتى نهاية الجملة.";

  const directorNotes = emotion
    ? `تقمص ببراعة مشاعر (${emotion}) بأداء بشري فائق الواقعية. ${performanceRules}`
    : performanceRules;

  return `[تعليمات الإخراج الصوتي: ${directorNotes}]\n\nالنص المُراد إلقاؤه:\n${prompt}`;
}

// ElevenLabs وبقية المحركات: نص بديل يُنطق أو وقفة
export function adaptReactionsForElevenLabs(text) {
  return replaceReactionTags(text, (def) => def.el);
}

function getElevenLabsEmotionSettings(emotion, text) {
  const e = (emotion || "").toLowerCase();
  const t = (text || "").toLowerCase();

  const hasWhisper = /\[whisper/.test(t) || e.includes("همس");
  const hasLaugh = /\[(laugh|giggle|chuckle)/.test(t) || e.includes("فرح") || e.includes("حماس");
  const hasCry = /\[(cry|cries|sob)/.test(t) || e.includes("حزن");

  if (hasWhisper) {
    return { stability: 0.32, similarity_boost: 0.75, style: 0.70, use_speaker_boost: false };
  }
  if (hasCry) {
    return { stability: 0.28, similarity_boost: 0.80, style: 0.65, use_speaker_boost: true };
  }
  if (hasLaugh) {
    return { stability: 0.32, similarity_boost: 0.85, style: 0.65, use_speaker_boost: true };
  }

  if (e.includes("غضب") || e.includes("انفعال")) {
    return { stability: 0.25, similarity_boost: 0.85, style: 0.75, use_speaker_boost: true };
  }
  if (e.includes("هدوء") || e.includes("استرخاء")) {
    return { stability: 0.65, similarity_boost: 0.75, style: 0.20, use_speaker_boost: false };
  }
  if (e.includes("حازم") || e.includes("ثقة")) {
    return { stability: 0.55, similarity_boost: 0.90, style: 0.30, use_speaker_boost: true };
  }

  return { stability: 0.45, similarity_boost: 0.80, style: 0.35, use_speaker_boost: true };
}

function base64ToArrayBuffer(base64Str) {
  const binaryStr = atob(base64Str);
  const len = binaryStr.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binaryStr.charCodeAt(i);
  }
  return bytes.buffer;
}

function pcmBufferToWavBuffer(pcmBuffer, sampleRate = 24000) {
  const pcmLen = pcmBuffer.byteLength;
  const wavBuffer = new ArrayBuffer(44 + pcmLen);
  const view = new DataView(wavBuffer);

  const writeStr = (offset, str) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeStr(0, "RIFF");
  view.setUint32(4, 36 + pcmLen, true);
  writeStr(8, "WAVE");
  writeStr(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, "data");
  view.setUint32(40, pcmLen, true);

  new Uint8Array(wavBuffer, 44).set(new Uint8Array(pcmBuffer));
  return wavBuffer;
}
