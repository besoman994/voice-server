import {
  AppError,
  callWithKeys,
  classifyEleven,
  classifyGemini,
  getElevenKeys,
  getGeminiKeys,
  getMaxTextChars,
  handleTextToSpeech,
  providerError,
  readElevenError,
  readGeminiError,
  splitKeys,
  withTimeout,
} from "./tts.js";
import { handleVoiceTransform } from "./voice-changer.js";
import { handleVoiceClone } from "./voice-cloner.js";

// ---------------------------------------------------------------------
// إعدادات اختيارية (تُضبط من لوحة Cloudflare -> Settings -> Variables):
//   APP_TOKEN         رمز سري يرسله التطبيق (حماية من الاستخدام الخارجي) — Secret
//   ALLOWED_ORIGINS   عناوين مسموحة مفصولة بفاصلة (اختياري)
//   RATE_LIMIT_PER_MIN  حد طلبات التوليد في الدقيقة لكل جهاز (الافتراضي 20)
//   MAX_TEXT_CHARS    أقصى طول للنص في الطلب الواحد (الافتراضي 4000)
//   MAX_UPLOAD_BYTES  أقصى حجم لملف صوتي مرفوع (الافتراضي 12 ميغابايت)
//   GEMINI_TTS_MODEL  نموذج الصوت (الافتراضي gemini-3.8-flash-tts)
//   GEMINI_TEXT_MODEL نموذج التشكيل والتفريغ (الافتراضي gemini-3.5-flash-lite)
//   TTS_NATIVE_MODE   ضع 0 لإيقاف الوسوم/الأسلوب الأصليين والعودة للسلوك القديم
// ---------------------------------------------------------------------

const GEMINI_VOICES = [
  { id: "Charon", provider: "gemini", name: "Charon", gender: "male", description: "رجل رزين وعميق ووقور" },
  { id: "Fenrir", provider: "gemini", name: "Fenrir", gender: "male", description: "رجل قوي وحماسي وجريء" },
  { id: "Orus", provider: "gemini", name: "Orus", gender: "male", description: "رجل إذاعي متزن وواضح" },
  { id: "Puck", provider: "gemini", name: "Puck", gender: "male", description: "شاب حيوي وعفوي وسريع" },
  { id: "Enceladus", provider: "gemini", name: "Enceladus", gender: "male", description: "رجل دافئ وهادئ للسرد" },
  { id: "Iapetus", provider: "gemini", name: "Iapetus", gender: "male", description: "رجل فخم وواضح النطق" },
  { id: "Alnilam", provider: "gemini", name: "Alnilam", gender: "male", description: "رجل حازم وواثق" },
  { id: "Algenib", provider: "gemini", name: "Algenib", gender: "male", description: "رجل عميق الرنين" },
  { id: "Algieba", provider: "gemini", name: "Algieba", gender: "male", description: "رجل سلس ومريح" },
  { id: "Achird", provider: "gemini", name: "Achird", gender: "male", description: "شاب ودود وطبيعي" },
  { id: "Rasalgethi", provider: "gemini", name: "Rasalgethi", gender: "male", description: "رجل إخباري وثائقي" },
  { id: "Sadaltager", provider: "gemini", name: "Sadaltager", gender: "male", description: "رجل معرفي وهادئ" },
  { id: "Schedar", provider: "gemini", name: "Schedar", gender: "male", description: "رجل متوازن وواضح" },
  { id: "Umbriel", provider: "gemini", name: "Umbriel", gender: "male", description: "رجل هادئ ومسترخٍ" },
  { id: "Zubenelgenubi", provider: "gemini", name: "Zubenelgenubi", gender: "male", description: "رجل عفوي وطبيعي" },
  { id: "Kore", provider: "gemini", name: "Kore", gender: "female", description: "أنثى دافئة ومتزنة وواضحة" },
  { id: "Aoede", provider: "gemini", name: "Aoede", gender: "female", description: "أنثى ناعمة وعاطفية ورقيقة" },
  { id: "Leda", provider: "gemini", name: "Leda", gender: "female", description: "أنثى هادئة وراقية وطبيعية" },
  { id: "Zephyr", provider: "gemini", name: "Zephyr", gender: "female", description: "فتاة شابة مشرقة وحيوية" },
  { id: "Autonoe", provider: "gemini", name: "Autonoe", gender: "female", description: "أنثى ناضجة وواثقة" },
  { id: "Callirrhoe", provider: "gemini", name: "Callirrhoe", gender: "female", description: "أنثى سلسة ومريحة للأذن" },
  { id: "Despina", provider: "gemini", name: "Despina", gender: "female", description: "أنثى ناعمة وانسيابية" },
  { id: "Erinome", provider: "gemini", name: "Erinome", gender: "female", description: "أنثى واضحة النطق" },
  { id: "Gacrux", provider: "gemini", name: "Gacrux", gender: "female", description: "أنثى ناضجة ورصينة" },
  { id: "Laomedeia", provider: "gemini", name: "Laomedeia", gender: "female", description: "فتاة مرحة وحيوية" },
  { id: "Pulcherrima", provider: "gemini", name: "Pulcherrima", gender: "female", description: "أنثى معبرة وحماسية" },
  { id: "Sadachbia", provider: "gemini", name: "Sadachbia", gender: "female", description: "أنثى حيوية وطبيعية" },
  { id: "Sulafat", provider: "gemini", name: "Sulafat", gender: "female", description: "أنثى دافئة وحنونة" },
  { id: "Vindemiatrix", provider: "gemini", name: "Vindemiatrix", gender: "female", description: "أنثى لطيفة وهادئة" },
];

