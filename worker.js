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
    const hfHost = "router.huggingface.co";
    const defaultPath = "/hf-inference/models/facebook/mms-tts-ara";
    const fullDefaultUrl = "https://" + hfHost + defaultPath;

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

    // 2. مسار تشخيص مباشر من المتصفح
    if (url.pathname === "/test") {
      try {
        const res = await fetch(fullDefaultUrl, {
          method: "POST",
          headers: {
            "Authorization": `Bearer ${hfToken}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ inputs: "مرحبا بك" }),
        });
        const contentType = res.headers.get("Content-Type") || "";
        if (res.ok && contentType.includes("audio")) {
          return new Response(
            JSON.stringify({ success: true, message: "الصوت يعمل بنجاح تام!", contentType }),
            { headers: { ...corsHeaders, "Content-Type": "application/json" } }
          );
        }
        const text = await res.text();
        return new Response(
          JSON.stringify({ success: false, status: res.status, details: text }),
          { headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      } catch (e) {
        return new Response(JSON.stringify({ error: e.message }), { headers: corsHeaders });
      }
    }

    // 3. بوابة الصوت الموحدة
    if (url.pathname === "/api/voice" && request.method === "POST") {
      try {
        const contentType = request.headers.get("content-type") || "";
        if (!hfToken) {
          return new Response(
            JSON.stringify({ error: "مفتاح HF_TOKEN غير مضاف في Cloudflare" }),
            { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
          );
        }

        const resolveModelUrl = (rawUrl) => {
          if (!rawUrl || !rawUrl.includes("/models/")) return fullDefaultUrl;
          const modelSlug = rawUrl.split("/models/")[1];
          return "https://" + hfHost + "/hf-inference/models/" + modelSlug;
        };

        if (contentType.includes("multipart/form-data")) {
          const formData = await request.formData();
          const targetUrl = resolveModelUrl(formData.get("modelUrl"));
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

          if (!aiResponse.ok) {
            const errText = await aiResponse.text();
            return new Response(
              JSON.stringify({ error: "رد خادم الذكاء الاصطناعي", status: aiResponse.status, details: errText }),
              { status: aiResponse.status, headers: { ...corsHeaders, "Content-Type": "application/json" } }
            );
          }

          const resultBuffer = await aiResponse.arrayBuffer();
          return new Response(resultBuffer, {
            status: 200,
            headers: {
              ...corsHeaders,
              "Content-Type": aiResponse.headers.get("Content-Type") || "audio/flac",
            },
          });
        }

        const body = await request.json();
        const targetUrl = resolveModelUrl(body.modelUrl);

        const aiResponse = await fetch(targetUrl, {
          method: "POST",
          headers: {
            "Authorization": `Bearer ${hfToken}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify(body.payload || { inputs: body.text || "مرحباً بك في تطبيقك الاحترافي" }),
        });

        if (!aiResponse.ok) {
          const errText = await aiResponse.text();
          return new Response(
            JSON.stringify({ error: "رد خادم الذكاء الاصطناعي", status: aiResponse.status, details: errText }),
            { status: aiResponse.status, headers: { ...corsHeaders, "Content-Type": "application/json" } }
          );
        }

        const resultBuffer = await aiResponse.arrayBuffer();
        return new Response(resultBuffer, {
          status: 200,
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
