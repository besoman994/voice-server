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

    // دالة ذكية تقرأ قائمة الأصوات الحقيقية من مساحة innoai/Edge-TTS-Text-to-Speech ثم تولّد الصوت
    const callVerifiedEdgeTts = async (text, preferEnglish = false) => {
      const protocol = "https://";
      const baseUrl = protocol + "innoai-" + "edge-tts-text-to-speech." + "hf.space";
      const authHeaders = hfToken ? { "Authorization": `Bearer ${hfToken}` } : {};

      // قراءة إعدادات المساحة للحصول على اسم الصوت المطابق 100% للقائمة
      let selectedVoice = preferEnglish
        ? "en-US-AndrewNeural - English (United States)"
        : "ar-SA-HamedNeural - Arabic (Saudi Arabia)";

      try {
        const cfgRes = await fetch(baseUrl + "/config", { headers: authHeaders });
        if (cfgRes.ok) {
          const cfg = await cfgRes.json();
          const comp = (cfg.components || []).find(
            (c) => c.props && Array.isArray(c.props.choices) && c.props.choices.some((ch) => String(ch).includes("Neural"))
          );
          if (comp) {
            const choices = comp.props.choices.map((c) => (Array.isArray(c) ? c[0] : c));
            const match = choices.find((c) =>
              preferEnglish ? String(c).includes("en-US-Andrew") || String(c).includes("en-US-Jenny") : String(c).includes("ar-SA-Hamed") || String(c).includes("ar-")
            );
            if (match) selectedVoice = match;
          }
        }
      } catch (_) {}

      // إرسال الطلب بالمعاملات الصحيحة
      const initRes = await fetch(baseUrl + "/gradio_api/call/tts_interface", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...authHeaders,
        },
        body: JSON.stringify({
          data: [text, selectedVoice, 0, 0]
        }),
      });

      if (!initRes.ok) {
        const errText = await initRes.text();
        throw new Error(`فشل بدء الطلب (${initRes.status}): ${errText}`);
      }

      const initData = await initRes.json();
      const eventId = initData.event_id;

      const resultRes = await fetch(baseUrl + `/gradio_api/call/tts_interface/${eventId}`, {
        headers: authHeaders,
      });

      const streamText = await resultRes.text();
      const lines = streamText.split("\n");
      let audioUrl = null;

      for (const line of lines) {
        if (line.startsWith("data: ")) {
          try {
            const parsed = JSON.parse(line.slice(6));
            if (Array.isArray(parsed) && parsed[0]) {
              audioUrl = typeof parsed[0] === "string" ? parsed[0] : parsed[0].url;
            }
          } catch (_) {}
        }
      }

      if (!audioUrl) {
        throw new Error(`الصوت المختار: ${selectedVoice} | رد المساحة: ${streamText.slice(0, 250)}`);
      }

      if (audioUrl.startsWith("/")) {
        audioUrl = baseUrl + audioUrl;
      }

      return await fetch(audioUrl, { headers: authHeaders });
    };

    // 2. مسار الاختبار المباشر من المتصفح
    if (url.pathname === "/test") {
      try {
        const audioRes = await callVerifiedEdgeTts("مرحباً بك، هذا هو الصوت البشري الاحترافي الجديد لتطبيقك!", false);
        if (audioRes.ok) {
          return new Response(
            JSON.stringify({ success: true, message: "الصوت البشري الاحترافي يعمل بنجاح 100%!" }),
            { headers: { ...corsHeaders, "Content-Type": "application/json" } }
          );
        }
        return new Response(
          JSON.stringify({ success: false, status: audioRes.status }),
          { headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      } catch (e) {
        return new Response(
          JSON.stringify({ success: false, details: e.message }),
          { headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }
    }

    // 3. بوابة الصوت الموحدة للتطبيق
    if (url.pathname === "/api/voice" && request.method === "POST") {
      try {
        const contentType = request.headers.get("content-type") || "";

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

        const body = await request.json();
        const textToSpeak = body.text || (body.payload && body.payload.inputs) || "مرحباً بك";
        const isEnglish = /^[A-Za-z0-9\s.,!?'"-]+$/.test(textToSpeak.trim());

        const audioRes = await callVerifiedEdgeTts(textToSpeak, isEnglish);
        const resultBuffer = await audioRes.arrayBuffer();

        return new Response(resultBuffer, {
          status: 200,
          headers: {
            ...corsHeaders,
            "Content-Type": "audio/mpeg",
          },
        });
      } catch (err) {
        return new Response(
          JSON.stringify({ error: "تعذر توليد الصوت", details: err.message }),
          { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }
    }

    return new Response("Not Found", { status: 404, headers: corsHeaders });
  },
};
