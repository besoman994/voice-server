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

    // دالة الاتصال المباشر بمساحة Edge-TTS الرسمية المستقرة على Hugging Face Spaces
    const callEdgeTtsSpace = async (text, shortVoice = "ar-SA-HamedNeural") => {
      const protocol = "https://";
      // مساحة Edge-TTS الرسمية الأكثر استقراراً
      const spaceHost = "edgetts-" + "edge-tts-demo." + "hf.space";
      const baseUrl = protocol + spaceHost;

      // الخطوة 1: إرسال الطلب
      const initRes = await fetch(baseUrl + "/gradio_api/call/predict", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(hfToken ? { "Authorization": `Bearer ${hfToken}` } : {}),
        },
        body: JSON.stringify({
          data: [text, shortVoice, 0, 0]
        }),
      });

      if (!initRes.ok) {
        const errText = await initRes.text();
        throw new Error(`فشل بدء الطلب (${initRes.status}): ${errText}`);
      }

      const initData = await initRes.json();
      const eventId = initData.event_id;
      if (!eventId) {
        throw new Error("لم يتم استلام معرف العملية");
      }

      // الخطوة 2: استلام رابط الصوت
      const resultRes = await fetch(baseUrl + `/gradio_api/call/predict/${eventId}`, {
        headers: {
          ...(hfToken ? { "Authorization": `Bearer ${hfToken}` } : {}),
        },
      });

      const streamText = await resultRes.text();
      const lines = streamText.split("\n");
      let audioUrl = null;

      for (const line of lines) {
        if (line.startsWith("data: ")) {
          try {
            const parsed = JSON.parse(line.slice(6));
            if (Array.isArray(parsed) && parsed[0] && parsed[0].url) {
              audioUrl = parsed[0].url;
            }
          } catch (_) {}
        }
      }

      if (!audioUrl) {
        throw new Error("رد المساحة: " + streamText.slice(0, 200));
      }

      return await fetch(audioUrl);
    };

    // 2. مسار الاختبار المباشر من المتصفح
    if (url.pathname === "/test") {
      try {
        const audioRes = await callEdgeTtsSpace("مرحباً بك، هذا هو الصوت البشري الاحترافي الجديد!", "ar-SA-HamedNeural");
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
        const voiceChoice = isEnglish ? "en-US-AndrewNeural" : "ar-SA-HamedNeural";

        const audioRes = await callEdgeTtsSpace(textToSpeak, voiceChoice);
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
