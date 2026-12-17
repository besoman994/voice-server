// اتصال مباشر بخدمة القراءة الصوتية في Microsoft Edge (أصوات Neural)
// هذه هي الطريقة نفسها التي تستخدمها مكتبة edge-tts، بدون أي وسيط أو مفتاح.

const TRUSTED_CLIENT_TOKEN = "6A5AA1D4EAFF4E9FB37E23D68491D6F4";
const CHROMIUM_FULL_VERSION = "143.0.3650.75";
const CHROMIUM_MAJOR = CHROMIUM_FULL_VERSION.split(".")[0];
const SEC_MS_GEC_VERSION = `1-${CHROMIUM_FULL_VERSION}`;
const ENDPOINT =
  "https://speech.platform.bing.com/consumer/speech/synthesize/readaloud/edge/v1";
const WIN_EPOCH_SECONDS = 11644473600;
const MAX_CHUNK_CHARS = 2500;
const TIMEOUT_MS = 25000;

export async function generateSecMsGec(nowMs = Date.now()) {
  let secs = Math.floor(nowMs / 1000) + WIN_EPOCH_SECONDS;
  secs -= secs % 300;
  const ticks = BigInt(secs) * 10000000n;
  const data = new TextEncoder().encode(`${ticks}${TRUSTED_CLIENT_TOKEN}`);
  const hash = await crypto.subtle.digest("SHA-256", data);
  return [...new Uint8Array(hash)]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("")
    .toUpperCase();
}