const GEMINI_VOICE_IDS = new Set(GEMINI_VOICES.map((v) => v.id));

const BASE_CORS = {
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-ElevenLabs-Keys, X-App-Token",
  "Access-Control-Max-Age": "86400",
};

// ---------------------------------------------------------------------
// أدوات مساعدة
// ---------------------------------------------------------------------
function json(body, status, cors) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
  });
}

function errorResponse(err, cors) {
  let e = err;
  if (!(err instanceof AppError)) {
    console.error("[worker] unexpected:", err?.stack || err);
    e = new AppError("حدث خطأ غير متوقع في السيرفر.", "server_error", 500, String(err?.message || err).slice(0, 300));
  }
  return json({ error: e.message, code: e.code, details: e.details || undefined }, e.status, cors);
}

function buildCors(request, env) {
  const allowed = splitKeys(env.ALLOWED_ORIGINS);
  const origin = request.headers.get("Origin") || "";
  if (allowed.length === 0) {
    return { headers: { ...BASE_CORS, "Access-Control-Allow-Origin": "*" }, originOk: true };
  }
  const originOk = !origin || allowed.includes(origin);
  const headers = { ...BASE_CORS, Vary: "Origin" };
  if (origin && originOk) headers["Access-Control-Allow-Origin"] = origin;
  return { headers, originOk };
}

