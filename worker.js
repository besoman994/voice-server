import { handleTextToSpeech } from "./tts.js";
import { handleVoiceTransform } from "./voice-changer.js";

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

    // 1. فحص حالة السيرفر
    if (url.pathname === "/" || url.pathname === "/status") {
      return new Response(
        JSON.stringify({
          status: "online",
          message: "سيرفر الصوت الاحترافي (Modular Architecture) يعمل بنجاح!",
          geminiReady: Boolean(geminiKey),
        }),
        { headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // 2. مسار الاختبار السريع
    if (url.pathname === "/test") {
      try {
        const wavBuffer = await handleTextToSpeech(
          "أهلاً بك، تم ربط الوحدات البرمجية بنجاح تام!",
          "Charon",
          "",
          geminiKey
        );
        return new Response(
          JSON.stringify({ success: true, message: "الربط بين الملفات يعمل بنجاح 100%!", size: wavBuffer.byteLength }),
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

        // أ. توجيه طلبات تغيير الصوت والاستنساخ إلى ملف voice-changer.js
        if (contentType.includes("multipart/form-data")) {
          const formData = await request.formData();
          const audioFile = formData.get("audio");
          const refAudioFile = formData.get("referenceAudio");
          const targetVoice = formData.get("voice") || "Aoede";
          const styleInstruction = formData.get("style") || "";

          if (!audioFile) {
            return new Response(
              JSON.stringify({ error: "لم يتم إرفاق ملف صوتي" }),
              { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
            );
          }

          const audioBytes = await audioFile.arrayBuffer();
          let refAudioBytes = null;
          let refMimeType = null;

          if (refAudioFile && typeof refAudioFile.arrayBuffer === "function") {
            refAudioBytes = await refAudioFile.arrayBuffer();
            refMimeType = refAudioFile.type || "audio/webm";
          }

          const outWav = await handleVoiceTransform({
            audioBytes,
            mimeType: audioFile.type || "audio/webm",
            targetVoice,
            styleInstruction,
            refAudioBytes,
            refMimeType,
            geminiKey,
          });

          return new Response(outWav, {
            status: 200,
            headers: { ...corsHeaders, "Content-Type": "audio/wav" },
          });
        }

        // ب. توجيه طلبات النص إلى صوت إلى ملف tts.js
        const body = await request.json();
        const textToSpeak = body.text || (body.payload && body.payload.inputs) || "مرحباً بك";
        const voiceName = body.voice || "Charon";
        const stylePrompt = body.style || "";

        const wavBuffer = await handleTextToSpeech(textToSpeak, voiceName, stylePrompt, geminiKey);

        return new Response(wavBuffer, {
          status: 200,
          headers: { ...corsHeaders, "Content-Type": "audio/wav" },
        });
      } catch (err) {
        return new Response(
          JSON.stringify({ error: "تعذر معالجة الصوت", details: err.message }),
          { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }
    }

    return new Response("Not Found", { status: 404, headers: corsHeaders });
  },
};
