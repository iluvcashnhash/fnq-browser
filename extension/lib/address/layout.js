/** Text typed with the wrong keyboard layout, Russian and English. */
const EN = "`qwertyuiop[]asdfghjkl;'zxcvbnm,./";
const RU = "ёйцукенгшщзхъфывапролджэячсмитьбю.";

const turn = (text, from, to) => [...text].map((c) => {
  const low = c.toLowerCase();
  const at = from.indexOf(low);
  return at < 0 ? c : c === low ? to[at] : to[at].toUpperCase();
}).join("");

/** The same keys in the other layout, or null if that makes no sense. */
export function otherLayout(text) {
  const russian = /[а-яё]/i.test(text);
  if (russian && /[a-z]/i.test(text)) return null;
  const other = russian ? turn(text, RU, EN) : turn(text, EN, RU);
  return russian || /[а-яё]/i.test(other) && /[a-z`;'[\]]/i.test(text) ? other : null;
}

const share = (text, letters) => [...text].filter((c) => letters.includes(c)).length / text.length;
const couldBeRussian = (word) => /^[бвгджзклмнпрстфхцчшщ]$/.test(word) ? "вксб".includes(word) : /[аеёиоуыэюя]/.test(word) && !/^[ьъы]|[аеёиоуыэюяьъ][ьъ]|(.)\1\1|[бвгджзйклмнпрстфхцчшщ]{5}/.test(word);

/** Whether the text can be no English words but can be Russian ones. `ghbdtn` is `привет`. */
export function mistyped(text) {
  text = text.trim().toLowerCase();
  // `https` would be a passable Russian word.
  if (!/^[a-z;',.[\]` ]{5,}$/.test(text) || /\bhttps\b|\.[a-z]{2,}$/.test(text)) return false;
  const letters = otherLayout(text)?.replaceAll(" ", "");
  return !!letters && share(text.replaceAll(" ", ""), "aeiouy") < 0.2 && share(letters, "аеёиоуыэюя") >= 0.25 && otherLayout(text).split(/ +/).every(couldBeRussian);
}
