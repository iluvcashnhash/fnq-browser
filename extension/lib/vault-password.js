/** The password of the vault. It stands in for Touch ID on computers that have none. */
import { attempt, el, host, t } from "./ui.js";

const field = (name, label, complete) => el("input", { type: "password", name, required: true, autocomplete: complete, spellcheck: false, "aria-label": t(label), placeholder: t(label) });

/** One click, one run: opening takes a moment, and a second try must not wait behind the first. */
function form(label, main, run, ...fields) {
  const go = el("button", { class: main }, t(label));
  return el("form", { class: "start", autocomplete: "off", onsubmit: async (e) => {
    e.preventDefault();
    if (go.disabled) return;
    go.disabled = true;
    await attempt(run)(new FormData(e.target));
    go.disabled = false;
  } }, ...fields, go);
}

/** Opens the vault, and then calls `done`. */
export function enterPassword(done, main = "button main") {
  const typed = field("password", "vaultPassword", "off");
  return form("unlock", main, async (data) => {
    try { await host("vault_unlock_password", { password: data.get("password") }); } catch (e) { typed.select(); throw e; }
    await done();
  }, typed);
}

/** Asks twice, because nobody sees what is typed. */
export const choosePassword = (done, main = "button main") => form("save", main, async (data) => {
  if (data.get("password") !== data.get("again")) throw Object.assign(new Error("not the same"), { code: "password_differs" });
  await host("vault_set_password", { password: data.get("password") });
  await done();
}, field("password", "vaultPasswordNew", "new-password"), field("again", "vaultPasswordAgain", "new-password"));
