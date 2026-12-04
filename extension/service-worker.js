// service-worker.js — единственное место, где расширение разговаривает с
// LOADUCK.exe. Native Messaging работает только по HTTPS-страницам: ссылки
// file://, chrome:// и javascript: сюда не попадают.

const HOST = "com.loaduck.host";

function validUrl(u) {
  if (typeof u !== "string" || u.length < 10 || u.length > 2048) return false;
  if (!/^https?:\/\//i.test(u)) return false;
  // управляющие символы, пробелы и кавычки в аргументах командной строки недопустимы
  return !/[\u0000-\u0020"<>]/.test(u);
}

function sendToHost(payload) {
  return new Promise((resolve) => {
    chrome.runtime.sendNativeMessage(HOST, payload, (resp) => {
      if (chrome.runtime.lastError) {
        resolve({ ok: false, error: "host", detail: chrome.runtime.lastError.message });
        return;
      }
      if (!resp || typeof resp !== "object") {
        resolve({ ok: false, error: "host" });
        return;
      }
      resolve(resp);
    });
  });
}

function sanitizeCookies(list) {
  if (!Array.isArray(list)) return [];
  const out = [];
  let bytes = 0;
  for (const c of list) {
    if (!c || typeof c !== "object") continue;
    const name = typeof c.name === "string" ? c.name : "";
    const domain = typeof c.domain === "string" ? c.domain : "";
    const value = typeof c.value === "string" ? c.value : "";
    if (!name || !domain) continue;
    // защита от случайно огромного сообщения (лимит нативного хоста — 16 МБ)
    bytes += name.length + domain.length + value.length + 96;
    if (bytes > 12 * 1024 * 1024) break;
    out.push({
      name,
      value,
      domain,
      path: typeof c.path === "string" ? c.path : "/",
      secure: !!c.secure,
      httpOnly: !!c.httpOnly,
      hostOnly: !!c.hostOnly,
      expirationDate: typeof c.expirationDate === "number" ? c.expirationDate : 0,
    });
    if (out.length >= 5000) break;
  }
  return out;
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg) return false;

  // Открыть (или показать) программу — кнопка под «Скачать видео».
  if (msg.type === "open") {
    sendToHost({ action: "open" }).then(sendResponse);
    return true;
  }

  if (msg.type !== "download") return false;

  if (!validUrl(msg.url)) {
    sendResponse({ ok: false, error: "unsupported" });
    return false;
  }

  const payload = { action: "download", url: msg.url };
  const cookies = sanitizeCookies(msg.cookies);
  if (cookies.length) payload.cookies = cookies;

  sendToHost(payload).then(sendResponse);
  return true;   // ответ будет асинхронным
});