function safeEqual(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function isAuthorized(request, env) {
  const expected = String(env.APP_TOKEN || "").trim();
  if (!expected) return true; // لم يُفعَّل الرمز بعد
  return safeEqual(String(request.headers.get("X-App-Token") || ""), expected);
}

// حد بسيط للطلبات لكل جهاز (في ذاكرة النسخة الحالية من السيرفر: حماية خفيفة فقط)
const rateBuckets = new Map();
function isRateLimited(request, bucket, limit) {
  const ip = request.headers.get("CF-Connecting-IP") || "unknown";
  const key = `${bucket}:${ip}`;
  const now = Date.now();
  let b = rateBuckets.get(key);
  if (!b || b.reset <= now) {
    b = { count: 0, reset: now + 60_000 };
    rateBuckets.set(key, b);
    if (rateBuckets.size > 2000) {
      for (const [k, v] of rateBuckets) if (v.reset <= now) rateBuckets.delete(k);
    }
  }
  b.count += 1;
  return b.count > limit;
}

function maxUploadBytes(env) {
  return Number(env.MAX_UPLOAD_BYTES) || 12 * 1024 * 1024;
}

function parseCustomElevenKeys(request) {
  return splitKeys(request.headers.get("X-ElevenLabs-Keys") || "")
    .filter((k) => k.length <= 200)
    .slice(0, 5);
}

// ---------------------------------------------------------------------
// ذاكرة مؤقتة لقائمة أصوات ElevenLabs (10 دقائق)
// ---------------------------------------------------------------------
const voicesCache = new Map();
const VOICES_TTL_MS = 10 * 60_000;

async function loadElevenVoices(keys) {
  if (keys.length === 0) return { voices: [], error: "لم يتم إضافة مفتاح ElevenLabs API" };

  const signature = keys.map((k) => `${k.length}:${k.slice(-8)}`).join("|");
  const hit = voicesCache.get(signature);
  if (hit && Date.now() - hit.at < VOICES_TTL_MS) return { voices: hit.voices, error: null };

  try {
    const voices = await callWithKeys("elevenlabs", keys.slice(0, 3), (apiKey) =>
      withTimeout(15_000, async (signal) => {
        const res = await fetch("https://api.elevenlabs.io/v1/voices", { headers: { "xi-api-key": apiKey }, signal });
        if (!res.ok) {
          const info = await readElevenError(res);
          throw providerError(classifyEleven(info), info.message || info.code, "ElevenLabs");
        }
        const data = await res.json();
        // الأصوات الرسمية المدمجة فقط (premade)
        return (data.voices || [])
          .filter((v) => v.category === "premade")
          .map((v) => ({
            id: `el:${v.voice_id}`,
            provider: "elevenlabs",
            name: v.name,
            gender: (v.labels?.gender || "").toLowerCase(),
            description: v.labels?.description || v.labels?.accent || "صوت مجاني مدمج",
            previewUrl: v.preview_url || "",
          }));
      })
    );
    voicesCache.set(signature, { at: Date.now(), voices });
    if (voicesCache.size > 20) voicesCache.delete(voicesCache.keys().next().value);
    return { voices, error: null };
  } catch (e) {
    return { voices: [], error: e instanceof AppError ? e.message : String(e?.message || e) };
  }
}

// ---------------------------------------------------------------------
// نقطة الدخول
// ---------------------------------------------------------------------
export default {
  async fetch(request, env) {
    const { headers: cors, originOk } = buildCors(request, env);

    if (!originOk) {
      return json({ error: "هذا المصدر غير مسموح له باستخدام السيرفر.", code: "forbidden_origin" }, 403, cors);
    }
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: cors });
    }

    const url = new URL(request.url);
    const path = url.pathname;
    const authorized = isAuthorized(request, env);

    try {
      const serverGeminiKeys = getGeminiKeys(env);
      const serverElevenKeys = getElevenKeys(env);
      const customElevenKeys = parseCustomElevenKeys(request);

      // ----- الحالة -----
      if (path === "/" || path === "/status") {
        if (isRateLimited(request, "status", 60)) {
          throw new AppError("طلبات كثيرة. انتظر قليلاً.", "rate_limited", 429);
        }
        if (!authorized) {
          return json({ status: "online", message: "سيرفر الصوت يعمل." }, 200, cors);
        }
        const hfKeys = [...splitKeys(env.HF_TOKENS), ...splitKeys(env.HF_TOKEN)];
        return json(
          {
            status: "online",
            message: "سيرفر الصوت الاحترافي والتعبيري (ElevenLabs + Gemini) يعمل بنجاح!",
            activeElevenLabsKeys: serverElevenKeys.length,
            activeGeminiKeys: serverGeminiKeys.length,
            activeHuggingFaceKeys: hfKeys.length,
            ttsModel: String(env.GEMINI_TTS_MODEL || "").trim() || "gemini-3.8-flash-tts",
            nativeTags: String(env.TTS_NATIVE_MODE ?? "1") !== "0",
            tokenProtection: Boolean(String(env.APP_TOKEN || "").trim()),
          },
          200,
          cors
        );
      }

      // ----- معاينات (بدون رمز لأنها تُشغَّل مباشرة في عنصر الصوت) -----
      if (path === "/api/preview" && request.method === "GET") {
        if (isRateLimited(request, "preview", 60)) {
          throw new AppError("طلبات كثيرة. انتظر قليلاً.", "rate_limited", 429);
        }
        const voice = (url.searchParams.get("voice") || "").trim();
        if (GEMINI_VOICE_IDS.has(voice)) {
          return Response.redirect(`${url.origin}/previews/${encodeURIComponent(voice)}.wav`, 302);
        }
        return json({ error: "لا توجد معاينة مباشرة لهذا الصوت.", code: "bad_input" }, 403, cors);
      }

      if (path === "/api/preview-proxy" && request.method === "GET") {
        if (isRateLimited(request, "preview", 60)) {
          throw new AppError("طلبات كثيرة. انتظر قليلاً.", "rate_limited", 429);
        }
        return await handlePreviewProxy(url, cors);
      }

      // ----- كل ما يلي يتطلب الرمز السري إن كان مفعّلاً -----
      if (path.startsWith("/api/") && !authorized) {
        return json({ error: "غير مصرّح: التطبيق لا يحمل رمز الدخول الصحيح.", code: "unauthorized" }, 401, cors);
      }

      // ----- قائمة الأصوات -----
      if (path === "/api/voices" && request.method === "GET") {
        if (isRateLimited(request, "voices", 30)) {
          throw new AppError("طلبات كثيرة. انتظر قليلاً.", "rate_limited", 429);
        }
        const allKeys = [...new Set([...customElevenKeys, ...serverElevenKeys])];
        const { voices, error } = await loadElevenVoices(allKeys);
        return json(
          { elevenlabs: voices, elevenError: error, bark: [], expressive: [], gemini: GEMINI_VOICES, huggingface: [] },
          200,
          cors
        );
      }

      const generationLimit = Number(env.RATE_LIMIT_PER_MIN) || 20;

      // ----- التشكيل -----
      if (path === "/api/diacritize" && request.method === "POST") {
        if (isRateLimited(request, "gen", generationLimit)) {
          throw new AppError("طلبات كثيرة. انتظر دقيقة ثم حاول.", "rate_limited", 429);
        }
        return await handleDiacritize(request, env, serverGeminiKeys, cors);
      }

      // ----- التوليد / التحويل / الاستنساخ -----
      if (path === "/api/voice" && request.method === "POST") {
        if (isRateLimited(request, "gen", generationLimit)) {
          throw new AppError("طلبات كثيرة. انتظر دقيقة ثم حاول.", "rate_limited", 429);
        }
        return await handleVoiceRoute(request, env, serverGeminiKeys, serverElevenKeys, customElevenKeys, cors);
      }

      return new Response("Not Found", { status: 404, headers: cors });
    } catch (err) {
      return errorResponse(err, cors);
    }
  },
};

