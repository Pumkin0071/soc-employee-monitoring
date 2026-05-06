// Work Monitor - Chrome Extension
// Tracks which websites are visited during office hours
// Sends data to your FastAPI backend

const SERVER_URL = "http://YOUR_SERVER_IP:8000";
const OFFICE_START = 9;   // 9 AM
const OFFICE_END = 18;    // 6 PM

function isOfficeHours() {
  const hour = new Date().getHours();
  return hour >= OFFICE_START && hour < OFFICE_END;
}

function extractDomain(url) {
  try {
    return new URL(url).hostname.replace("www.", "");
  } catch {
    return null;
  }
}

// Ignore internal/browser URLs
const IGNORED = ["newtab", "extensions", "settings", "localhost", "127.0.0.1", ""];

chrome.webNavigation.onCompleted.addListener(async (details) => {
  if (!isOfficeHours()) return;
  if (details.frameId !== 0) return; // main frame only

  const domain = extractDomain(details.url);
  if (!domain || IGNORED.some(ig => details.url.includes(ig))) return;

  const payload = {
    domain: domain,
    url: details.url,
    timestamp: new Date().toISOString(),
    // Employee username passed from agent via storage
    user: await getUsername()
  };

  try {
    await fetch(`${SERVER_URL}/site-visit`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    });
  } catch (err) {
    console.warn("[Monitor] Failed to send site visit:", err);
  }
});

async function getUsername() {
  // Agent writes username to chrome.storage on startup
  return new Promise(resolve => {
    chrome.storage.local.get(["username"], result => {
      resolve(result.username || "unknown");
    });
  });
}
