/**
 * These run inside the top page only, never in frames, after login-fields.js. They submit nothing.
 * They must stay self-contained: the browser sends only the source of each function.
 */

/** The fields with the star come first, and then what a click in fnq itself also allows. Without `login` it reports what it found; with it, it fills the fields. */
export function fillLogin(login) {
  const { fnqFields } = globalThis;
  const found = fnqFields.login() ?? fnqFields.login({ loose: true });
  if (login && found) {
    for (const [field, value] of [[found.username, login.username], [found.password, login.password]]) if (field && value) fnqFields.put(field, value);
    (found.password ?? found.username).focus();
  }
  return { origin: location.origin, found: Boolean(found) };
}

/** Writes a one-time code, one digit into each box if there are several. */
export function fillCode(code) {
  const { fnqFields } = globalThis;
  const fields = fnqFields.code();
  const fits = Boolean(fields) && (fields.length === 1 || !code || fields.length === code.length);
  if (code && fits) {
    fields.forEach((field, i) => fnqFields.put(field, fields.length === 1 ? code : code[i]));
    fields.at(-1).focus();
  }
  return { origin: location.origin, found: fits };
}