// ---------------------------------------------------------------------
// مسار المعاينة الخارجية (ElevenLabs فقط)
// ---------------------------------------------------------------------
async function handlePreviewProxy(url, cors) {
  const targetRaw = (url.searchParams.get("url") || "").trim();
  if (!targetRaw) throw new AppError("رابط المعاينة مفقود", "bad_input", 400);

  let target;
  try {
    target = new URL(targetRaw);
  } catch (_) {
    throw new AppError("رابط المعاينة غير صالح", "bad_input", 400);
  }

  const host = target.hostname;
  const isElevenHost = host === "elevenlabs.io" || host.endsWith(".elevenlabs.io");
  // معاينات ElevenLabs الرسمية تُخزَّن في حاويات eleven-public-* فقط
  const isElevenBucket = host === "storage.googleapis.com" && target.pathname.startsWith("/eleven-public-");
  if (target.protocol !== "https:" || !(isElevenHost || isElevenBucket)) {
    throw new AppError("نطاق رابط المعاينة غير مسموح به", "forbidden_origin", 403);
  }

  try {
    const upstream = await withTimeout(20_000, (signal) => fetch(target.toString(), { signal }));
    if (!upstream.ok) {
      throw new AppError(`تعذر جلب ملف المعاينة (${upstream.status})`, "busy", 502);
    }
    const declared = Number(upstream.headers.get("content-length") || 0);
    if (declared > 5 * 1024 * 1024) {
      throw new AppError("ملف المعاينة كبير جداً", "too_large", 413);
    }
    const audioBuf = await upstream.arrayBuffer();
    if (audioBuf.byteLength > 5 * 1024 * 1024) {
      throw new AppError("ملف المعاينة كبير جداً", "too_large", 413);
    }
    return new Response(audioBuf, {
      status: 200,
      headers: {
        ...cors,
        "Content-Type": detectAudioMime(audioBuf, upstream.headers.get("content-type") || "audio/mpeg"),
        "Cache-Control": "public, max-age=31536000, immutable",
      },
    });
  } catch (err) {
    if (err instanceof AppError) throw err;
    throw new AppError("فشل جلب المعاينة", err?.isTimeout ? "timeout" : "busy", 502, String(err?.message || err));
  }
}

