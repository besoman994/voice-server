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
      return new Response(null, { headers: corsHeaders });
    }

    const url = new URL(request.url);
    const activeGeminiCount = [
      env.GEMINI_API_KEY,
      env.GEMINI_API_KEY_2,
      env.GEMINI_API_KEY_3,
      env.GEMINI_API_KEY_4,
      env.GEMINI_API_KEY_5,
    ].filter(Boolean).length;

    const serverElevenKeys = [
      ...(env.ELEVENLABS_API_KEYS ? env.ELEVENLABS_API_KEYS.split(",") : []),
      env.ELEVENLABS_API_KEY,
      env.ELEVENLABS_API_KEY_2,
      env.ELEVENLABS_API_KEY_3,
    ].map((k) => k && k.trim()).filter(Boolean);

        if (url.pathname === "/api/voices" && request.method === "GET") {
      const customKeysHeader = request.headers.get("X-ElevenLabs-Keys") || "";
      const customKeys = customKeysHeader.split(",").map((k) => k.trim()).filter(Boolean);
      const allKeys = [...new Set([...customKeys, ...serverElevenKeys])];

      let elevenVoices = [];
      let elevenError = null;

      if (allKeys.length > 0) {
        for (const apiKey of allKeys) {
          try {
            const protocol = "https://";
            const host = "api.elevenlabs.io";
            const res = await fetch(`${protocol}${host}/v1/voices`, {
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
              elevenError = `خطأ مفتاح ElevenLabs (${res.status})`;
            }
          } catch (e) {
            elevenError = e.message;
          }
        }
      } else {
        elevenError = "لم يتم إضافة مفتاح ElevenLabs API";
      }

      // جلب الأصوات الحية مباشرة من سيرفر Hugging Face (Microsoft Neural)
      let hfVoices = [];
      try {
        const hfUrl = "https://" + "innoai-" + "edge-tts-text-to-speech." + "hf.space/config";
        const hfHeaders = env.HF_TOKEN ? { "Authorization": `Bearer ${env.HF_TOKEN}` } : {};
        const cfgRes = await fetch(hfUrl, { headers: hfHeaders });
        if (cfgRes.ok) {
          const cfg = await cfgRes.json();
          const comp = (cfg.components || []).find(
            (c) => Array.isArray(c.props?.choices) && c.props.choices.some((ch) => String(ch).includes("Neural"))
          );
          if (comp) {
            const femaleNames = ["Amany", "Zariyah", "Salma", "Fatima", "Layla", "Noura", "Sana", "Rana", "Amina", "Heba", "Iman", "Reem", "Mouna", "Samira", "Emma", "Jenny", "Aria", "Ava"];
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

      // الباقة الرسمية الكاملة لأصوات Gemini 2.5 TTS المعتمدة من Google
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


      return new Response(
        JSON.stringify({
          status: "online",
          message: "سيرفر الصوت الاحترافي (ElevenLabs + Gemini + Neural) يعمل بنجاح!",
          activeElevenLabsKeys: serverElevenKeys.length,
          activeGeminiKeys: activeGeminiCount,
          fallbackReady: Boolean(env.HF_TOKEN),
        }),
        { headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    if (url.pathname === "/api/voices" && request.method === "GET") {
      const customKeysHeader = request.headers.get("X-ElevenLabs-Keys") || "";
      const customKeys = customKeysHeader.split(",").map((k) => k.trim()).filter(Boolean);
      const allKeys = [...new Set([...customKeys, ...serverElevenKeys])];

      let elevenVoices = [];
      let elevenError = null;

      if (allKeys.length > 0) {
        for (const apiKey of allKeys) {
          try {
            const protocol = "https://";
            const host = "api.elevenlabs.io";
            const res = await fetch(`${protocol}${host}/v1/voices`, {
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
              elevenError = `خطأ مفتاح ElevenLabs (${res.status})`;
            }
          } catch (e) {
            elevenError = e.message;
          }
        }
      } else {
        elevenError = "لم يتم إضافة مفتاح ElevenLabs API";
      }

      const geminiVoices = [
        { id: "Charon", provider: "gemini", name: "شارون - Charon", gender: "male", description: "رجل رزين وعميق ووقور" },
        { id: "Fenrir", provider: "gemini", name: "فنرير - Fenrir", gender: "male", description: "رجل قوي وحماسي وجريء" },
        { id: "Orus", provider: "gemini", name: "أوروس - Orus", gender: "male", description: "رجل إذاعي متزن وواضح" },
        { id: "Puck", provider: "gemini", name: "باك - Puck", gender: "male", description: "شاب حيوي وعفوي وسريع" },
        { id: "Enceladus", provider: "gemini", name: "إنسيلادوس - Enceladus", gender: "male", description: "رجل دافئ وهادئ للسرد" },
        { id: "Iapetus", provider: "gemini", name: "إيابيتوس - Iapetus", gender: "male", description: "رجل فخم وواضح النطق" },
        { id: "Kore", provider: "gemini", name: "كوري - Kore", gender: "female", description: "أنثى دافئة ومتزنة وواضحة" },
        { id: "Aoede", provider: "gemini", name: "أويدي - Aoede", gender: "female", description: "أنثى ناعمة وعاطفية ورقيقة" },
        { id: "Leda", provider: "gemini", name: "ليدا - Leda", gender: "female", description: "أنثى هادئة وراقية وطبيعية" },
        { id: "Zephyr", provider: "gemini", name: "زيفير - Zephyr", gender: "female", description: "فتاة شابة مشرقة وحيوية" },
        { id: "Autonoe", provider: "gemini", name: "أوتونوي - Autonoe", gender: "female", description: "أنثى ناضجة وواثقة" },
        { id: "Callirrhoe", provider: "gemini", name: "كاليروي - Callirrhoe", gender: "female", description: "أنثى سلسة ومريحة للأذن" },
      ];

      const hfVoices = [
        { id: "hf:ar-SA-HamedNeural", provider: "huggingface", name: "حامد (سعودي)", gender: "male", description: "رجل فخم وواضح - السعودية" },
        { id: "hf:ar-SY-LaithNeural", provider: "huggingface", name: "ليث (سوري)", gender: "male", description: "رجل دافئ وطبيعي - سوريا" },
        { id: "hf:ar-EG-ShakirNeural", provider: "huggingface", name: "شاكر (مصري)", gender: "male", description: "رجل إذاعي قوي - مصر" },
        { id: "hf:ar-AE-HamdanNeural", provider: "huggingface", name: "حمدان (إماراتي)", gender: "male", description: "رجل رزين - الإمارات" },
        { id: "hf:ar-JO-TaimNeural", provider: "huggingface", name: "تيم (أردني)", gender: "male", description: "شاب واضح - الأردن" },
        { id: "hf:ar-SY-AmanyNeural", provider: "huggingface", name: "أماني (سوري)", gender: "female", description: "أنثى ناعمة وواضحة - سوريا" },
        { id: "hf:ar-SA-ZariyahNeural", provider: "huggingface", name: "زارية (سعودي)", gender: "female", description: "أنثى رسمية وراقية - السعودية" },
        { id: "hf:ar-EG-SalmaNeural", provider: "huggingface", name: "سلمى (مصري)", gender: "female", description: "أنثى حيوية وعفوية - مصر" },
        { id: "hf:ar-AE-FatimaNeural", provider: "huggingface", name: "فاطمة (إماراتي)", gender: "female", description: "أنثى دافئة - الإمارات" },
        { id: "hf:ar-LB-LaylaNeural", provider: "huggingface", name: "ليلى (لبناني)", gender: "female", description: "أنثى رقيقة وطبيعية - لبنان" },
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

    if (url.pathname === "/api/voice" && request.method === "POST") {
      try {
        const customKeysHeader = request.headers.get("X-ElevenLabs-Keys") || "";
        const customKeys = customKeysHeader.split(",").map((k) => k.trim()).filter(Boolean);
        const mergedEnv = {
          ...env,
          ALL_ELEVEN_KEYS: [...new Set([...customKeys, ...serverElevenKeys])],
        };

        const contentType = request.headers.get("content-type") || "";

        if (contentType.includes("multipart/form-data")) {
          const formData = await request.formData();
          const audioFile = formData.get("audio");
          const refAudioFile = formData.get("referenceAudio");
          const targetVoice = formData.get("voice") || "Charon";
          const styleInstruction = formData.get("style") || "";

          if (!audioFile) {
            return new Response(
              JSON.stringify({ error: "لم يتم إرفاق ملف صوتي" }),
              { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
            );
          }

          const audioBytes = await audioFile.arrayBuffer();

          if (refAudioFile && typeof refAudioFile.arrayBuffer === "function") {
            const refBytes = await refAudioFile.arrayBuffer();
            const clonedAudio = await handleVoiceClone({
              sourceBytes: audioBytes,
              sourceMime: audioFile.type || "audio/webm",
              refBytes,
              refMime: refAudioFile.type || "audio/webm",
              env: mergedEnv,
            });
            return new Response(clonedAudio, {
              status: 200,
              headers: { ...corsHeaders, "Content-Type": "audio/mpeg" },
            });
          }

          const outAudio = await handleVoiceTransform({
            audioBytes,
            mimeType: audioFile.type || "audio/webm",
            targetVoice,
            styleInstruction,
            env: mergedEnv,
          });

          const outMime = targetVoice.startsWith("el:") ? "audio/mpeg" : "audio/wav";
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
        const outMime = voiceName.startsWith("el:") ? "audio/mpeg" : "audio/wav";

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
