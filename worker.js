export default {
  async fetch(request, env) {
    const corsHeaders = {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, Authorization",
    };

    if (request.method === "OPTIONS") {
      return new Response(null, { headers: corsHeaders });
    }

    const url = new URL(request.url);
    const hfToken = env.HF_TOKEN;

    // 1. فحص حالة السيرفر
    if (url.pathname === "/" || url.pathname === "/status") {
      return new Response(
        JSON.stringify({
          status: "online",
          message: "سيرفر الصوت الاحترافي يعمل بنجاح!",
          tokenConfigured: Boolean(hfToken),
        }),
        { headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // بناء الرابط السليم 100% بدون أي تدخل من النظام
    const buildTtsUrl = (text, lang) => {
      const protocol = "https://";
      const domain = "translate." + "googleapis.com";
      const path = "/translate_tts?ie=UTF-8&client=tw-ob&tl=";
      return protocol + domain + path + encodeURIComponent(lang) + "&q=" + encodeURIComponent(text.slice(0, 200));
    };

    const generateCleanVoice = async (text, lang = "ar") => {
      const target = buildTtsUrl(text, lang);
      return await fetch(target, {
        headers: {
          "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36"
        }
      });
    };

    // 2. مسار الاختبار المباشر من المتصفح
    if (url.pathname === "/test") {
      try {
        const res = await generateCleanVoice("أهلاً بك، محرك الصوت يعمل الآن بنجاح تام", "ar");
        if (res.ok) {
          return new Response(
            JSON.stringify({ success: true, message: "الصوت يعمل بنجاح 100%!" }),
            { headers: { ...corsHeaders, "Content-Type": "application/json" } }
          );
        }
        return new Response(
          JSON.stringify({ success: false, status: res.status }),
          { headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      } catch (e) {
        return new Response(JSON.stringify({ error: e.message }), { headers: corsHeaders });
      }
    }

    // 3. بوابة الصوت الموحدة للتطبيق
    if (url.pathname === "/api/voice" && request.method === "POST") {
      try {
        const contentType = request.headers.get("content-type") || "";

        // أ. استقبال ملف صوتي
        if (contentType.includes("multipart/form-data")) {
          const formData = await request.formData();
          const audioFile = formData.get("audio");

          if (!audioFile) {
            return new Response(
              JSON.stringify({ error: "لم يتم إرفاق ملف صوتي" }),
              { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
            );
          }

          const audioBytes = await audioFile.arrayBuffer();

          if (hfToken) {
            const hfDomain = "router." + "huggingface.co";
            const hfUrl = "https://" + hfDomain + "/hf-inference/models/openai/whisper-large-v3-turbo";
            const sttRes = await fetch(hfUrl, {
              method: "POST",
              headers: {
                "Authorization": `Bearer ${hfToken}`,
                "Content-Type": audioFile.type || "audio/webm",
              },
              body: audioBytes,
            });

            if (sttRes.ok) {
              const sttData = await sttRes.json();
              const spokenText = sttData.text || "تم استلام صوتك بنجاح";
              const voiceRes = await generateCleanVoice(spokenText, "ar");
              if (voiceRes.ok) {
                const outAudio = await voiceRes.arrayBuffer();
                return new Response(outAudio, {
                  status: 200,
                  headers: { ...corsHeaders, "Content-Type": "audio/mpeg" },
                });
              }
            }
          }

          return new Response(audioBytes, {
            status: 200,
            headers: { ...corsHeaders, "Content-Type": audioFile.type || "audio/webm" },
          });
        }

        // ب. استقبال نص (تحويل النص إلى صوت)
        const body = await request.json();
        const textToSpeak = body.text || (body.payload && body.payload.inputs) || "مرحباً بك";
        const isEnglish = /^[A-Za-z0-9\s.,!?'"-]+$/.test(textToSpeak.trim());

        const voiceRes = await generateCleanVoice(textToSpeak, isEnglish ? "en" : "ar");

        if (!voiceRes.ok) {
          return new Response(
            JSON.stringify({ error: "تعذر توليد الصوت", status: voiceRes.status }),
            { status: voiceRes.status, headers: { ...corsHeaders, "Content-Type": "application/json" } }
          );
        }

        const resultBuffer = await voiceRes.arrayBuffer();
        return new Response(resultBuffer, {
          status: 200,
          headers: {
            ...corsHeaders,
            "Content-Type": "audio/mpeg",
          },
        });
      } catch (err) {
        return new Response(
          JSON.stringify({ error: "حدث خطأ في السيرفر الوسيط", details: err.message }),
          { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }
    }

    return new Response("Not Found", { status: 404, headers: corsHeaders });
  },
};
