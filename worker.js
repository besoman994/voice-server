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
    const geminiKey = env.GEMINI_API_KEY;
    const hfToken = env.HF_TOKEN;

    // 1. فحص حالة السيرفر والمفاتيح
    if (url.pathname === "/" || url.pathname === "/status") {
      return new Response(
        JSON.stringify({
          status: "online",
          message: "سيرفر الصوت الاحترافي (Gemini + Seed-VC) يعمل بنجاح!",
          geminiReady: Boolean(geminiKey),
          hfReady: Boolean(hfToken),
        }),
        { headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // دالة تحويل الصوت الخام (PCM 24kHz) القادم من Gemini إلى ملف WAV جاهز للتشغيل
    const pcmToWav = (pcmBytes, sampleRate = 24000) => {
      const numChannels = 1;
      const bitsPerSample = 16;
      const byteRate = (sampleRate * numChannels * bitsPerSample) / 8;
      const blockAlign = (numChannels * bitsPerSample) / 8;
      const dataSize = pcmBytes.byteLength;
      const buffer = new ArrayBuffer(44 + dataSize);
      const view = new DataView(buffer);

      const writeString = (offset, str) => {
        for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i));
      };

      writeString(0, "RIFF");
      view.setUint32(4, 36 + dataSize, true);
      writeString(8, "WAVE");
      writeString(12, "fmt ");
      view.setUint32(16, 16, true);
      view.setUint16(20, 1, true);
      view.setUint16(22, numChannels, true);
      view.setUint32(24, sampleRate, true);
      view.setUint32(28, byteRate, true);
      view.setUint16(32, blockAlign, true);
      view.setUint16(34, bitsPerSample, true);
      writeString(36, "data");
      view.setUint32(40, dataSize, true);

      new Uint8Array(buffer, 44).set(new Uint8Array(pcmBytes));
      return buffer;
    };

    // دالة توليد الصوت البشري السينمائي عبر Google Gemini TTS
    const generateGeminiVoice = async (text, voiceName = "Charon", stylePrompt = "") => {
      if (!geminiKey) {
        throw new Error("مفتاح GEMINI_API_KEY غير موجود في إعدادات Cloudflare");
      }

      const protocol = "https://";
      const host = "generativelanguage." + "googleapis.com";
      const modelPath = "/v1beta/models/gemini-2.5-flash-preview-tts:generateContent?key=" + geminiKey;
      const endpoint = protocol + host + modelPath;

      const promptText = stylePrompt
        ? `اقرأ النص التالي بأسلوب (${stylePrompt}) وبمشاعر طبيعية حقيقية:\n${text}`
        : `اقرأ النص التالي بصوت بشري طبيعي معبر ودافئ:\n${text}`;

      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [{ parts: [{ text: promptText }] }],
          generationConfig: {
            responseModalities: ["AUDIO"],
            speechConfig: {
              voiceConfig: {
                prebuiltVoiceConfig: {
                  voiceName: voiceName,
                },
              },
            },
          },
        }),
      });

      if (!res.ok) {
        const errText = await res.text();
        throw new Error(`خطأ من Gemini (${res.status}): ${errText}`);
      }

      const data = await res.json();
      const base64Audio = data?.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;

      if (!base64Audio) {
        throw new Error("لم يُرجع Gemini بيانات صوتية");
      }

      const binaryStr = atob(base64Audio);
      const pcmBytes = new Uint8Array(binaryStr.length);
      for (let i = 0; i < binaryStr.length; i++) {
        pcmBytes[i] = binaryStr.charCodeAt(i);
      }

      return pcmToWav(pcmBytes.buffer, 24000);
    };

    // 2. مسار الاختبار المباشر من المتصفح
    if (url.pathname === "/test") {
      try {
        const wavBuffer = await generateGeminiVoice("أهلاً بك، هذا هو صوت جيمناي السينمائي الاحترافي، يعمل الآن بنجاح تام!", "Charon");
        return new Response(
          JSON.stringify({ success: true, message: "صوت جيمناي الاحترافي (10/10) يعمل بنجاح!", size: wavBuffer.byteLength }),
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
        const voiceName = body.voice || "Charon";
        const stylePrompt = body.style || "";

        const wavBuffer = await generateGeminiVoice(textToSpeak, voiceName, stylePrompt);

        return new Response(wavBuffer, {
          status: 200,
          headers: {
            ...corsHeaders,
            "Content-Type": "audio/wav",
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
