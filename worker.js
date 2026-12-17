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
          message: "سيرفر الصوت الاحترافي والتعبيري (ElevenLabs + Gemini + Bark + CosyVoice) يعمل بنجاح!",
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

      const barkVoices = [
        { id: "bark:v2/ar_speaker_1", provider: "bark", name: "Bark Sami", gender: "male", description: "تعبيري بشري (يدعم الضحك والهمس)" },
        { id: "bark:v2/ar_speaker_2", provider: "bark", name: "Bark Zaid", gender: "male", description: "تعبيري بشري حيوي متفاعل" },
        { id: "bark:v2/ar_speaker_3", provider: "bark", name: "Bark Maya", gender: "female", description: "تعبيري بشري (يدعم الضحك والهمس)" },
        { id: "bark:v2/ar_speaker_4", provider: "bark", name: "Bark Salma", gender: "female", description: "تعبيري بشري دافئ وعفوي" },
        { id: "bark:v2/en_speaker_6", provider: "bark", name: "Bark Oliver", gender: "male", description: "English Expressive Human" },
        { id: "bark:v2/en_speaker_9", provider: "bark", name: "Bark Emma", gender: "female", description: "English Expressive Human" },
      ];

      const expressiveAiVoices = [
        { id: "cosy:ar_natural_male", provider: "cosyvoice", name: "Cosy Tareq", gender: "male", description: "عاطفي بشري متدفق بنبرات واقعية" },
        { id: "cosy:ar_natural_female", provider: "cosyvoice", name: "Cosy Layla", gender: "female", description: "عاطفي بشري رقيق وطبيعي" },
        { id: "f5:ar_expressive_1", provider: "f5tts", name: "F5 Rayan", gender: "male", description: "سريع الانفعال والتفاعل العاطفي" },
        { id: "f5:ar_expressive_2", provider: "f5tts", name: "F5 Noor", gender: "female", description: "انفعال صوتي متزن ومؤثر" },
      ];

      // قائمة ثابتة: فقط الأصوات التي لها ملف معاينة في public/previews
      // عند إضافة صوت جديد: ارفع ملف المعاينة (اسم الصوت.mp3) ثم أضف سطراً هنا
      const hfVoices = [
        { id: "hf:ar-AE-FatimaNeural", provider: "huggingface", name: "Fatima", gender: "female", description: "العربية (الإمارات)" },
        { id: "hf:ar-AE-HamdanNeural", provider: "huggingface", name: "Hamdan", gender: "male", description: "العربية (الإمارات)" },
        { id: "hf:ar-BH-AliNeural", provider: "huggingface", name: "Ali", gender: "male", description: "العربية (البحرين)" },
        { id: "hf:ar-BH-LailaNeural", provider: "huggingface", name: "Laila", gender: "female", description: "العربية (البحرين)" },
        { id: "hf:ar-DZ-AminaNeural", provider: "huggingface", name: "Amina", gender: "female", description: "العربية (الجزائر)" },
        { id: "hf:ar-DZ-IsmaelNeural", provider: "huggingface", name: "Ismael", gender: "male", description: "العربية (الجزائر)" },
        { id: "hf:ar-EG-SalmaNeural", provider: "huggingface", name: "Salma", gender: "female", description: "العربية (مصر)" },
        { id: "hf:ar-EG-ShakirNeural", provider: "huggingface", name: "Shakir", gender: "male", description: "العربية (مصر)" },
        { id: "hf:ar-IQ-BasselNeural", provider: "huggingface", name: "Bassel", gender: "male", description: "العربية (العراق)" },
        { id: "hf:ar-IQ-RanaNeural", provider: "huggingface", name: "Rana", gender: "female", description: "العربية (العراق)" },
        { id: "hf:ar-JO-SanaNeural", provider: "huggingface", name: "Sana", gender: "female", description: "العربية (الأردن)" },
        { id: "hf:ar-JO-TaimNeural", provider: "huggingface", name: "Taim", gender: "male", description: "العربية (الأردن)" },
        { id: "hf:ar-KW-FahedNeural", provider: "huggingface", name: "Fahed", gender: "male", description: "العربية (الكويت)" },
        { id: "hf:ar-KW-NouraNeural", provider: "huggingface", name: "Noura", gender: "female", description: "العربية (الكويت)" },
        { id: "hf:ar-LB-LaylaNeural", provider: "huggingface", name: "Layla", gender: "female", description: "العربية (لبنان)" },
        { id: "hf:ar-LB-RamiNeural", provider: "huggingface", name: "Rami", gender: "male", description: "العربية (لبنان)" },
        { id: "hf:ar-LY-ImanNeural", provider: "huggingface", name: "Iman", gender: "female", description: "العربية (ليبيا)" },
        { id: "hf:ar-LY-OmarNeural", provider: "huggingface", name: "Omar", gender: "male", description: "العربية (ليبيا)" },
        { id: "hf:ar-MA-JamalNeural", provider: "huggingface", name: "Jamal", gender: "male", description: "العربية (المغرب)" },
        { id: "hf:ar-MA-MounaNeural", provider: "huggingface", name: "Mouna", gender: "female", description: "العربية (المغرب)" },
        { id: "hf:ar-OM-AbdullahNeural", provider: "huggingface", name: "Abdullah", gender: "male", description: "العربية (عُمان)" },
        { id: "hf:ar-OM-AyshaNeural", provider: "huggingface", name: "Aysha", gender: "female", description: "العربية (عُمان)" },
        { id: "hf:ar-QA-AmalNeural", provider: "huggingface", name: "Amal", gender: "female", description: "العربية (قطر)" },
        { id: "hf:ar-QA-MoazNeural", provider: "huggingface", name: "Moaz", gender: "male", description: "العربية (قطر)" },
        { id: "hf:ar-SA-HamedNeural", provider: "huggingface", name: "Hamed", gender: "male", description: "العربية (السعودية)" },
        { id: "hf:ar-SA-ZariyahNeural", provider: "huggingface", name: "Zariyah", gender: "female", description: "العربية (السعودية)" },
        { id: "hf:ar-SY-AmanyNeural", provider: "huggingface", name: "Amany", gender: "female", description: "العربية (سوريا)" },
        { id: "hf:ar-SY-LaithNeural", provider: "huggingface", name: "Laith", gender: "male", description: "العربية (سوريا)" },
        { id: "hf:ar-TN-HediNeural", provider: "huggingface", name: "Hedi", gender: "male", description: "العربية (تونس)" },
        { id: "hf:ar-TN-ReemNeural", provider: "huggingface", name: "Reem", gender: "female", description: "العربية (تونس)" },
        { id: "hf:ar-YE-MaryamNeural", provider: "huggingface", name: "Maryam", gender: "female", description: "العربية (اليمن)" },
        { id: "hf:ar-YE-SalehNeural", provider: "huggingface", name: "Saleh", gender: "male", description: "العربية (اليمن)" },
        { id: "hf:en-US-AnaNeural", provider: "huggingface", name: "Ana", gender: "female", description: "English (US)" },
        { id: "hf:en-US-AndrewMultilingualNeural", provider: "huggingface", name: "Andrew Multilingual", gender: "male", description: "English (US)" },
        { id: "hf:en-US-AndrewNeural", provider: "huggingface", name: "Andrew", gender: "male", description: "English (US)" },
        { id: "hf:en-US-AriaNeural", provider: "huggingface", name: "Aria", gender: "female", description: "English (US)" },
        { id: "hf:en-US-AvaMultilingualNeural", provider: "huggingface", name: "Ava Multilingual", gender: "female", description: "English (US)" },
        { id: "hf:en-US-AvaNeural", provider: "huggingface", name: "Ava", gender: "female", description: "English (US)" },
        { id: "hf:en-US-BrianMultilingualNeural", provider: "huggingface", name: "Brian Multilingual", gender: "male", description: "English (US)" },
        { id: "hf:en-US-BrianNeural", provider: "huggingface", name: "Brian", gender: "male", description: "English (US)" },
        { id: "hf:en-US-ChristopherNeural", provider: "huggingface", name: "Christopher", gender: "male", description: "English (US)" },
        { id: "hf:en-US-EmmaMultilingualNeural", provider: "huggingface", name: "Emma Multilingual", gender: "female", description: "English (US)" },
        { id: "hf:en-US-EmmaNeural", provider: "huggingface", name: "Emma", gender: "female", description: "English (US)" },
        { id: "hf:en-US-EricNeural", provider: "huggingface", name: "Eric", gender: "male", description: "English (US)" },
        { id: "hf:en-US-GuyNeural", provider: "huggingface", name: "Guy", gender: "male", description: "English (US)" },
        { id: "hf:en-US-JennyNeural", provider: "huggingface", name: "Jenny", gender: "female", description: "English (US)" },
        { id: "hf:en-US-MichelleNeural", provider: "huggingface", name: "Michelle", gender: "female", description: "English (US)" },
        { id: "hf:en-US-RogerNeural", provider: "huggingface", name: "Roger", gender: "male", description: "English (US)" },
        { id: "hf:en-US-SteffanNeural", provider: "huggingface", name: "Steffan", gender: "male", description: "English (US)" },
      ];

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

      return new Response(
        JSON.stringify({
          elevenlabs: elevenVoices,
          elevenError,
          bark: [],
          expressive: [],
          gemini: geminiVoices,
          huggingface: hfVoices,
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
3. أضف علامات الترقيم المناسبة (، . ؟ ! ...) لضبط وقفات التنفس ونبرة الصوت، ولا تحذف أي علامات تعبيرية مثل [laughs] أو [whispers].
4. أعد النص المشكّل فقط بدون أي مقدمات أو شروحات أو علامات تنصيص.`;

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

          const outAudio = await handleVoiceTransform({
            audioBytes,
            mimeType: (audioFile && typeof audioFile !== "string" && audioFile.type) || "audio/webm",
            targetVoice,
            styleInstruction,
            env: mergedEnv,
          });

          const outMime = detectAudioMime(
            outAudio,
            targetVoice.startsWith("el:") || targetVoice.startsWith("hf:") || targetVoice.startsWith("bark:") || targetVoice.startsWith("cosy:") || targetVoice.startsWith("f5:") ? "audio/mpeg" : "audio/wav"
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
          voiceName.startsWith("el:") || voiceName.startsWith("hf:") || voiceName.startsWith("bark:") || voiceName.startsWith("cosy:") || voiceName.startsWith("f5:") ? "audio/mpeg" : "audio/wav"
        );

        return new Response(audioBuffer, {
          status: 200,
          headers: { ...corsHeaders, "Content-Type": outMime },
        });
      } catch (err) {
        return new Response(
          JSON.stringify({ error: "تعذر معالجة الصوت",details: err.message }),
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