// ---------------------------------------------------------------------
// التشكيل (Gemini نصي)
// ---------------------------------------------------------------------
async function handleDiacritize(request, env, geminiKeys, cors) {
  const body = await request.json().catch(() => {
    throw new AppError("البيانات المرسلة غير صالحة.", "bad_input", 400);
  });
  const rawText = String(body?.text || "").trim();
  const mode = body?.mode === "full" ? "full" : "essential";

  if (!rawText) throw new AppError("النص فارغ", "bad_input", 400);
  const limit = Math.max(getMaxTextChars(env), 6000);
  if (rawText.length > limit) {
    throw new AppError(`النص طويل جداً للتشكيل. الحد الأقصى ${limit} حرفاً.`, "too_large", 413);
  }

  const modeRules =
    mode === "full"
      ? `المطلوب الآن: [ضبط النطق ومخارج الحروف بالكامل]
1. ضع الحركات (فتحة، ضمة، كسرة، سكون، شدة) على **كل حرف في كل كلمة** بدون استثناء، لضبط مخارج الحروف بدقة عالية.
2. سكّن الحرف الأخير من الكلمة عند الوقف أو في الكلمات المحكية (مثل: بَيْتْ، مَرْحَباً، سَعِيدْ).
3. لا تضع تنويناً إلا في الكلمات التي يُنطق فيها التنوين فعلاً في الكلام اليومي (مثل: جِدّاً، طَبْعاً، فِعْلاً).

مثال على النتيجة المطلوبة في هذا الوضع:
النص الأصلي: "قرأت كتب كثيره والوضع ممتاز جدا"
النتيجة: "قَرَأْتْ كُتُبْ كَثِيرَهْ، وَالْوَضْعْ مُمْتَازْ جِدّاً."`
      : `المطلوب الآن: [التشكيل الضروري فقط - خفيف جداً]
1. اترك 85% إلى 90% من الكلمات **بدون أي تشكيل نهائياً**.
2. ضع حركة أو شدة **فقط** على الكلمة التي قد تُقرأ خطأ تماماً لو تُركت بدون تشكيل (مثل التمييز بين: كُتُب / كَتَب، أو مِن / مَن، أو عِلْم / عَلَم)، وأضف التنوين المتعارف عليه فقط للكلمات اليومية (مثل: جداً، طبعاً، فعلاً، دائماً).
3. لا تضع حركات على أواخر الكلمات ولا تشكّل الحروف الواضحة.

مثال على النتيجة المطلوبة في هذا الوضع:
النص الأصلي: "قرأت كتب كثيره والوضع ممتاز جدا"
النتيجة: "قرأت كُتُب كثيره، والوضع ممتاز جداً."`;

  const systemInstruction = `أنت خبير لغوي ومخرج صوتي عربي.
${modeRules}

قواعد صارمة إلزامية للوضعين:
- ممنوع منعاً باتاً تصحيح أي خطأ إملائي أو تبديل أي حرف (مثلاً لو كتب المستخدم "كثيره" بالهاء أو كلمة عامية بحروف معينة اترك حروفها كما هي تماماً بدون تعديل!).
- أضف علامات الترقيم المناسبة (، . ؟ !) فقط عند الحاجة لضبط وقفات التنفس.
- لا تحذف ولا تغيّر ولا تترجم أي وسم بين معقوفين مثل [laugh-long] أو [sigh-sad] أو [whisper] أو [pause-short]، وأبقِ كل وسم في مكانه تماماً.
- أعد النص الناتج فقط بدون أي مقدمات أو شروحات أو علامات تنصيص.`;

  const textModel = String(env.GEMINI_TEXT_MODEL || "").trim() || "gemini-3.5-flash-lite";

  const formatted = await callWithKeys("gemini", geminiKeys, (apiKey) =>
    withTimeout(30_000, async (signal) => {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(textModel)}:generateContent`,
        {
          method: "POST",
          signal,
          headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
          body: JSON.stringify({
            contents: [{ parts: [{ text: `${systemInstruction}\n\nالنص:\n${rawText}` }] }],
            generationConfig: { temperature: 0.1 },
          }),
        }
      );
      if (!res.ok) {
        const err = await readGeminiError(res);
        throw providerError(classifyGemini(err), err.message || err.apiStatus, "Gemini");
      }
      const data = await res.json();
      const parts = data?.candidates?.[0]?.content?.parts || [];
      const out = parts
        .map((p) => (typeof p?.text === "string" ? p.text : ""))
        .join("")
        .trim();
      if (!out) throw providerError("busy", "رد فارغ من Gemini", "Gemini");
      return out;
    })
  );

  return json({ text: formatted }, 200, cors);
}

// ---------------------------------------------------------------------
// /api/voice : توليد صوت من نص، أو تحويل صوت، أو استنساخ
// ---------------------------------------------------------------------
async function handleVoiceRoute(request, env, serverGeminiKeys, serverElevenKeys, customElevenKeys, cors) {
  const mergedEnv = {
    ...env,
    ALL_ELEVEN_KEYS: [...new Set([...customElevenKeys, ...serverElevenKeys])],
    ALL_GEMINI_KEYS: [...new Set(serverGeminiKeys)],
  };

  const contentType = request.headers.get("content-type") || "";
  const audioHeaders = (buffer, fallback) => ({
    ...cors,
    "Content-Type": detectAudioMime(buffer, fallback),
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  });

  if (contentType.includes("multipart/form-data")) {
    const limit = maxUploadBytes(env);
    const declared = Number(request.headers.get("content-length") || 0);
    if (declared > limit + 1024 * 1024) {
      throw new AppError("حجم الملف المرفوع كبير جداً.", "too_large", 413);
    }

    const formData = await request.formData();
    const audioFile = formData.get("audio");
    const refAudioFile = formData.get("referenceAudio");
    const targetVoice = String(formData.get("voice") || "Charon");
    const styleInstruction = String(formData.get("style") || "");
    const dialect = String(formData.get("dialect") || "");
    const cloneText = formData.get("text");

    const hasFile = (f) => f && typeof f !== "string" && typeof f.arrayBuffer === "function";
    if (!hasFile(audioFile) && !hasFile(refAudioFile)) {
      throw new AppError("يرجى إرفاق ملف صوتي أو عينة مرجعية", "bad_input", 400);
    }

    const audioBytes = hasFile(audioFile) ? await audioFile.arrayBuffer() : new ArrayBuffer(0);
    if (audioBytes.byteLength > limit) throw new AppError("الملف الصوتي كبير جداً.", "too_large", 413);

    if (hasFile(refAudioFile)) {
      const refBytes = await refAudioFile.arrayBuffer();
      if (refBytes.byteLength > limit) throw new AppError("العينة المرجعية كبيرة جداً.", "too_large", 413);

      const cloned = await handleVoiceClone({
        sourceBytes: audioBytes,
        sourceMime: (hasFile(audioFile) && audioFile.type) || "audio/webm",
        refBytes,
        refMime: refAudioFile.type || "audio/webm",
        textToSpeak: typeof cloneText === "string" ? cloneText : "",
        env: mergedEnv,
      });
      return new Response(cloned, { status: 200, headers: audioHeaders(cloned, "audio/mpeg") });
    }

    const out = await handleVoiceTransform({
      audioBytes,
      mimeType: (hasFile(audioFile) && audioFile.type) || "audio/webm",
      targetVoice,
      styleInstruction,
      dialect,
      env: mergedEnv,
    });
    return new Response(out, {
      status: 200,
      headers: audioHeaders(out, targetVoice.startsWith("el:") ? "audio/mpeg" : "audio/wav"),
    });
  }

  const body = await request.json().catch(() => {
    throw new AppError("البيانات المرسلة غير صالحة.", "bad_input", 400);
  });
  const textToSpeak = String(body?.text ?? body?.payload?.inputs ?? "").trim();
  if (!textToSpeak) throw new AppError("النص فارغ. اكتب نصاً أولاً.", "bad_input", 400);

  const voiceName = String(body?.voice || "Charon");
  const stylePrompt = String(body?.style || "");
  const dialect = String(body?.dialect || "");

  const audioBuffer = await handleTextToSpeech(textToSpeak, voiceName, stylePrompt, mergedEnv, { dialect });
  return new Response(audioBuffer, {
    status: 200,
    headers: audioHeaders(audioBuffer, voiceName.startsWith("el:") ? "audio/mpeg" : "audio/wav"),
  });
}

function detectAudioMime(buffer, fallback = "audio/mpeg") {
  if (!buffer || buffer.byteLength < 4) return fallback;
  const bytes = new Uint8Array(buffer, 0, Math.min(12, buffer.byteLength));
  if (bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46) return "audio/wav";
  if (bytes[0] === 0x4f && bytes[1] === 0x67 && bytes[2] === 0x67 && bytes[3] === 0x53) return "audio/ogg";
  if (bytes[0] === 0x66 && bytes[1] === 0x4c && bytes[2] === 0x61 && bytes[3] === 0x43) return "audio/flac";
  if ((bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33) || (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0)) {
    return "audio/mpeg";
  }
  return fallback;
}
