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

    // 1. فحص حالة السيرفر (للتأكد أنه يعمل 100%)
    if (url.pathname === "/" || url.pathname === "/status") {
      return new Response(
        JSON.stringify({
          status: "online",
          message: "سيرفر الصوت الاحترافي يعمل بنجاح!",
          provider: "Free AI Voice Engine"
        }),
        { headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // 2. بوابة استنساخ وتغيير الصوت المجانية (تتصل بنماذج Hugging Face بدون حجب)
    if (url.pathname === "/api/voice" && request.method === "POST") {
      try {
        const body = await request.json();
        const { modelUrl, hfToken, payload } = body;

        const targetUrl = modelUrl || "https://huggingface.co";
        const headers = { "Content-Type": "application/json" };
        if (hfToken) {
          headers["Authorization"] = `Bearer ${hfToken}`;
        }

        const aiResponse = await fetch(targetUrl, {
          method: "POST",
          headers: headers,
          body: JSON.stringify(payload || { inputs: body.text || "مرحباً بك في تطبيقك الاحترافي" }),
        });

        const audioBuffer = await aiResponse.arrayBuffer();

        return new Response(audioBuffer, {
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
