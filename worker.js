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

    // 1. فحص حالة السيرفر والتأكد من وجود المفتاح السري
    if (url.pathname === "/" || url.pathname === "/status") {
      return new Response(
        JSON.stringify({
          status: "online",
          message: "سيرفر الصوت الاحترافي يعمل بنجاح!",
          tokenConfigured: Boolean(env.HF_TOKEN),
        }),
        { headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // 2. بوابة الذكاء الاصطناعي الصوتي الموحدة (تستخدم المفتاح السري من الخزنة تلقائياً)
    if (url.pathname === "/api/voice" && request.method === "POST") {
      try {
        const contentType = request.headers.get("content-type") || "";
        const hfToken = env.HF_TOKEN;

        if (!hfToken) {
          return new Response(
            JSON.stringify({ error: "مفتاح HF_TOKEN غير مضاف في إعدادات السيرفر" }),
            { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
          );
        }

        // دعم إرسال الملفات الصوتية مباشرة (لتحويل الصوت أو استنساخه)
        if (contentType.includes("multipart/form-data")) {
          const formData = await request.formData();
          const targetUrl = formData.get("modelUrl") || "https://huggingface.co";
          const audioFile = formData.get("audio");

          if (!audioFile) {
            return new Response(
              JSON.stringify({ error: "لم يتم إرفاق ملف صوتي" }),
              { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
            );
          }

          const audioBytes = await audioFile.arrayBuffer();
          const aiResponse = await fetch(targetUrl, {
            method: "POST",
            headers: {
              "Authorization": `Bearer ${hfToken}`,
              "Content-Type": audioFile.type || "audio/wav",
            },
            body: audioBytes,
          });

          const resultBuffer = await aiResponse.arrayBuffer();
          return new Response(resultBuffer, {
            status: aiResponse.status,
            headers: {
              ...corsHeaders,
              "Content-Type": aiResponse.headers.get("Content-Type") || "audio/flac",
            },
          });
        }

        // دعم إرسال النصوص أو البيانات بصيغة JSON
        const body = await request.json();
        const targetUrl = body.modelUrl || "https://huggingface.co";

        const aiResponse = await fetch(targetUrl, {
          method: "POST",
          headers: {
            "Authorization": `Bearer ${hfToken}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify(body.payload || { inputs: body.text || "مرحباً بك في تطبيقك الاحترافي" }),
        });

        const resultBuffer = await aiResponse.arrayBuffer();
        return new Response(resultBuffer, {
          status: aiResponse.status,
          headers: {
            ...corsHeaders,
            "Content-Type": aiResponse.headers.get("Content-Type") || "audio/flac",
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
