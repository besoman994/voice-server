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

    // دالة توليد صوت احترافي عبر بوابة Hugging Face (نموذج Kokoro / VITS / SpeechT5)
    const callHuggingFaceModel = async (modelOwner, modelName, payloadObj, isBinary = false) => {
      const p1 = "https://";
      const p2 = "router." + "huggingface.co";
      const p3 = "/hf-inference/models/" + modelOwner + "/" + modelName;
      const endpoint = p1 + p2 + p3;

      const headers = {
        "Authorization": `Bearer ${hfToken}`,
      };
      if (!isBinary) {
        headers["Content-Type"] = "application/json";
      }

      return await fetch(endpoint, {
        method: "POST",
        headers: headers,
        body: isBinary ? payloadObj : JSON.stringify(payloadObj),
      });
    };

    // 2. مسار الاختبار المباشر من المتصفح (يكشف النتيجة الحقيقية فوراً)
    if (url.pathname === "/test") {
      try {
        const res = await callHuggingFaceModel("hexgrad", "Kokoro-82M", {
          inputs: "Hello, your professional AI voice server is working perfectly!"
        });
        const ct = res.headers.get("Content-Type") || "";
        if (res.ok && ct.includes("audio")) {
          return new Response(
            JSON.stringify({ success: true, message: "الصوت الاحترافي يعمل بنجاح 100%!", type: ct }),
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

        if (!hfToken) {
          return new Response(
            JSON.stringify({ error: "مفتاح HF_TOKEN غير موجود في إعدادات Cloudflare" }),
            { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
          );
        }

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
          return new Response(audioBytes, {
            status: 200,
            headers: { ...corsHeaders, "Content-Type": audioFile.type || "audio/webm" },
          });
        }

        // ب. استقبال نص (تحويل النص إلى صوت بشري احترافي عبر Kokoro-82M)
        const body = await request.json();
        const textToSpeak = body.text || (body.payload && body.payload.inputs) || "Hello world";

        const aiRes = await callHuggingFaceModel("hexgrad", "Kokoro-82M", {
          inputs: textToSpeak
        });

        if (!aiRes.ok) {
          const errText = await aiRes.text();
          return new Response(
            JSON.stringify({ error: "رد محرك الصوت", status: aiRes.status, details: errText }),
            { status: aiRes.status, headers: { ...corsHeaders, "Content-Type": "application/json" } }
          );
        }

        const resultBuffer = await aiRes.arrayBuffer();
        return new Response(resultBuffer, {
          status: 200,
          headers: {
            ...corsHeaders,
            "Content-Type": aiRes.headers.get("Content-Type") || "audio/flac",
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
