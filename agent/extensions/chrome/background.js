const browserApi = globalThis.chrome;
const DEFAULT_SERVER_URL = "http://localhost:8000";
const DEFAULT_OFFICE_START = 9;
const DEFAULT_OFFICE_END = 18;
const IGNORED = ["newtab", "extensions", "settings", "localhost", "127.0.0.1", ""];

function storageGet(keys) {
  return new Promise((resolve) => browserApi.storage.local.get(keys, resolve));
}

async function getSettings() {
  const result = await storageGet(["serverUrl", "username", "officeStart", "officeEnd"]);
  return {
    serverUrl: result.serverUrl || DEFAULT_SERVER_URL,
    username: result.username || "unknown",
    officeStart: Number(result.officeStart ?? DEFAULT_OFFICE_START),
    officeEnd: Number(result.officeEnd ?? DEFAULT_OFFICE_END),
  };
}

function extractDomain(url) {
  try {
    return new URL(url).hostname.replace("www.", "");
  } catch {
    return null;
  }
}

function isOfficeHours(start, end) {
  const hour = new Date().getHours();
  return hour >= start && hour < end;
}

browserApi.webNavigation.onCompleted.addListener(async (details) => {
  if (details.frameId !== 0) return;

  const { serverUrl, username, officeStart, officeEnd } = await getSettings();
  if (!isOfficeHours(officeStart, officeEnd)) return;

  const domain = extractDomain(details.url);
  if (!domain || IGNORED.some((item) => details.url.includes(item))) return;

  try {
    await fetch(`${serverUrl}/site-visit`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        user: username,
        domain,
        url: details.url,
        timestamp: new Date().toISOString(),
      }),
    });
  } catch (error) {
    console.warn("[Work Monitor Chrome] Failed to send site visit", error);
  }
});
