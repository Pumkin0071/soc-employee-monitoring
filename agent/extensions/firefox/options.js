const browserApi = globalThis.browser ?? globalThis.chrome;

async function restore() {
  const values = await browserApi.storage.local.get(["serverUrl", "username", "officeStart", "officeEnd"]);
  document.getElementById("serverUrl").value = values.serverUrl || "http://localhost:8000";
  document.getElementById("username").value = values.username || "";
  document.getElementById("officeStart").value = values.officeStart ?? 9;
  document.getElementById("officeEnd").value = values.officeEnd ?? 18;
}

document.getElementById("settings-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  await browserApi.storage.local.set({
    serverUrl: document.getElementById("serverUrl").value.trim() || "http://localhost:8000",
    username: document.getElementById("username").value.trim() || "unknown",
    officeStart: Number(document.getElementById("officeStart").value || 9),
    officeEnd: Number(document.getElementById("officeEnd").value || 18),
  });
  document.getElementById("status").textContent = "Saved.";
});

restore();
