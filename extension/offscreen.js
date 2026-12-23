// navigator.clipboard needs a focused page, which this one never is.
chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (sender.id !== chrome.runtime.id || typeof message.copy !== "string") return;
  const box = document.getElementById("t");
  box.value = message.copy;
  box.select();
  respond(document.execCommand("copy"));
  box.value = "";
});
