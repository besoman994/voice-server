function cleanAudioMimeType(rawMime) {
  if (!rawMime) return "audio/mp4";
  const baseMime = rawMime.split(";")[0].trim().toLowerCase();
  if (baseMime.includes("m4a") || baseMime.includes("mp4")) return "audio/mp4";
  if (baseMime.includes("wav")) return "audio/wav";
  if (baseMime.includes("webm")) return "audio/webm";
  if (baseMime.includes("ogg")) return "audio/ogg";
  return "audio/mp3";
}

export async function handleVoiceClone({
  sourceBytes,
  sourceMime,
  refBytes,
  refMime,
  env,
}) {
  if (!refBytes || refBytes.byteLength < 500) {
    throw new Error("يرجى رفع أو تسجيل عينة صوتية مرجعية واضحة أولاً");
  }
  if (!sourceBytes || sourceBytes.byteLength < 500) {
    throw new Error("يرجى تسجيل المقطع المطلوب تحويله أولاً");
  }

  const hfToken = env?.HF_TOKEN;
  const protocol = "https://";
  const spaceHost = "plachta-" + "seed-vc." + "hf.space";
  const baseUrl = protocol + spaceHost;
  const authHeaders = hfToken ? { "Authorization": `Bearer ${hfToken}` } : {};

  // اكتشاف اسم دالة الاستنساخ الحقيقية من إعدادات المساحة
  let apiEndpoint = "/gradio_api/call/predict";
  try {
    const cfgRes = await fetch(baseUrl + "/config", { headers: authHeaders });
    if (cfgRes.ok) {
      const cfg = await cfgRes.json();
      const dep = (cfg.dependencies || []).find(
        (d) => d.api_name && (d.api_name.includes("vc") || d.api_name.includes("predict") || d.api_name.includes("infer"))
      );
      if (dep && dep.api_name) {
        apiEndpoint = `/gradio_api/call/${dep.api_name.replace(/^\//, "")}`;
      }
    }
  } catch (_) {}

  const uploadFile = async (bytes, mime, filename) => {
    const fd = new FormData();
    fd.append("files", new Blob([bytes], { type: cleanAudioMimeType(mime) }), filename);
    const upRes = await fetch(baseUrl + "/gradio_api/upload", {
      method: "POST",
      headers: authHeaders,
      body: fd,
    });
    if (!upRes.ok) {
      throw new Error(`فشل رفع الملف الصوتي إلى محرك الاستنساخ (${upRes.status})`);
    }
    const paths = await upRes.json();
    return { path: paths[0], orig_name: filename, meta: { _type: "gradio.FileData" } };
  };

  const srcFile = await uploadFile(sourceBytes, sourceMime, "source.wav");
  const refFile = await uploadFile(refBytes, refMime, "reference.wav");

  const initRes = await fetch(baseUrl + apiEndpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...authHeaders },
    body: JSON.stringify({
      data: [
        srcFile,
        refFile,
        25,    // خطوات الجودة
        1.0,   // طول المقطع
        0.75,  // قوة مطابقة البصمة الصوتية
        0,     // بدون تغيير طبقة
        true,  // الحفاظ على المشاعر والهمسات
        true   // ضبط التردد تلقائياً
      ],
    }),
  });

  if (!initRes.ok) {
    const errText = await initRes.text();
    throw new Error(`محرك الاستنساخ غير جاهز (${initRes.status}): ${errText.slice(0, 120)}`);
  }

  const { event_id } = await initRes.json();
  const resultRes = await fetch(baseUrl + `${apiEndpoint}/${event_id}`, {
    headers: authHeaders,
  });

  const streamText = await resultRes.text();
  for (const line of streamText.split("\n")) {
    if (line.startsWith("data: ")) {
      try {
        const parsed = JSON.parse(line.slice(6));
        if (Array.isArray(parsed) && parsed.length > 0) {
          const outItem = parsed[parsed.length - 1] || parsed[0];
          let audioUrl = typeof outItem === "string" ? outItem : outItem?.url;
          if (audioUrl) {
            if (audioUrl.startsWith("/")) audioUrl = baseUrl + audioUrl;
            const finalAudio = await fetch(audioUrl, { headers: authHeaders });
            if (finalAudio.ok) return await finalAudio.arrayBuffer();
          }
        }
      } catch (_) {}
    }
  }

  throw new Error(`رد محرك الاستنساخ (${apiEndpoint}): ${streamText.slice(0, 180)}`);
}
