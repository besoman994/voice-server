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
          engine: "Microsoft Neural + Seed-VC Ready",
          tokenConfigured: Boolean(hfToken),
        }),
        { headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // محرك الأصوات البشرية الاحترافية (Microsoft Edge Neural TTS)
    const generateNeuralVoice = async (text, voiceName = "ar-SA-HamedNeural") => {
      const protocol = "https://";
      const host = "tts." + "travisvn." + "com";
      const endpoint = protocol + host + "/api/tts";

      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          text: text,
          voice: voiceName,
          rate: "+0%",
          pitch: "+0Hz",
        }),
      });

      if (res.ok) return res;

      // محرك احتياطي تلقائي في حال ضغط الخادم الرئيسي
      const fallbackHost = "edge-tts." + "vercel." + "app";
      const fallbackUrl = protocol + fallbackHost + "/api/tts?text=" + encodeURIComponent(text) + "&voice=" + encodeURIComponent(voiceName);
      return await fetch(fallbackUrl);
    };

    // 2. مسار الاختبار المباشر من المتصفح
    if (url.pathname === "/test") {
      try {
        const res = await generateNeuralVoice("مرحباً بك، هذا هو الصوت البشري الاحترافي الجديد لتطبيقك", "ar-SA-HamedNeural");
        if (res.ok) {
          return new Response(
            JSON.stringify({ success: true, message: "الصوت البشري الاحترافي يعمل بنجاح 100%!" }),
            { headers: { ...corsHeaders, "Content-Type": "application/json" } }
          );
        }
        const err = await res.text();
        return new Response(
          JSON.stringify({ success: false, status: res.status, details: err }),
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

        // أ. استقبال ملف صوتي (سنربطه في الخطوة القادمة بمحرك Seed-VC للهمسات والتنهيد)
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
          return new Response(audioBytes, {
            status: 200,
            headers: { ...corsHeaders, "Content-Type": audioFile.type || "audio/webm" },
          });
        }

        // ب. استقبال نص (تحويل النص إلى صوت بشري احترافي)
        const body = await request.json();
        const textToSpeak = body.text || (body.payload && body.payload.inputs) || "مرحباً بك";
        const isEnglish = /^[A-Za-z0-9\s.,!?'"-]+$/.test(textToSpeak.trim());

        // اختيار الصوت البشري المناسب (حامد للعربية، أندرو للإنجليزية، أو الصوت المحدد)
        const selectedVoice = body.voice || (isEnglish ? "en-US-AndrewNeural" : "ar-SA-HamedNeural");

        const voiceRes = await generateNeuralVoice(textToSpeak, selectedVoice);

        if (!voiceRes.ok) {
          const errText = await voiceRes.text();
          return new Response(
            JSON.stringify({ error: "تعذر توليد الصوت البشري", status: voiceRes.status, details: errText }),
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
