/**
 * Cuts secrets out of text before an agent gets it. Known shapes only, so this
 * is a second line of defence: password and card fields are never read at all.
 */
export const CUT = "[secret hidden by fnq]";

// A page chooses this text, so no shape may take long on any input: runs that can fail late have an end.
const SHAPES = [
  /-----BEGIN [A-Z ]*PRIVATE KEY(?: BLOCK)?-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY(?: BLOCK)?-----|$)/g,
  /\b(?:sk|pk|rk)[-_](?:[a-zA-Z0-9]+[-_])*[A-Za-z0-9_-]{16,}/g, // OpenAI, Anthropic, Stripe
  /\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,}|glpat-[A-Za-z0-9_-]{18,})/g,
  /\bxox[abeprs]-[A-Za-z0-9-]{10,}/g,
  /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g,
  /\bAIza[A-Za-z0-9_-]{35}/g,
  /\bnpm_[A-Za-z0-9]{30,}/g,
  /\beyJ[A-Za-z0-9_-]{8,2000}\.[A-Za-z0-9_-]{8,8000}\.[A-Za-z0-9_-]+/g, // JSON web tokens
  /\botpauth:\/\/[^\s"'<>)]+/g,
];
const IN_ADDRESS = /([?&#]([\w-]{1,100})=)[^&#\s"'<>)\]]+/g;
const SECRET_NAME = /token|secret|passw|pwd|signature|session|otp|^(?:(?:api[_-]?)?key|code|sig|auth|sid)$/i;
const DIGITS = /(?<![\d.])\d(?:[ -]?\d){12,18}(?![\d.])/g;

/** Card numbers carry a check digit, so most other long numbers stay. */
function isCard(text) {
  const digits = text.replace(/\D/g, "");
  if (!/^(?:[2-6]\d{14,18}|3[47]\d{13})$/.test(digits)) return false;
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    let d = Number(digits.at(-1 - i));
    if (i % 2 && (d *= 2) > 9) d -= 9;
    sum += d;
  }
  return sum % 10 === 0;
}

/** `known` holds secrets that fnq itself has put into a page. */
export function redact(text, known = []) {
  for (const secret of known) {
    // The same secret inside JSON or an address looks different.
    for (const form of new Set([secret, JSON.stringify(secret).slice(1, -1), encodeURIComponent(secret)])) text = text.replaceAll(form, CUT);
  }
  for (const shape of SHAPES) text = text.replace(shape, CUT);
  return text.replace(IN_ADDRESS, (all, start, name) => (SECRET_NAME.test(name) ? start + CUT : all)).replace(DIGITS, (found) => (isCard(found) ? CUT : found));
}
