import { handleTextToSpeech } from "./tts.js";
import { handleVoiceTransform } from "./voice-changer.js";
import { handleVoiceClone } from "./voice-cloner.js";

export default {
  async fetch(request, env) {
    const corsHeaders = {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, Authorization, X-ElevenLabs-Keys",
    };

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders });
    }

    const url = new URL(request.url);

    const serverGeminiKeys = [
      ...(env.GEMINI_API_KEYS ? env.GEMINI_API_KEYS.split(",") : []),
      env.GEMINI_API_KEY,
    ].map((k) => k && k.trim()).filter(Boolean);

    const serverElevenKeys = [
      ...(env.ELEVENLABS_API_KEYS ? env.ELEVENLABS_API_KEYS.split(",") : []),
      env.ELEVENLABS_API_KEY,
      env.ELEVENLABS_API_KEY_2,
      env.ELEVENLABS_API_KEY_3,
    ].map((k) => k && k.trim()).filter(Boolean);

    const customKeysHeader = request.headers.get("X-ElevenLabs-Keys") || "";
    const customElevenKeys = customKeysHeader
      .split(",")
      .map((k) => k.trim())
      .filter(Boolean);

    if (url.pathname === "/" || url.pathname === "/status") {
      return new Response(
        JSON.stringify({
          status: "online",
          message: "سيرفر الصوت الاحترافي (ElevenLabs + Gemini + Neural) يعمل بنجاح!",
          activeElevenLabsKeys: serverElevenKeys.length,
          activeGeminiKeys: serverGeminiKeys.length,
          fallbackReady: Boolean(env.HF_TOKEN),
        }),
        { headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    if (url.pathname === "/api/voices" && request.method === "GET") {
      const allKeys = [...new Set([...customElevenKeys, ...serverElevenKeys])];

      let elevenVoices = [];
      let elevenError = null;

      if (allKeys.length > 0) {
        for (const apiKey of allKeys) {
          try {
            const res = await fetch("https://api.elevenlabs.io/v1/voices", {
              headers: { "xi-api-key": apiKey },
            });
            if (res.ok) {
              const data = await res.json();
              elevenVoices = (data.voices || []).map((v) => ({
                id: `el:${v.voice_id}`,
                provider: "elevenlabs",
                name: v.name,
                gender: (v.labels?.gender || "").toLowerCase(),
                description: v.labels?.description || v.labels?.accent || v.category || "صوت رسمي",
                previewUrl: v.preview_url || "",
              }));
              elevenError = null;
              break;
            } else {
              const errText = await res.text().catch(() => "");
              let errDetail = "";
              try {
                const parsed = JSON.parse(errText);
                errDetail = parsed?.detail?.message || parsed?.detail || parsed?.message || "";
              } catch (_) {
                errDetail = errText;
              }
              elevenError = errDetail
                ? `خطأ مفتاح ElevenLabs (${res.status}): ${errDetail}`
                : `خطأ مفتاح ElevenLabs (${res.status})`;
            }
          } catch (e) {
            elevenError = e.message;
          }
        }
      } else {
        elevenError = "لم يتم إضافة مفتاح ElevenLabs API";
      }

      let hfVoices = [];
      try {
        const hfUrl = "https://innoai-edge-tts-text-to-speech.hf.space/config";
        const hfHeaders = env.HF_TOKEN ? { "Authorization": `Bearer ${env.HF_TOKEN}` } : {};
        const cfgRes = await fetch(hfUrl, { headers: hfHeaders });
        if (cfgRes.ok) {
          const cfg = await cfgRes.json();
          const comp = (cfg.components || []).find(
            (c) => Array.isArray(c.props?.choices) && c.props.choices.some((ch) => String(ch).includes("Neural"))
          );
          if (comp) {
            const femaleNames = [
              "Amany", "Zariyah", "Salma", "Fatima", "Layla", "Noura",
              "Sana", "Rana", "Amina", "Heba", "Iman", "Reem",
              "Mouna", "Samira", "Emma", "Jenny", "Aria", "Ava",
            ];
            hfVoices = comp.props.choices
              .map((choice) => {
                const raw = Array.isArray(choice) ? choice[0] : String(choice);
                const shortId = raw.split(" - ")[0].trim();
                const desc = raw.includes(" - ") ? raw.split(" - ")[1].trim() : shortId;
                const isFemale = femaleNames.some((fn) => shortId.includes(fn));
                return {
                  id: `hf:${shortId}`,
                  provider: "huggingface",
                  name: shortId.replace("Neural", ""),
                  gender: isFemale ? "female" : "male",
                  description: desc,
                };
              })
              .filter((v) => v.id.startsWith("hf:ar-") || v.id.startsWith("hf:en-US-"));
          }
        }
      } catch (_) {}

      if (hfVoices.length === 0) {
        hfVoices = [
          { id: "hf:ar-SA-HamedNeural", provider: "huggingface", name: "حامد (سعودي)", gender: "male", description: "Arabic (Saudi Arabia)" },
          { id: "hf:ar-SY-LaithNeural", provider: "huggingface", name: "ليث (سوري)", gender: "male", description: "Arabic (Syria)" },
          { id: "hf:ar-EG-ShakirNeural", provider: "huggingface", name: "شاكر (مصري)", gender: "male", description: "Arabic (Egypt)" },
          { id: "hf:ar-AE-HamdanNeural", provider: "huggingface", name: "حمدان (إماراتي)", gender: "male", description: "Arabic (UAE)" },
          { id: "hf:ar-SY-AmanyNeural", provider: "huggingface", name: "أماني (سوري)", gender: "female", description: "Arabic (Syria)" },
          { id: "hf:ar-SA-ZariyahNeural", provider: "huggingface", name: "زارية (سعودي)", gender: "female", description: "Arabic (Saudi Arabia)" },
          { id: "hf:ar-EG-SalmaNeural", provider: "huggingface", name: "سلمى (مصري)", gender: "female", description: "Arabic (Egypt)" },
          { id: "hf:ar-AE-FatimaNeural", provider: "huggingface", name: "فاطمة (إماراتي)", gender: "female", description: "Arabic (UAE)" },
        ];
      }

      const geminiVoices = [
        { id: "Charon", provider: "gemini", name: "Charon (شارون)", gender: "male", description: "رجل رزين وعميق ووقور" },
        { id: "Fenrir", provider: "gemini", name: "Fenrir (فنرير)", gender: "male", description: "رجل قوي وحماسي وجريء" },
        { id: "Orus", provider: "gemini", name: "Orus (أوروس)", gender: "male", description: "رجل إذاعي متزن وواضح" },
        { id: "Puck", provider: "gemini", name: "Puck (باك)", gender: "male", description: "شاب حيوي وعفوي وسريع" },
        { id: "Enceladus", provider: "gemini", name: "Enceladus (إنسيلادوس)", gender: "male", description: "رجل دافئ وهادئ للسرد" },
        { id: "Iapetus", provider: "gemini", name: "Iapetus (إيابيتوس)", gender: "male", description: "رجل فخم وواضح النطق" },
        { id: "Alnilam", provider: "gemini", name: "Alnilam (النظام)", gender: "male", description: "رجل حازم وواثق" },
        { id: "Algenib", provider: "gemini", name: "Algenib (الجنب)", gender: "male", description: "رجل عميق الرنين" },
        { id: "Algieba", provider: "gemini", name: "Algieba (الجبهة)", gender: "male", description: "رجل سلس ومريح" },
        { id: "Achird", provider: "gemini", name: "Achird (أشيرد)", gender: "male", description: "شاب ودود وطبيعي" },
        { id: "Rasalgethi", provider: "gemini", name: "Rasalgethi (رأس الجاثي)", gender: "male", description: "رجل إخباري وثائقي" },
        { id: "Sadaltager", provider: "gemini", name: "Sadaltager (سعد التاجر)", gender: "male", description: "رجل معرفي وهادئ" },
        { id: "Schedar", provider: "gemini", name: "Schedar (الصدر)", gender: "male", description: "رجل متوازن وواضح" },
        { id: "Umbriel", provider: "gemini", name: "Umbriel (أومبريل)", gender: "male", description: "رجل هادئ ومسترخٍ" },
        { id: "Zubenelgenubi", provider: "gemini", name: "Zubenelgenubi (الزبانى)", gender: "male", description: "رجل عفوي وطبيعي" },
        { id: "Kore", provider: "gemini", name: "Kore (كوري)", gender: "female", description: "أنثى دافئة ومتزنة وواضحة" },
        { id: "Aoede", provider: "gemini", name: "Aoede (أويدي)", gender: "female", description: "أنثى ناعمة وعاطفية ورقيقة" },
        { id: "Leda", provider: "gemini", name: "Leda (ليدا)", gender: "female", description: "أنثى هادئة وراقية وطبيعية" },
        { id: "Zephyr", provider: "gemini", name: "Zephyr (زيفير)", gender: "female", description: "فتاة شابة مشرقة وحيوية" },
        { id: "Autonoe", provider: "gemini", name: "Autonoe (أوتونوي)", gender: "female", description: "أنثى ناضجة وواثقة" },
        { id: "Callirrhoe", provider: "gemini", name: "Callirrhoe (كاليروي)", gender: "female", description: "أنثى سلسة ومريحة للأذن" },
        { id: "Despina", provider: "gemini", name: "Despina (ديسبينا)", gender: "female", description: "أنثى ناعمة وانسيابية" },
        { id: "Erinome", provider: "gemini", name: "Erinome (إرينومي)", gender: "female", description: "أنثى واضحة النطق" },
        { id: "Gacrux", provider: "gemini", name: "Gacrux (جاكروكس)", gender: "female", description: "أنثى ناضجة ورصينة" },
        { id: "Laomedeia", provider: "gemini", name: "Laomedeia (لاوميديا)", gender: "female", description: "فتاة مرحة وحيوية" },
        { id: "Pulcherrima", provider: "gemini", name: "Pulcherrima (بولكيريما)", gender: "female", description: "أنثى معبرة وحماسية" },
        { id: "Sadachbia", provider: "gemini", name: "Sadachbia (سعد الأخبية)", gender: "female", description: "أنثى حيوية وطبيعية" },
        { id: "Sulafat", provider: "gemini", name: "Sulafat (السلحفاة)", gender: "female", description: "أنثى دافئة وحنونة" },
        { id: "Vindemiatrix", provider: "gemini", name: "Vindemiatrix (العواء)", gender: "female", description: "أنثى لطيفة وهادئة" },
      ];

      return new Response(
        JSON.stringify({
          elevenlabs: elevenVoices,
          elevenError,
          gemini: geminiVoices,
          huggingface: hfVoices,
        }),
        { headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // وسيط مجاني لجلب عينات المعاينة الجاهزة لـ ElevenLabs بدون استهلاك رصيد
    if (url.pathname === "/api/preview-proxy" && request.method === "GET") {
      const targetRaw = (url.searchParams.get("url") || "").trim();
      if (!targetRaw) {
        return new Response(
          JSON.stringify({ error: "رابط المعاينة مفقود" }),
          { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      let targetUrl;
      try {
        targetUrl = new URL(targetRaw);
      } catch (_) {
        return new Response(
          JSON.stringify({ error: "رابط المعاينة غير صالح" }),
          { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      const allowedHosts = [
        "storage.googleapis.com",
        "storage.cloud.google.com",
        "elevenlabs.io",
      ];
      const hostAllowed =
        targetUrl.protocol === "https:" &&
        allowedHosts.some(
          (h) => targetUrl.hostname === h || targetUrl.hostname.endsWith(`.${h}`)
        );

      if (!hostAllowed) {
        return new Response(
          JSON.stringify({ error: "نطاق رابط المعاينة غير مسموح به" }),
          { status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      let cache = null;
      let cacheKey = null;
      try {
        cache = caches.default;
        cacheKey = new Request(url.toString(), { method: "GET" });
        const cached = await cache.match(cacheKey);
        if (cached) {
          return cached;
        }
      } catch (_) {}

      try {
        const upstream = await fetch(targetUrl.toString());
        if (!upstream.ok) {
          return new Response(
            JSON.stringify({ error: `تعذر جلب ملف المعاينة (${upstream.status})` }),
            { status: upstream.status, headers: { ...corsHeaders, "Content-Type": "application/json" } }
          );
        }

        const audioBuf = await upstream.arrayBuffer();
        const outMime = detectAudioMime(
          audioBuf,
          upstream.headers.get("content-type") || "audio/mpeg"
        );

        const response = new Response(audioBuf, {
          status: 200,
          headers: {
            ...corsHeaders,
            "Content-Type": outMime,
            "Cache-Control": "public, max-age=31536000, immutable",
          },
        });
        if (cache && cacheKey) {
          try {
            await cache.put(cacheKey, response.clone());
          } catch (_) {}
        }
        return response;
      } catch (err) {
        return new Response(
          JSON.stringify({ error: `فشل جلب المعاينة: ${err.message}` }),
          { status: 502, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }
    }

    if (url.pathname === "/api/preview" && request.method === "GET") {
      const voice = url.searchParams.get("voice") || "Charon";
      let cache = null;
      let cacheKey = null;

      try {
        cache = caches.default;
        cacheKey = new Request(url.toString(), { method: "GET" });
        const cachedResponse = await cache.match(cacheKey);
        if (cachedResponse) {
          return cachedResponse;
        }
      } catch (_) {}

      try {
        const previewEnv = {
          ...env,
          ALL_ELEVEN_KEYS: [...new Set([...customElevenKeys, ...serverElevenKeys])],
          ALL_GEMINI_KEYS: [...new Set(serverGeminiKeys)],
        };
        const sampleText = "مرحباً بك في سيلا فويس، هذا نموذج تجريبي لصوتي.";
        const audioBuffer = await handleTextToSpeech(sampleText, voice, "", previewEnv);
        const outMime = detectAudioMime(
          audioBuffer,
          voice.startsWith("el:") || voice.startsWith("hf:") ? "audio/mpeg" : "audio/wav"
        );
        const response = new Response(audioBuffer, {
          status: 200,
          headers: {
            ...corsHeaders,
            "Content-Type": outMime,
            "Cache-Control": "public, max-age=31536000, immutable",
          },
        });
        if (cache && cacheKey) {
          try {
            await cache.put(cacheKey, response.clone());
          } catch (_) {}
        }
        return response;
      } catch (err) {
        return new Response(
          JSON.stringify({ error: err.message }),
          { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }
    }

    if (url.pathname === "/api/diacritize" && request.method === "POST") {
      try {
        const body = await request.json();
        const rawText = (body.text || "").trim();
        const dialect = body.dialect || "طبيعي محكي";

        if (!rawText) {
          return new Response(
            JSON.stringify({ error: "النص فارغ" }),
            { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
          );
        }

        if (serverGeminiKeys.length === 0) {
          return new Response(
            JSON.stringify({ error: "لم يتم ضبط مفاتيح Gemini في السيرفر" }),
            { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
          );
        }

        const systemInstruction = `أنت خبير لغوي ومخرج صوتي متخصص في تحويل النصوص العربية لتُقرأ بأسلوب (${dialect}) طبيعي وواقعي بعيداً عن الفصحى المتكلفة.
قواعد التشكيل الإلزامية:
1. سكّن أواخر الكلمات (استخدم السكون أو اترك الحرف الأخير بدون حركة إعرابية) تماماً كما ينطقها المتحدث الطبيعي في الحياة اليومية والبودكاست، وتجنب تنوين النصب والرفع الفصيح إلا في الكلمات التي تُنطق منوّنة في الكلام اليومي (مثل: جداً، فعلاً، طبعاً، دائماً).
2. ضع الحركات والشدّات على أوائل وأواسط الكلمات فقط حيثما يلزم لمنع اللبس وضمان نطق الكلمة بلكنة طبيعية صحيحة (مثل التمييز بين كَتَبَ وكُتُب).
3. أضف علامات الترقيم المناسبة (، . ؟ ! ...) لضبط وقفات التنفس ونبرة الصوت.
4. أعد النص المشكّل فقط بدون أي مقدمات أو شروحات أو علامات تنصيص.`;

        let lastErr = "تعذر تشكيل النص";
        for (const apiKey of serverGeminiKeys) {
          try {
            const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent?key=${encodeURIComponent(apiKey)}`;

            const res = await fetch(endpoint, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                contents: [{ parts: [{ text: `${systemInstruction}\n\nالنص:\n${rawText}` }] }],
              }),
            });

            if (!res.ok) {
              const errData = await res.json().catch(() => ({}));
              lastErr = errData.error?.message || `خطأ Gemini (${res.status})`;
              continue;
            }

            const data = await res.json();
            const formattedText = data.candidates?.[0]?.content?.parts?.[0]?.text;
            if (formattedText && formattedText.trim()) {
              return new Response(
                JSON.stringify({ text: formattedText.trim() }),
                { headers: { ...corsHeaders, "Content-Type": "application/json" } }
              );
            }
          } catch (e) {
            lastErr = e.message;
          }
        }

        return new Response(
          JSON.stringify({ error: lastErr }),
          { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      } catch (err) {
        return new Response(
          JSON.stringify({ error: err.message }),
          { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }
    }

    if (url.pathname === "/api/voice" && request.method === "POST") {
      try {
        const mergedEnv = {
          ...env,
          ALL_ELEVEN_KEYS: [...new Set([...customElevenKeys, ...serverElevenKeys])],
          ALL_GEMINI_KEYS: [...new Set(serverGeminiKeys)],
        };

        const contentType = request.headers.get("content-type") || "";

        if (contentType.includes("multipart/form-data")) {
          const formData = await request.formData();
          const audioFile = formData.get("audio");
          const refAudioFile = formData.get("referenceAudio");
          const targetVoice = formData.get("voice") || "Charon";
          const styleInstruction = formData.get("style") || "";
          const cloneText = formData.get("text") || "";

          if (!audioFile && !refAudioFile) {
            return new Response(
              JSON.stringify({ error: "يرجى إرفاق ملف صوتي أو عينة مرجعية" }),
              { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
            );
          }

          const audioBytes =
            audioFile && typeof audioFile.arrayBuffer === "function"
              ? await audioFile.arrayBuffer()
              : new ArrayBuffer(0);

          if (refAudioFile && typeof refAudioFile.arrayBuffer === "function") {
            const refBytes = await refAudioFile.arrayBuffer();
            const clonedAudio = await handleVoiceClone({
              sourceBytes: audioBytes,
              sourceMime: (audioFile && typeof audioFile !== "string" && audioFile.type) || "audio/webm",
              refBytes,
              refMime: refAudioFile.type || "audio/webm",
              textToSpeak: typeof cloneText === "string" ? cloneText : "",
              env: mergedEnv,
            });
            const outMime = detectAudioMime(clonedAudio, "audio/mpeg");
            return new Response(clonedAudio, {
              status: 200,
              headers: { ...corsHeaders, "Content-Type": outMime },
            });
          }

          const outAudio = await handleVoiceTransform({
            audioBytes,
            mimeType: (audioFile && typeof audioFile !== "string" && audioFile.type) || "audio/webm",
            targetVoice,
            styleInstruction,
            env: mergedEnv,
          });

          const outMime = detectAudioMime(
            outAudio,
            targetVoice.startsWith("el:") || targetVoice.startsWith("hf:") ? "audio/mpeg" : "audio/wav"
          );
          return new Response(outAudio, {
            status: 200,
            headers: { ...corsHeaders, "Content-Type": outMime },
          });
        }

        const body = await request.json();
        const textToSpeak = body.text || (body.payload && body.payload.inputs) || "مرحباً بك";
        const voiceName = body.voice || "Charon";
        const stylePrompt = body.style || "";

        const audioBuffer = await handleTextToSpeech(textToSpeak, voiceName, stylePrompt, mergedEnv);
        const outMime = detectAudioMime(
          audioBuffer,
          voiceName.startsWith("el:") || voiceName.startsWith("hf:") ? "audio/mpeg" : "audio/wav"
        );

        return new Response(audioBuffer, {
          status: 200,
          headers: { ...corsHeaders, "Content-Type": outMime },
        });
      } catch (err) {
        return new Response(
          JSON.stringify({ error: "تعذر معالجة الصوت", details: err.message }),
          { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }
    }

    return new Response("Not Found", { status: 404, headers: corsHeaders });
  },
};

function detectAudioMime(buffer, fallback = "audio/mpeg") {
  if (!buffer || buffer.byteLength < 4) return fallback;
  const bytes = new Uint8Array(buffer, 0, Math.min(12, buffer.byteLength));
  // RIFF -> WAV
  if (bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46) {
    return "audio/wav";
  }
  // OggS -> OGG
  if (bytes[0] === 0x4f && bytes[1] === 0x67 && bytes[2] === 0x67 && bytes[3] === 0x53) {
    return "audio/ogg";
  }
  // fLaC -> FLAC
  if (bytes[0] === 0x66 && bytes[1] === 0x4c && bytes[2] === 0x61 && bytes[3] === 0x43) {
    return "audio/flac";
  }
  // ID3 or MPEG sync -> MP3
  if (
    (bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33) ||
    (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0)
  ) {
    return "audio/mpeg";
  }
  return fallback;
}
