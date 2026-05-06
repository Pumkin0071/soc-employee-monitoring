const browserApi = globalThis.chrome;

function storageGet(keys) {
  return new Promise((resolve) => browserApi.storage.local.get(keys, resolve));
}

function storageSet(values) {
  return new Promise((resolve) => browserApi.storage.local.set(values, resolve));
}

async function restore() {
  const values = await storageGet(["serverUrl", "username", "officeStart", "officeEnd"]);
  document.getElementById("serverUrl").value = values.serverUrl || "http://localhost:8000";
  document.getElementById("username").value = values.username || "";
  document.getElementById("officeStart").value = values.officeStart ?? 9;
  document.getElementById("officeEnd").value = values.officeEnd ?? 18;
}

document.getElementById("settings-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  await storageSet({
    serverUrl: document.getElementById("serverUrl").value.trim() || "http://localhost:8000",
    username: document.getElementById("username").value.trim() || "unknown",
    officeStart: Number(document.getElementById("officeStart").value || 9),
    officeEnd: Number(document.getElementById("officeEnd").value || 18),
  });
  document.getElementById("status").textContent = "Saved.";
});

restore();
