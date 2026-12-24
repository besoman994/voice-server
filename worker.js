import { handleTextToSpeech } from "./tts.js";
import { handleVoiceTransform } from "./voice-changer.js";
import { handleVoiceClone } from "./voice-cloner.js";

export default {
  async fetch(request, env) {
    const corsHeaders = {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, Authorization, X-ElevenLabs-Keys",
      "Access-Control-Expose-Headers": "X-Transcribed-Text",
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

    const serverHfKeys = [
      ...(env.HF_TOKENS ? env.HF_TOKENS.split(",") : []),
      env.HF_TOKEN,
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
          message: "سيرفر الصوت الاحترافي والتعبيري (ElevenLabs + Gemini) يعمل بنجاح!",
          activeElevenLabsKeys: serverElevenKeys.length,
          activeGeminiKeys: serverGeminiKeys.length,
          activeHuggingFaceKeys: serverHfKeys.length,
          fallbackReady: serverHfKeys.length > 0,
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
              elevenVoices = (data.voices || [])
                .filter((v) => v.category === "premade")
                .map((v) => ({
                  id: `el:${v.voice_id}`,
                  provider: "elevenlabs",
                  name: v.name,
                  gender: (v.labels?.gender || "").toLowerCase(),
                  description: v.labels?.description || v.labels?.accent || "صوت مجاني مدمج",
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

      const geminiVoices = [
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
        { id: "Sadachbia", provider: "gemini", name: "Sadachbia", gender: "male", description: "شاب حيوي وطبيعي" },
        { id: "Pulcherrima", provider: "gemini", name: "Pulcherrima", gender: "male", description: "رجل معبر وحماسي" },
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
        { id: "Sulafat", provider: "gemini", name: "Sulafat", gender: "female", description: "أنثى دافئة وحنونة" },
        { id: "Vindemiatrix", provider: "gemini", name: "Vindemiatrix", gender: "female", description: "أنثى لطيفة وهادئة" },
      ];

      return new Response(
        JSON.stringify({
          elevenlabs: elevenVoices,
          elevenError,
          bark: [],
          expressive: [],
          gemini: geminiVoices,
          huggingface: [],
        }),
        { headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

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
      const voice = (url.searchParams.get("voice") || "").trim();
      if (voice && !voice.startsWith("el:") && !voice.startsWith("hf:") && !voice.startsWith("bark:") && !voice.startsWith("cosy:") && !voice.startsWith("f5:")) {
        return Response.redirect(`${url.origin}/previews/${encodeURIComponent(voice)}.wav`, 302);
      }
      return new Response(
        JSON.stringify({ error: "تم إيقاف التوليد المباشر للمعاينة لتوفير رصيد المفاتيح." }),
        { status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    if (url.pathname === "/api/diacritize" && request.method === "POST") {
      try {
        const body = await request.json();
        const rawText = (body.text || "").trim();
        const mode = body.mode === "full" ? "full" : "essential";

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

        const modeRules = mode === "full"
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
- لا تحذف ولا تغيّر ولا تترجم أي وسم بين معقوفين مثل [short pause] أو [laughing] أو [whispers]، وأبقِ كل وسم في مكانه تماماً.
- أعد النص الناتج فقط بدون أي مقدمات أو شروحات أو علامات تنصيص.`;

        const textModel = env.GEMINI_TEXT_MODEL || "gemini-3.5-flash-lite";
        let lastErr = "تعذر تشكيل النص";
        for (const apiKey of serverGeminiKeys) {
          try {
            const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${textModel}:generateContent?key=${encodeURIComponent(apiKey)}`;

            const res = await fetch(endpoint, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                contents: [{ parts: [{ text: `${systemInstruction}\n\nالنص:\n${rawText}` }] }],
                generationConfig: {
                  temperature: 0.1,
                },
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

    if (url.pathname === "/api/dialect" && request.method === "POST") {
      try {
        const body = await request.json();
        const rawText = (body.text || "").trim();
        const dialect = String(body.dialect || "").trim().toLowerCase();

        if (!rawText) {
          return new Response(
            JSON.stringify({ error: "النص فارغ" }),
            { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
          );
        }

        const dialectInstructions = {
          syrian:
            "حوّل النص إلى اللهجة الشامية السورية الطبيعية اليومية (مثل: شلونك، هلق، بدي، ليش، كتير، شو، منيح، عم، ما بدي، يا زلمة) وبأسلوب سلس ومناسب للإلقاء الصوتي، دون خلطها بالمصرية أو الخليجية أو العراقية.",
          lebanese:
            "حوّل النص إلى اللهجة اللبنانية الطبيعية اليومية الراقية (مثل: كيفك، هلّق، بدي، شو، كتير، منيح، مش، عم، عن جد، يلا) وبإيقاع لبناني أصيل يختلف عن السوري، ومناسب للإلقاء الصوتي.",
          iraqi:
            "حوّل النص إلى اللهجة العراقية الطبيعية اليومية (مثل: شلونك، هسه، أريد، شنو، كلش، زين، ماكو، هيج، ليش، چا/جا حسب السياق الطبيعي السهل النطق) وبأسلوب واضح ومفهوم للإلقاء الصوتي.",
          egyptian:
            "حوّل النص إلى اللهجة المصرية القاهرية الطبيعية اليومية (مثل: إزيك، دلوقتي، عايز، إيه، قوي، كويس، مش، عشان، كده، بجد) وبأسلوب حيوي ومناسب للإلقاء الصوتي.",
          gulf:
            "حوّل النص إلى اللهجة الخليجية البيضاء الطبيعية اليومية (مثل: شلونك، الحين، أبي/أبغى، وش، وايد/مرة، زين، ما، عشان، ترى، يا الغالي) وبأسلوب واضح ومناسب للإلقاء الصوتي.",
          msa:
            "حوّل النص إلى اللغة العربية الفصحى المعاصرة السهلة والواضحة والمناسبة للتعليق الصوتي.",
        };

        const targetRule = dialectInstructions[dialect];
        if (!targetRule) {
          return new Response(
            JSON.stringify({ error: "اللهجة المطلوبة غير مدعومة" }),
            { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
          );
        }

        if (serverGeminiKeys.length === 0) {
          return new Response(
            JSON.stringify({ error: "لم يتم ضبط مفاتيح Gemini في السيرفر" }),
            { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
          );
        }

        const systemInstruction = `أنت كاتب سيناريو ومحاور عربي خبير باللهجات المحكية والإلقاء الصوتي.
${targetRule}

قواعد صارمة إلزامية:
- حافظ على نفس المعنى والرسالة والمشاعر بدقة بدون حذف أفكار أو إضافة جمل من عندك.
- حافظ على أسماء الأشخاص والمنتجات والعلامات التجارية كما هي (مثل Sylla Voice).
- حافظ على التذكير والتأنيث كما في النص الأصلي تماماً.
- لا تحذف ولا تغيّر ولا تترجم أي وسم بين معقوفين مثل [short pause] أو [long pause] أو [laughing] أو [whispers] أو [pause 1s]، وأبقِ كل وسم في مكانه الصحيح.
- استخدم علامات الترقيم العربية (، . ؟ ! ...) بشكل طبيعي لضبط الإيقاع والوقفات.
- ضع تشكيلاً خفيفاً جداً فقط على الكلمات العامية التي قد يُخطئ القارئ الصوتي في نطقها.
- أعد النص الناتج فقط بدون أي مقدمات أو شروحات أو علامات تنصيص.`;

        const textModel = env.GEMINI_TEXT_MODEL || "gemini-3.5-flash-lite";
        let lastErr = "تعذر تحويل اللهجة";
        for (const apiKey of serverGeminiKeys) {
          try {
            const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${textModel}:generateContent?key=${encodeURIComponent(apiKey)}`;

            const res = await fetch(endpoint, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                contents: [{ parts: [{ text: `${systemInstruction}\n\nالنص:\n${rawText}` }] }],
                generationConfig: {
                  temperature: 0.3,
                },
              }),
            });

            if (!res.ok) {
              const errData = await res.json().catch(() => ({}));
              lastErr = errData.error?.message || `خطأ Gemini (${res.status})`;
              continue;
            }

            const data = await res.json();
            const convertedText = data.candidates?.[0]?.content?.parts?.[0]?.text;
            if (convertedText && convertedText.trim()) {
              return new Response(
                JSON.stringify({ text: convertedText.trim() }),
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
          HF_TOKEN: serverHfKeys[0] || env.HF_TOKEN,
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

          const { audioBuffer: outAudio, transcribedText } = await handleVoiceTransform({
            audioBytes,
            mimeType: (audioFile && typeof audioFile !== "string" && audioFile.type) || "audio/webm",
            targetVoice,
            styleInstruction,
            env: mergedEnv,
          });

          const outMime = detectAudioMime(
            outAudio,
            targetVoice.startsWith("el:") ? "audio/mpeg" : "audio/wav"
          );
          const responseHeaders = { ...corsHeaders, "Content-Type": outMime };
          if (transcribedText) {
            try {
              responseHeaders["X-Transcribed-Text"] = encodeURIComponent(transcribedText.slice(0, 1500));
            } catch (_) {}
          }
          return new Response(outAudio, {
            status: 200,
            headers: responseHeaders,
          });
        }

        const body = await request.json();
        const textToSpeak = body.text || (body.payload && body.payload.inputs) || "مرحباً بك";
        const voiceName = body.voice || "Charon";
        const stylePrompt = body.style || "";

        const audioBuffer = await handleTextToSpeech(textToSpeak, voiceName, stylePrompt, mergedEnv);
        const outMime = detectAudioMime(
          audioBuffer,
          voiceName.startsWith("el:") ? "audio/mpeg" : "audio/wav"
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
  if (bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46) {
    return "audio/wav";
  }
  if (bytes[0] === 0x4f && bytes[1] === 0x67 && bytes[2] === 0x67 && bytes[3] === 0x53) {
    return "audio/ogg";
  }
  if (bytes[0] === 0x66 && bytes[1] === 0x4c && bytes[2] === 0x61 && bytes[3] === 0x43) {
    return "audio/flac";
  }
  if (
    (bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33) ||
    (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0)
  ) {
    return "audio/mpeg";
  }
  return fallback;
}