function randomHex(bytes) {
  const arr = new Uint8Array(bytes);
  crypto.getRandomValues(arr);
  return [...arr].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function jsDateString() {
  const days = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const d = new Date();
  const p = (n) => String(n).padStart(2, "0");
  return `${days[d.getUTCDay()]} ${months[d.getUTCMonth()]} ${p(d.getUTCDate())} ${d.getUTCFullYear()} ${p(
    d.getUTCHours()
  )}:${p(d.getUTCMinutes())}:${p(d.getUTCSeconds())} GMT+0000 (Coordinated Universal Time)`;
}

function escapeXml(s) {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function cleanControlChars(s) {
  return s.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, " ");
}

// ar-SY-AmanyNeural  ->  Microsoft Server Speech Text to Speech Voice (ar-SY, AmanyNeural)
export function fullVoiceName(shortName) {
  const m = /^([a-z]{2,})-([A-Z]{2,})-(.+Neural)$/.exec(shortName || "");
  if (!m) return shortName;
  return `Microsoft Server Speech Text to Speech Voice (${m[1]}-${m[2]}, ${m[3]})`;
}

export function splitText(text, maxLen = MAX_CHUNK_CHARS) {
  const sentences = text.split(/(?<=[.!?؟۔\n])\s+/).filter((s) => s.trim());
  const chunks = [];
  let current = "";
  const push = () => {
    if (current.trim()) chunks.push(current.trim());
    current = "";
  };
  for (let sentence of sentences) {
    while (sentence.length > maxLen) {
      let cut = sentence.lastIndexOf(" ", maxLen);
      if (cut < maxLen / 2) cut = maxLen;
      if (current) push();
      chunks.push(sentence.slice(0, cut).trim());
      sentence = sentence.slice(cut).trim();
    }
    if ((current + " " + sentence).length > maxLen) push();
    current = current ? `${current} ${sentence}` : sentence;
  }
  push();
  return chunks;
}

async function openSocket() {
  const gec = await generateSecMsGec();
  const url =
    `${ENDPOINT}?TrustedClientToken=${TRUSTED_CLIENT_TOKEN}` +
    `&ConnectionId=${randomHex(16)}` +
    `&Sec-MS-GEC=${gec}&Sec-MS-GEC-Version=${SEC_MS_GEC_VERSION}`;

  const resp = await fetch(url, {
    headers: {
      Upgrade: "websocket",
      Pragma: "no-cache",
      "Cache-Control": "no-cache",
      Origin: "chrome-extension://jdiccldimpdaibmpdkjnbmckianbfold",
      "Accept-Language": "en-US,en;q=0.9",
      "User-Agent": `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${CHROMIUM_MAJOR}.0.0.0 Safari/537.36 Edg/${CHROMIUM_MAJOR}.0.0.0`,
      Cookie: `muid=${randomHex(16).toUpperCase()};`,
    },
  });

  const ws = resp.webSocket;
  if (!ws) {
    throw new Error(`رفضت خدمة Microsoft الاتصال (HTTP ${resp.status})`);
  }
  ws.accept();
  return ws;
}

function synthesizeChunk(ws, text, voice) {
  return new Promise((resolve, reject) => {
    const parts = [];
    let finished = false;

    const finish = (err) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      try {
        ws.close(1000, "done");
      } catch (_) {}
      if (err) reject(err);
      else resolve(parts);
    };

    const timer = setTimeout(() => finish(new Error("انتهت مهلة خدمة Microsoft")), TIMEOUT_MS);

    ws.addEventListener("message", (event) => {
      const data = event.data;
      if (typeof data === "string") {
        if (data.includes("Path:turn.end")) finish();
        return;
      }
      const buf = data instanceof ArrayBuffer ? data : data?.buffer;
      if (!buf || buf.byteLength < 2) return;
      const headerLen = new DataView(buf).getUint16(0, false);
      const header = new TextDecoder().decode(new Uint8Array(buf, 2, headerLen));
      if (header.includes("Path:audio")) {
        const audio = new Uint8Array(buf, 2 + headerLen);
        if (audio.length > 0) parts.push(audio.slice());
      }
    });
    ws.addEventListener("error", () => finish(new Error("انقطع الاتصال بخدمة Microsoft")));
    ws.addEventListener("close", () => {
      if (parts.length > 0) finish();
      else finish(new Error("أُغلق الاتصال قبل وصول الصوت"));
    });

    const ts = jsDateString();
    const config =
      `X-Timestamp:${ts}\r\nContent-Type:application/json; charset=utf-8\r\nPath:speech.config\r\n\r\n` +
      `{"context":{"synthesis":{"audio":{"metadataoptions":{"sentenceBoundaryEnabled":"false","wordBoundaryEnabled":"false"},"outputFormat":"audio-24khz-48kbitrate-mono-mp3"}}}}\r\n`;
    const ssml =
      `X-RequestId:${randomHex(16)}\r\nContent-Type:application/ssml+xml\r\nX-Timestamp:${ts}Z\r\nPath:ssml\r\n\r\n` +
      `<speak version='1.0' xmlns='http://www.w3.org/2001/10/synthesis' xml:lang='en-US'>` +
      `<voice name='${voice}'><prosody pitch='+0Hz' rate='+0%' volume='+0%'>${escapeXml(text)}</prosody></voice></speak>`;

    try {
      ws.send(config);
      ws.send(ssml);
    } catch (e) {
      finish(e);
    }
  });
}

// يرجع ArrayBuffer بصيغة mp3
export async function edgeTtsSynthesize(text, voiceShortName, options = {}) {
  const connect = options.connect || openSocket;
  const voice = fullVoiceName(voiceShortName);
  const clean = cleanControlChars(String(text || "")).trim();
  if (!clean) throw new Error("النص فارغ");

  const allParts = [];
  for (const chunk of splitText(clean)) {
    const ws = await connect();
    const parts = await synthesizeChunk(ws, chunk, voice);
    allParts.push(...parts);
  }

  const total = allParts.reduce((n, p) => n + p.length, 0);
  if (total < 200) throw new Error("لم تُرجع خدمة Microsoft صوتاً");
  const out = new Uint8Array(total);
  let offset = 0;
  for (const p of allParts) {
    out.set(p, offset);
    offset += p.length;
  }
  return out.buffer;
}
