/**
 * What an agent can do inside a page. Each call runs in the page's top frame, in
 * fnq's own isolated world, where the page cannot see or change it.
 * It must stay self-contained: the browser sends only this function's source.
 */
export function pageTool({ do: what, ref, name: expected, text, enter }) {
  const LIMIT = 400;
  const squeeze = (s) => (s ?? "").replace(/[\s\u200b]+/g, " ").trim().slice(0, 160);
  const world = (globalThis.fnqAgent ??= { next: 1, refs: new Map(), known: new WeakMap() });
  // Shared with fill.js. A page can turn a password field into a readable one, and it stays secret all the same.
  const hidden = (globalThis.fnqHidden ??= new WeakSet());
  if (!world.watch) {
    world.watch = new MutationObserver((list) => { for (const m of list) if (m.oldValue?.toLowerCase() === "password") hidden.add(m.target); });
    world.watch.observe(document, { subtree: true, attributeFilter: ["type"], attributeOldValue: true });
  }

  function* all(root) {
    for (const node of root.querySelectorAll("*")) {
      yield node;
      if (node.shadowRoot) yield* all(node.shadowRoot);
    }
  }
  const ROLES = /^(button|link|checkbox|radio|tab|menuitem\w*|option|switch|combobox|textbox|searchbox|slider|spinbutton|treeitem)$/;
  const control = (n) => (n.localName === "a" && n.hasAttribute("href")) || ["button", "input", "select", "textarea", "summary"].includes(n.localName)
    || ROLES.test(n.getAttribute("role") ?? "") || n.hasAttribute("onclick") || (n.isContentEditable && !n.parentElement?.isContentEditable);
  const shown = (n) => n.type !== "hidden" && n.checkVisibility({ visibilityProperty: true, opacityProperty: true }) && n.getClientRects().length > 0;
  /** Fields whose content no agent may see, also after a page has made the text readable. */
  const WORDS = /pass(?!ive|enger|age)|pwd|\bpw\b|secret|token|api.?key|cvv|cvc|\bcsc\b|card.?num|\botp\b|\bpin\b|\b(?:2fa|mfa|totp)|(?:security|verif\w*|auth\w*|one.?time|sms|login|access|backup|recovery|confirm\w*).?code|парол|пин.?код|номер карты|код (?:безопасности|подтверждения|из |с )/i;
  const secret = (n) => n.type === "password" || hidden.has(n) || /password|one-time-code|^cc-|\scc-/.test(n.autocomplete ?? "") || /^code$/i.test(n.name) || /^code$/i.test(n.id)
    || WORDS.test(`${n.name} ${n.id} ${n.placeholder ?? ""} ${n.getAttribute("aria-label") ?? ""} ${label(n)}`);

  function label(n) {
    const by = (n.getAttribute("aria-labelledby") ?? "").split(/\s+/).map((id) => id && n.getRootNode().getElementById?.(id)?.textContent).filter(Boolean).join(" ");
    return squeeze(by || n.getAttribute("aria-label") || (n.labels?.length ? [...n.labels].map((l) => l.innerText).join(" ") : "")
      || (["submit", "button", "reset"].includes(n.type) && n.localName === "input" ? n.value : "") || (n.localName === "input" || n.localName === "select" || n.localName === "textarea" ? "" : n.innerText)
      || n.title || n.placeholder || n.querySelector?.("img[alt], svg title")?.alt || n.querySelector?.("svg title")?.textContent || n.name || n.id);
  }
  const kind = (n) => n.getAttribute("role") || ({ a: "link", select: "list", summary: "button", textarea: "field" })[n.localName]
    || (n.localName === "input" ? (["submit", "button", "reset", "image"].includes(n.type) ? "button" : ["checkbox", "radio", "file"].includes(n.type) ? n.type : "field") : n.isContentEditable ? "field" : "button");

  if (what === "look") {
    const list = [];
    let more = 0;
    for (const n of all(document)) {
      if (n.type === "password") hidden.add(n);
      if (!control(n) || !shown(n)) continue;
      if (list.length >= LIMIT) { more++; continue; }
      let id = world.known.get(n);
      if (!id) { id = `e${world.next++}`; world.known.set(n, id); world.refs.set(id, new WeakRef(n)); }
      const field = "value" in n && ["input", "textarea", "select"].includes(n.localName) && !["submit", "button", "reset", "image", "checkbox", "radio", "file"].includes(n.type);
      list.push({
        ref: id, kind: kind(n), name: label(n),
        ...(n.localName === "a" ? { to: n.href.slice(0, 300) } : {}),
        ...(field && secret(n) ? { secret: true, filled: Boolean(n.value) } : field ? { value: squeeze(n.localName === "select" ? n.selectedOptions[0]?.text : n.value) } : {}),
        ...(n.localName === "select" ? { options: [...n.options].slice(0, 60).map((o) => squeeze(o.text)) } : {}),
        ...(n.type === "checkbox" || n.type === "radio" ? { checked: n.checked } : n.hasAttribute("aria-checked") ? { checked: n.getAttribute("aria-checked") } : {}),
        ...(n.disabled ? { disabled: true } : {}),
      });
    }
    return { title: document.title, url: location.href, list, more };
  }

  const node = world.refs.get(ref)?.deref();
  if (!node?.isConnected || !shown(node)) return { error: "gone" };
  // The owner agreed to a control by its name, so it must still have that name.
  if (label(node) !== expected) return { error: "changed" };
  if (node.disabled) return { error: "disabled" };
  node.scrollIntoView({ block: "center", behavior: "instant" });

  if (what === "click") {
    if (node.type === "file") return { error: "file" };
    const r = node.getBoundingClientRect();
    const at = { bubbles: true, cancelable: true, composed: true, view: window, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, button: 0 };
    const top = node.getRootNode().elementFromPoint(at.clientX, at.clientY);
    if (top && top !== node && !node.contains(top) && !top.contains(node) && !node.labels?.[0]?.contains(top)) return { error: "covered" };
    node.dispatchEvent(new PointerEvent("pointerdown", { ...at, pointerId: 1, isPrimary: true, buttons: 1 }));
    node.dispatchEvent(new MouseEvent("mousedown", { ...at, buttons: 1 }));
    node.focus?.({ preventScroll: true });
    node.dispatchEvent(new PointerEvent("pointerup", { ...at, pointerId: 1, isPrimary: true }));
    node.dispatchEvent(new MouseEvent("mouseup", at));
    node.click();
    return { done: true };
  }

  const changed = () => { for (const type of ["input", "change"]) node.dispatchEvent(new Event(type, { bubbles: true, composed: true })); };
  if (node.localName === "select") {
    const wanted = squeeze(text);
    const option = [...node.options].find((o) => squeeze(o.text) === wanted) ?? [...node.options].find((o) => o.value === text);
    if (!option) return { error: "no_option" };
    node.value = option.value;
    changed();
  } else if (node.isContentEditable) {
    node.focus();
    getSelection().selectAllChildren(node);
    document.execCommand("insertText", false, text);
  } else if ((node.localName === "input" && !["checkbox", "radio", "file", "submit", "button", "image", "reset"].includes(node.type)) || node.localName === "textarea") {
    if (node.readOnly) return { error: "disabled" };
    node.focus();
    const proto = node.localName === "input" ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype;
    Object.getOwnPropertyDescriptor(proto, "value").set.call(node, text); // frameworks that wrap `value` still notice this
    changed();
  } else return { error: "not_a_field" };
  if (enter) {
    const key = { key: "Enter", code: "Enter", keyCode: 13, which: 13, bubbles: true, cancelable: true, composed: true };
    const go = node.dispatchEvent(new KeyboardEvent("keydown", key));
    node.dispatchEvent(new KeyboardEvent("keyup", key));
    if (go && node.localName === "input") node.form?.requestSubmit();
  }
  return { done: true };
}
