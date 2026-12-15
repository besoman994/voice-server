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
          engine: "Official Microsoft Neural TTS",
          tokenConfigured: Boolean(hfToken),
        }),
        { headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // الاتصال المباشر بخوادم Microsoft Neural TTS الرسمية عبر WebSocket
    const generateOfficialMicrosoftTTS = async (text, voice = "ar-SA-HamedNeural") => {
      const trustedToken = "6A5AA1D4EAFF4E9FB37E23D68491D6F4";
      const wsHost = "speech.platform." + "bing.com";
      const wsUrl = `https://${wsHost}/consumer/speech/synthesize/readaloud/edge/v1?TrustedClientToken=${trustedToken}`;

      const resp = await fetch(wsUrl, {
        headers: {
          "Upgrade": "websocket",
          "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36 Edg/130.0.0.0",
          "Origin": "chrome-extension://jdiccldimpdaibmpdkjnbmckianbfold",
        },
      });

      const ws = resp.webSocket;
      if (!ws) {
        throw new Error("فشل فتح قناة الصوت المباشرة مع مايكروسوفت");
      }

      ws.accept();

      return await new Promise((resolve, reject) => {
        const audioChunks = [];
        const reqId = crypto.randomUUID().replace(/-/g, "");
        const timestamp = new Date().toString();

        const configMsg =
          `X-Timestamp:${timestamp}\r\n` +
          `Content-Type:application/json; charset=utf-8\r\n` +
          `Path:speech.config\r\n\r\n` +
          `{"context":{"synthesis":{"audio":{"metadataoptions":{"sentenceBoundaryEnabled":"false","wordBoundaryEnabled":"false"},"outputFormat":"audio-24khz-48kbitrate-mono-mp3"}}}}`;

        const cleanText = text
          .replace(/&/g, "&amp;")
          .replace(/</g, "&lt;")
          .replace(/>/g, "&gt;");

        const ssmlMsg =
          `X-RequestId:${reqId}\r\n` +
          `Content-Type:application/ssml+xml\r\n` +
          `X-Timestamp:${timestamp}\r\n` +
          `Path:ssml\r\n\r\n` +
          `<speak version='1.0' xmlns='http://w3.org' xml:lang='ar-SA'>` +
          `<voice name='${voice}'><prosody pitch='+0Hz' rate='+0%' volume='+0%'>${cleanText}</prosody></voice></speak>`;

        ws.send(configMsg);
        ws.send(ssmlMsg);

        ws.addEventListener("message", (event) => {
          if (typeof event.data === "string") {
            if (event.data.includes("Path:turn.end")) {
              ws.close();
              const totalLen = audioChunks.reduce((acc, c) => acc + c.byteLength, 0);
              const merged = new Uint8Array(totalLen);
              let offset = 0;
              for (const chunk of audioChunks) {
                merged.set(chunk, offset);
                offset += chunk.byteLength;
              }
              resolve(merged.buffer);
            }
          } else if (event.data instanceof ArrayBuffer) {
            const view = new DataView(event.data);
            const headerLen = view.getUint16(0);
            const audioData = new Uint8Array(event.data, 2 + headerLen);
            if (audioData.byteLength > 0) {
              audioChunks.push(audioData);
            }
          }
        });

        ws.addEventListener("error", (err) => {
          reject(new Error("حدث خطأ في الاتصال بخادم الصوت"));
        });
      });
    };

    // 2. مسار الاختبار المباشر من المتصفح
    if (url.pathname === "/test") {
      try {
        const audioBuffer = await generateOfficialMicrosoftTTS("أهلاً بك، تم الاتصال بخادم مايكروسوفت الصوتي الرسمي بنجاح!", "ar-SA-HamedNeural");
        return new Response(
          JSON.stringify({ success: true, message: "الصوت الرسمي يعمل بنجاح 100%!", size: audioBuffer.byteLength }),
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
        const selectedVoice = body.voice || (isEnglish ? "en-US-AndrewNeural" : "ar-SA-HamedNeural");

        const audioBuffer = await generateOfficialMicrosoftTTS(textToSpeak, selectedVoice);

        return new Response(audioBuffer, {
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
