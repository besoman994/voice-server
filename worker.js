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
    const activeKeysCount = [
      env.GEMINI_API_KEY,
      env.GEMINI_API_KEY_2,
      env.GEMINI_API_KEY_3,
      env.GEMINI_API_KEY_4,
      env.GEMINI_API_KEY_5,
    ].filter(Boolean).length;

    if (url.pathname === "/" || url.pathname === "/status") {
      return new Response(
        JSON.stringify({
          status: "online",
          message: "سيرفر الصوت الاحترافي (5 مفاتيح + محرك احتياطي) يعمل بنجاح!",
          activeGeminiKeys: activeKeysCount,
          fallbackReady: Boolean(env.HF_TOKEN),
        }),
        { headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    if (url.pathname === "/test") {
      try {
        const wavBuffer = await handleTextToSpeech(
          "أهلاً بك، نظام الخمسة مفاتيح يعمل بنجاح تام!",
          "Charon",
          "نبرة طبيعية واضحة",
          env
        );
        return new Response(
          JSON.stringify({ success: true, message: "النظام يعمل بنجاح 100%!", activeKeys: activeKeysCount, size: wavBuffer.byteLength }),
          { headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      } catch (e) {
        return new Response(
          JSON.stringify({ success: false, details: e.message }),
          { headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }
    }

    if (url.pathname === "/api/voice" && request.method === "POST") {
      try {
        const contentType = request.headers.get("content-type") || "";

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
            env,
          });

          return new Response(outWav, {
            status: 200,
            headers: { ...corsHeaders, "Content-Type": "audio/wav" },
          });
        }

        const body = await request.json();
        const textToSpeak = body.text || (body.payload && body.payload.inputs) || "مرحباً بك";
        const voiceName = body.voice || "Charon";
        const stylePrompt = body.style || "";

        const wavBuffer = await handleTextToSpeech(textToSpeak, voiceName, stylePrompt, env);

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
