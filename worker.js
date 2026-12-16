import { handleTextToSpeech } from "./tts.js";
import { handleVoiceTransform } from "./voice-changer.js";
import { handleVoiceClone } from "./voice-cloner.js";

export default {
  async fetch(request, env) {
    const corsHeaders = {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, Authorization, X-ElevenLabs-Keys",
    };

    if (request.method === "OPTIONS") {
      return new Response(null, { headers: corsHeaders });
    }

    const url = new URL(request.url);
    const activeGeminiCount = [
      env.GEMINI_API_KEY,
      env.GEMINI_API_KEY_2,
      env.GEMINI_API_KEY_3,
      env.GEMINI_API_KEY_4,
      env.GEMINI_API_KEY_5,
    ].filter(Boolean).length;

    const serverElevenKeys = [
      ...(env.ELEVENLABS_API_KEYS ? env.ELEVENLABS_API_KEYS.split(",") : []),
      env.ELEVENLABS_API_KEY,
      env.ELEVENLABS_API_KEY_2,
      env.ELEVENLABS_API_KEY_3,
    ].map((k) => k && k.trim()).filter(Boolean);

    if (url.pathname === "/" || url.pathname === "/status") {
      return new Response(
        JSON.stringify({
          status: "online",
          message: "سيرفر الصوت الاحترافي (ElevenLabs + Gemini + Neural) يعمل بنجاح!",
          activeElevenLabsKeys: serverElevenKeys.length,
          activeGeminiKeys: activeGeminiCount,
          fallbackReady: Boolean(env.HF_TOKEN),
        }),
        { headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }
    if (url.pathname === "/api/voices" && request.method === "GET") {
      const customKeysHeader = request.headers.get("X-ElevenLabs-Keys") || "";
      const customKeys = customKeysHeader.split(",").map((k) => k.trim()).filter(Boolean);
      const allKeys = [...new Set([...customKeys, ...serverElevenKeys])];

      if (allKeys.length === 0) {
        return new Response(
          JSON.stringify({ error: "لا يوجد مفتاح ElevenLabs API", voices: [] }),
          { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      for (const apiKey of allKeys) {
        try {
          const protocol = "https://";
          const host = "api.elevenlabs.io";
          const res = await fetch(`${protocol}${host}/v1/voices`, {
            headers: { "xi-api-key": apiKey },
          });
          if (res.ok) {
            const data = await res.json();
            const formatted = (data.voices || []).map((v) => ({
              id: `el:${v.voice_id}`,
              name: v.name,
              gender: v.labels?.gender || "",
              accent: v.labels?.accent || "",
              description: v.labels?.description || v.category || "",
              previewUrl: v.preview_url || "",
            }));
            return new Response(JSON.stringify({ voices: formatted }), {
              headers: { ...corsHeaders, "Content-Type": "application/json" },
            });
          }
        } catch (_) {}
      }

      return new Response(
        JSON.stringify({ error: "فشل جلب الأصوات من ElevenLabs، تحقق من صلاحية المفتاح", voices: [] }),
        { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    if (url.pathname === "/api/voice" && request.method === "POST") {
      try {
        const customKeysHeader = request.headers.get("X-ElevenLabs-Keys") || "";
        const customKeys = customKeysHeader.split(",").map((k) => k.trim()).filter(Boolean);
        const mergedEnv = {
          ...env,
          ALL_ELEVEN_KEYS: [...new Set([...customKeys, ...serverElevenKeys])],
        };

        const contentType = request.headers.get("content-type") || "";

        if (contentType.includes("multipart/form-data")) {
          const formData = await request.formData();
          const audioFile = formData.get("audio");
          const refAudioFile = formData.get("referenceAudio");
          const targetVoice = formData.get("voice") || "el:21m00Tcm4TlvDq8ikWAM";
          const styleInstruction = formData.get("style") || "";

          if (!audioFile) {
            return new Response(
              JSON.stringify({ error: "لم يتم إرفاق ملف صوتي" }),
              { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
            );
          }

          const audioBytes = await audioFile.arrayBuffer();

          if (refAudioFile && typeof refAudioFile.arrayBuffer === "function") {
            const refBytes = await refAudioFile.arrayBuffer();
            const clonedWav = await handleVoiceClone({
              sourceBytes: audioBytes,
              sourceMime: audioFile.type || "audio/webm",
              refBytes,
              refMime: refAudioFile.type || "audio/webm",
              env: mergedEnv,
            });
            return new Response(clonedWav, {
              status: 200,
              headers: { ...corsHeaders, "Content-Type": "audio/wav" },
            });
          }

          const outAudio = await handleVoiceTransform({
            audioBytes,
            mimeType: audioFile.type || "audio/webm",
            targetVoice,
            styleInstruction,
            env: mergedEnv,
          });

          const outMime = targetVoice.startsWith("el:") ? "audio/mpeg" : "audio/wav";
          return new Response(outAudio, {
            status: 200,
            headers: { ...corsHeaders, "Content-Type": outMime },
          });
        }

        const body = await request.json();
        const textToSpeak = body.text || (body.payload && body.payload.inputs) || "مرحباً بك";
        const voiceName = body.voice || "el:21m00Tcm4TlvDq8ikWAM";
        const stylePrompt = body.style || "";

        const audioBuffer = await handleTextToSpeech(textToSpeak, voiceName, stylePrompt, mergedEnv);
        const outMime = voiceName.startsWith("el:") ? "audio/mpeg" : "audio/wav";

        return new Response(audioBuffer, {
          status: 200,
          headers: { ...corsHeaders, "Content-Type": outMime },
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
