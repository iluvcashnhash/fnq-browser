/**
 * Runs inside the top page only, never in frames. Without `login` it reports
 * what it found; with it, it fills the fields and submits nothing.
 * It must stay self-contained: the browser sends only this function's source.
 */
export function fillLogin(login) {
  const inputs = [];
  (function collect(root) {
    for (const node of root.querySelectorAll("*")) {
      if (node.localName === "input") inputs.push(node);
      if (node.shadowRoot) collect(node.shadowRoot);
    }
  })(document);
  // An invisible field is a classic way to steal a login, so those are left alone.
  const opacity = (node) => {
    let all = 1;
    for (let n = node; n; n = n.parentElement ?? n.getRootNode().host) all *= Number(getComputedStyle(n).opacity);
    return all;
  };
  const reachable = (i) => {
    const r = i.getBoundingClientRect();
    const page = document.scrollingElement ?? document.documentElement;
    const [x, y] = [r.left + r.width / 2, r.top + r.height / 2];
    if (x + scrollX < 0 || y + scrollY < 0 || x + scrollX > page.scrollWidth || y + scrollY > page.scrollHeight) return false;
    // A field scrolled out of view cannot be tested for clipping.
    if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) return true;
    return i.getRootNode().elementsFromPoint(x, y).includes(i);
  };
  const usable = (i) => !i.disabled && !i.readOnly && i.offsetWidth > 8 && i.offsetHeight > 8
    && i.checkVisibility({ visibilityProperty: true }) && opacity(i) > 0.2 && reachable(i);
  const visible = inputs.filter(usable);
  const passwords = visible.filter((i) => i.type === "password");
  const password = passwords.find((i) => i.autocomplete !== "new-password") ?? passwords[0];
  const texts = visible.filter((i) => ["text", "email", "tel"].includes(i.type));
  const username = password
    ? texts.filter((i) => i.form === password.form && visible.indexOf(i) < visible.indexOf(password)).at(-1)
    : texts.find((i) => i.type === "email" || /user|email|login/i.test(`${i.autocomplete} ${i.name} ${i.id}`));
  if (login) {
    // Agents may never read these fields again, see page-tools.js.
    const hidden = (globalThis.fnqHidden ??= new WeakSet());
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
    for (const [field, value] of [[username, login.username], [password, login.password]]) {
      if (!field || !value) continue;
      hidden.add(field);
      set.call(field, value); // frameworks that wrap `value` still notice this
      for (const type of ["input", "change"]) field.dispatchEvent(new Event(type, { bubbles: true }));
    }
    (password ?? username)?.focus();
  }
  return { origin: location.origin, found: Boolean(password ?? username) };
}
