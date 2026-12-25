/**
 * Which steps need the owner's yes on every run: those that pay, send, publish, delete, order or confirm.
 * It is asked too often rather than too rarely, because a wrong click cannot be taken back.
 */
const list = (words) => new RegExp(`(?<!\\p{L})(?:${words.replace(/\s+/g, "|")})`, "iu");
/** Ends the word right here. */
const END = "(?!\\p{L})";
const whole = (words) => new RegExp(`(?<!\\p{L})(?:${words.trim().replace(/\s+/g, "|").replaceAll("_", "\\s+")})${END}`, "iu");

// Stems, so that every ending counts. Letters are compared without ё.
const DOES_RU = list(`оплати оплачи заплати уплати купи покупаю приобре заказать закажи заказываю оформи оформля отправи отправля отправь послать пошли опублик публикова размести размеща
выложи поделиться удали удаля стереть сотри очисти отмени отменя аннулир подтверди подтвержда соглас приня прими подписать подпиши подпис[ыа]ва отписать отпиши перевести переведи пополни
списать снять_деньги вывести забронир бронир активир деактив подключи отключи продли продлева расторг пожертвова голосова проголосова ответить пожаловаться завершить_заказ закрыть_сч закрыть_договор`.replaceAll("_", "\\s+"));
const DOES_EN = whole(`pay paying buy purchase order_now place_(?:an_|your_|my_|the_)?order order_(?:it|this|and) reorder check\\s*-?out subscribe unsubscribe donate send resend submit publish post repost share tweet
delete remove erase wipe discard cancel confirm approve accept agree authori[sz]e sign sign_up signup register transfer withdraw book_(?:now|it|a|this|your) reserve activate deactivate disable enable top_up renew terminate
close_(?:my_|your_|the_)?account vote reply apply proceed_to_(?:payment|checkout) unfollow follow invite`);
// "Sign in" is no signature.
const HARMLESS = /(?<!\p{L})sign(?:ed)?\s*-?\s*(?:in|out|on|off)(?!\p{L})/giu;
/** As a link these are mostly a list of what was. On a button they do something. */
const ABOUT = new RegExp(`${list("оплат платеж заказ перевод покупк подписк брон пополнени отправк подтвержд").source}|${whole("payments? orders? purchases? transfers? subscriptions? bookings? checkout donations?").source}`, "iu");
/** Answers to "Are you sure?" */
const YES = /^(?:да|ок|хорошо|согласен|yes|ok|okay|sure|got it)[.!\s]*$/iu;
const PLAIN = /^(?:продолжить|далее|дальше|готово|вперед|следующ\p{L}*|continue|next|go|go on|done|proceed|finish|complete|завершить|применить|сохранить|save)?[.!→›»\s]*$/iu;
/** What a page calls its controls for itself. "Submit" says nothing there. */
const INSIDE = whole("pay payment buy purchase delete remove destroy cancel confirm unsubscribe publish transfer withdraw checkout send");

/** The word as a person sees it: without invisible letters, wide letters and ё. */
export const plain = (text) => String(text ?? "").normalize("NFKC").replace(/[\p{Cf}\u00ad]/gu, "").replace(/ё/g, "е").replace(/Ё/g, "Е").replace(/\s+/g, " ").trim();
const does = (text) => { const said = text.replace(HARMLESS, " "); return DOES_RU.test(said) || DOES_EN.test(said); };

/**
 * Why a control needs a yes, or null. `form` tells about the form that the control sends off, if it does: its `method`,
 * and whether it is a `search` or holds a `password`. `mark` is what the owner said about the step.
 */
export function risk({ kind, name, signs = {}, near = "", form = null, nameless = false, mark = null }) {
  const [said, above] = [plain(name), plain(near)];
  const link = kind === "link" && !form;
  if (does(said) || YES.test(said) || (!link && ABOUT.test(said))) return "words";
  if (PLAIN.test(said) && !link && (does(above) || ABOUT.test(above))) return "words";
  const inside = ["id", "testid", "name", "href", "title"].map((key) => String(signs[key] ?? "").replace(/([a-z])([A-Z])/g, "$1 $2").replace(/[^\p{L}]+/gu, " "));
  if (inside.some((text) => INSIDE.test(text))) return "words";
  if (nameless) return "place";
  if (mark === "ask") return "own";
  if (form && !form.search && !form.password && mark !== "calm") return "form";
  return null;
}
