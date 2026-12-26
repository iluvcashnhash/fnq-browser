/**
 * Finds the fields for a name, a password and a one-time code. Runs in web pages, in fnq's own world, before
 * login-page.js and before the functions of lib/fill.js, and offers them `fnqFields`.
 */
globalThis.fnqFields = (() => {
  const words = (...texts) => texts.join(" ").replace(/([a-zа-яё])([A-ZА-ЯЁ])/g, "$1 $2").replace(/[_\-./]+/g, " ").toLowerCase();
  const marks = (i) => i.autocomplete.toLowerCase().split(/\s+/);
  const about = (i) => words(i.name, i.id, i.placeholder, i.ariaLabel ?? "", ...[...i.labels ?? []].map((l) => l.textContent.slice(0, 200)));

  /** Every input of the page, also in open shadow roots. */
  function inputs(root = document, out = []) {
    for (const node of root.querySelectorAll("*")) {
      if (node.localName === "input") out.push(node);
      if (node.shadowRoot) inputs(node.shadowRoot, out);
    }
    return out;
  }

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
  const seen = (i) => i.offsetWidth > 8 && i.offsetHeight > 8
    && i.checkVisibility({ visibilityProperty: true }) && opacity(i) > 0.2 && reachable(i);
  const usable = (i) => !i.disabled && !i.readOnly && seen(i);
  /** Something else lies on top, so nobody could type there. */
  const covered = (i) => {
    const r = i.getBoundingClientRect();
    const [x, y] = [r.left + Math.min(12, r.width / 4), r.top + r.height / 2];
    if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) return false;
    const top = i.getRootNode().elementsFromPoint(x, y).find((n) => !/^fnq-/.test(n.localName));
    return Boolean(top && top !== i && !i.contains(top) && !top.contains(i) && ![...i.labels ?? []].some((l) => l.contains(top)) && top.getBoundingClientRect().width > r.width);
  };

  /* ---------- codes ---------- */

  const SURE = /\b(?:totp|otp|one time|2fa|mfa|two (?:step|factor))\b|одноразов/;
  const CODE = /\b(?:verif\w*|auth\w*|confirm\w*|sms|login|sign ?in) (?:code|number)\b|код\S* (?:подтвержд|проверк|из (?:sms|смс|письма|приложения)|для входа)|\bпроверочн\S* код/;
  const OTHER = /\bpin\b|пин|cvv|cvc|csc|card|карт|\bzip|post ?(?:al )?code|postal|индекс|promo|coupon|discount|gift|voucher|referral|invite|промо|скидк|country|area/;
  const marked = (i) => marks(i).includes("one-time-code");
  /** How many characters fit, as far as the page says. */
  const size = (i) => (i.maxLength > 0 ? i.maxLength : Number(/\{(?:\d+,)?(\d+)\}/.exec(i.pattern)?.[1] ?? 0));
  function isCode(i) {
    if (marked(i)) return true;
    if (!["text", "tel", "number", "password"].includes(i.type)) return false;
    const text = about(i);
    if (SURE.test(text)) return size(i) !== 1;
    return CODE.test(text) && !OTHER.test(text) && size(i) >= 4 && size(i) <= 8;
  }
  const single = (i) => i.maxLength === 1 && ["text", "tel", "number", "password"].includes(i.type);
  function code(all = inputs()) {
    let run = [];
    const runs = [];
    for (const i of [...all, null]) {
      if (i && single(i) && usable(i) && (!run.length || i.form === run[0].form)) { run.push(i); continue; }
      if (run.length >= 4 && run.length <= 8) runs.push(run);
      run = i && single(i) && usable(i) ? [i] : [];
    }
    const spoken = (i) => {
      const group = i.closest("fieldset, [role=group], [aria-label]:not(input)");
      return `${about(i)} ${words(group?.ariaLabel ?? "", group?.querySelector("legend")?.textContent ?? "")}`;
    };
    const boxes = runs.find((r) => !OTHER.test(spoken(r[0])));
    if (boxes) return boxes;
    const one = all.find((i) => isCode(i) && usable(i));
    return one ? [one] : null;
  }

  /* ---------- names and passwords ---------- */

  /** Fields of a payment card. Its security code often looks like a password and must not be kept as one. */
  const isCard = (i) => marks(i).some((m) => m.startsWith("cc-")) || (i.type === "password" && /cvv|cvc|\bcsc\b|security code|код безопасности/.test(about(i)));

  const SIGN_IN = /\b(?:log ?in|log ?on|sign ?in|sign ?on|signin|auth|oauth|sso|session)\b|войти|вход|авториз/;
  const NOT_SIGN_IN = /\b(?:sign ?up|register|create|subscribe|subscription|newsletter|join)\b|регистр|создать|подпис/;
  const named = (i) => i.type === "email" || /user|email|login/i.test(`${i.autocomplete} ${i.name} ${i.id}`);
  function signsIn(i) {
    if (marks(i).includes("username")) return true;
    if (!named(i)) return false;
    const { form } = i;
    const buttons = form ? [...form.elements].filter((n) => n.type === "submit").map((n) => n.value || n.innerText).join(" ").slice(0, 300) : "";
    if (NOT_SIGN_IN.test(words(buttons))) return false;
    return SIGN_IN.test(words(buttons, form?.getAttribute("action") ?? "", form?.id ?? "", form?.className ?? "", location.pathname));
  }

  const TEXTS = ["text", "email", "tel"];
  /** The name that belongs to a password: a field before it in the same form, best one that says so. */
  function nameBefore(password, visible) {
    const texts = visible.slice(0, visible.indexOf(password)).filter((i) => TEXTS.includes(i.type) && !isCard(i) && i.form === password.form);
    return texts.findLast(named) ?? texts.at(-1);
  }

  /** `loose` is for a click in fnq itself. The star needs a better reason to stand in a page. */
  function login({ loose = false, all = inputs() } = {}) {
    const visible = all.filter((i) => [...TEXTS, "password"].includes(i.type) && !isCode(i) && !isCard(i) && !single(i) && usable(i));
    const passwords = visible.filter((i) => i.type === "password");
    const known = passwords.find((i) => !marks(i).includes("new-password"));
    const password = known ?? (loose ? passwords[0] : undefined);
    if (!password && passwords.length) return null;
    const texts = visible.filter((i) => i.type !== "password");
    const username = password ? nameBefore(password, visible) : texts.find(loose ? named : signsIn);
    return password || username ? { username, password } : null;
  }

  // What fnq wrote, which is no news to it. Every filling runs this file again, so the list must outlive it.
  const ours = globalThis.fnqOurs ??= new WeakMap();
  function put(field, value) {
    // Agents may never read these fields again, see page-tools.js.
    (globalThis.fnqHidden ??= new WeakSet()).add(field);
    ours.set(field, value);
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(field, value); // frameworks that wrap `value` still notice this
    for (const type of ["input", "change"]) field.dispatchEvent(new Event(type, { bubbles: true }));
  }

  return { inputs, login, code, isCode, marked, covered, put, nameBefore, isCard, seen, usable, words, isOurs: (field) => ours.get(field) === field.value };
})();
