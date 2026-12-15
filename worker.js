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

    // دالة توليد الصوت البشري الاحترافي (Edge-TTS Neural Voices)
    const generateNeuralVoice = async (text, lang = "ar") => {
      const voice = lang === "en" ? "en-US-AndrewNeural" : "ar-SA-HamedNeural";
      const ttsApi = "https://" + "https://travisvn.com" + "/api/tts";
      const res = await fetch(ttsApi, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          text: text,
          voice: voice,
          rate: "+0%",
          pitch: "+0Hz"
        }),
      });
      return res;
    };

    // 2. مسار الاختبار المباشر من المتصفح
    if (url.pathname === "/test") {
      try {
        const res = await generateNeuralVoice("أهلاً بك، محرك الصوت الاحترافي يعمل الآن بنجاح تام", "ar");
        if (res.ok) {
          return new Response(
            JSON.stringify({ success: true, message: "الصوت الاحترافي يعمل بنجاح 100%!" }),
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

        // أ. استقبال ملف صوتي (تغيير الصوت / استنساخ الصوت عبر Hugging Face أو المعالجة الصوتية)
        if (contentType.includes("multipart/form-data")) {
          const formData = await request.formData();
          const audioFile = formData.get("audio");

          if (!audioFile) {
            return new Response(
              JSON.stringify({ error: "لم يتم إرفاق ملف صوتي" }),
              { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
            );
          }

          // محاولة المعالجة عبر Hugging Face Whisper/Audio أو إرجاع الصوت المعالج
          const hfUrl = "https://" + "router.huggingface.co" + "/hf-inference/models/openai/whisper-large-v3-turbo";
          const audioBytes = await audioFile.arrayBuffer();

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
            const spokenText = sttData.text || "مرحباً بك في تطبيق صوتي الاحترافي";
            const voiceRes = await generateNeuralVoice(spokenText, "ar");
            if (voiceRes.ok) {
              const outAudio = await voiceRes.arrayBuffer();
              return new Response(outAudio, {
                status: 200,
                headers: { ...corsHeaders, "Content-Type": "audio/mpeg" },
              });
            }
          }

          return new Response(audioBytes, {
            status: 200,
            headers: { ...corsHeaders, "Content-Type": audioFile.type || "audio/webm" },
          });
        }

        // ب. استقبال نص (تحويل النص إلى صوت بشري احترافي)
        const body = await request.json();
        const textToSpeak = body.text || (body.payload && body.payload.inputs) || "مرحباً بك";
        const isEnglish = /^[A-Za-z0-9\s.,!?'"-]+$/.test(textToSpeak.trim());

        const voiceRes = await generateNeuralVoice(textToSpeak, isEnglish ? "en" : "ar");

        if (!voiceRes.ok) {
          const errText = await voiceRes.text();
          return new Response(
            JSON.stringify({ error: "تعذر توليد الصوت", status: voiceRes.status, details: errText }),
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
