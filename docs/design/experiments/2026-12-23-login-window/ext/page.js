addEventListener("click", (e) => {
  if (!e.isTrusted) return;
  if (e.target.id === "star") chrome.runtime.sendMessage({ star: true });
  if (e.target.id === "go") chrome.runtime.sendMessage({ typed: document.querySelector("input").value, at: location.pathname });
}, true);
