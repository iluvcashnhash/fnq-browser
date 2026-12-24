/** Formulas: what counts as one, what of it gets through, and how it is read aloud. No browser is needed. */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { blockAt, formulas, parted, unfinished } from "../../extension/lib/math/find.js";
import { treeOf } from "../../extension/lib/math/tree.js";
import { plainFormula, saidFormula, saidText } from "../../extension/lib/math/words.js";
import { gapIn, isRight, plainText, sameText, spokenText } from "../../extension/lib/flash/check.js";

const S = String.raw;
const found = (text) => formulas(text).map((f) => f.tex);

test("the library is the file that was checked", () => {
  const sum = createHash("sha256").update(readFileSync(new URL("../../extension/lib/math/temml.js", import.meta.url))).digest("hex");
  assert.equal(sum, "761e46717adae3eb72ff6181cd7c5ba7b38cf78da49589a349b410c2d59b83a0");
});

test("formulas are found in text", () => {
  for (const [text, ...tex] of [
    [S`($\vec{V} = \text{const}$)`, S`\vec{V} = \text{const}`], [S`прочие $\vec{R}$, и $x$.`, S`\vec{R}`, "x"], ["$5$ и $x+1$", "5", "x+1"], ["$$x^2$$", "x^2"], ["a $$x$$ b", "x"],
    [S`\(a+b\) и \[c\]`, "a+b", "c"], [S`$\$5 + x$`, S`\$5 + x`], [S`$v_{\text{ср}} = 5$-й`, S`v_{\text{ср}} = 5`], ["$$\na\n+b\n$$", "\na\n+b\n"], ["**$x$**", "x"], ["цена $5, а $x$", "x"], ["$F_{тяги} = ma$", "F_{тяги} = ma"],
  ]) assert.deepEqual(found(text), tex, text);
  assert.deepEqual(parted("a $x$ b"), ["a ", { source: "$x$", tex: "x", block: false }, " b"]);
  assert.deepEqual(formulas("$$x$$ $y$").map((f) => f.block), [true, false]);
});

test("money, code and addresses are no formulas", () => {
  for (const text of ["от $5 до $10", "от $5 до 10$", "from $5 to 10$", "$5", "5$ и 10$", "100$-200$", "US$5 and US$6", "$HOME/bin:$PATH", "`$x$`", "`a` `$x$ $y$`", "https://a.example/$x$", "$ x $", "$x $", "$$", "$$$$", "$$ $$", S`\$x\$`, "$x\ny$", S`\(a`, S`\\(a\\)`, "", "Цена $20 за штуку, скидка $3."]) assert.deepEqual(found(text), [], text);
});

test("a text of nothing but formulas stays readable and quick", () => {
  assert.doesNotMatch(plainText("$x$ ".repeat(7000)), /[\ue000-\ufaff]/);
  const started = performance.now();
  for (const piece of ["$a ", "$$a", "$x$ ", "`a", "$\\", "\\"]) found(piece.repeat(30_000));
  assert.ok(performance.now() - started < 2000);
});

test("a formula may go over several lines", () => {
  assert.deepEqual(blockAt(["$$", "x", "$$", "b"], 0), { last: 2, text: "$$\nx\n$$" });
  assert.deepEqual(blockAt([S`\[`, S`a \\`, S`b \]`], 0), { last: 2, text: "\\[\na \\\\\nb \\]" });
  for (const lines of [["$$", "x"], ["$$", "", "$$"], ["$$x$$", "a"], ["$$", "x", "$$ and more"], ["a", "$$"]]) assert.equal(blockAt(lines, 0), null, lines.join("|"));
  for (const text of ["$K^*K", S`$\vec{a`, S`a \(b`, "$x$ и $y_"]) assert.equal(unfinished(text), true, text);
  for (const text of ["$x$", "$5 and **b", "$AAPL is **up", "a", "$ x"]) assert.equal(unfinished(text), false, text);
});

const tags = (part, out = new Set()) => { if (typeof part !== "string" && part) { out.add(part.tag); part.kids.forEach((kid) => tags(kid, out)); } return out; };
test("what people write in school and at a university is read", () => {
  for (const [tex, ...wanted] of [
    [S`\vec{R}`, "mover"], [S`\overrightarrow{AB}`, "mover"], [S`\frac{a}{b}`, "mfrac"], [S`\sqrt[3]{x}`, "mroot"], [S`\sqrt{x}`, "msqrt"], [S`x_i^2`, "msubsup"], [S`\alpha\Omega`], [S`\sum_{i=1}^{n} x`, "munderover"],
    [S`\int_0^\infty e^{-x}\,dx`, "msubsup"], [S`\lim_{x \to 0} x`, "munder"], [S`v_{\text{ср}}`, "mtext"], [S`F_{тяги}`], [S`\begin{pmatrix}1&2\\3&4\end{pmatrix}`, "mtable"], [S`\begin{cases}x & x>0\\0 & \text{иначе}\end{cases}`, "mtable"],
    [S`a \le b \ge c \ne d \approx e`], [S`a \to b \Rightarrow c \iff d`], [S`\begin{aligned}a&=b\\c&=d\end{aligned}`, "mtable"], [S`\xrightarrow{t}`], [S`\ce{2H2 + O2 -> 2H2O}`], [S`\mathbb{R}`], [S`90^\circ`],
  ]) { const tree = treeOf(tex, true); assert.ok(tree, tex); for (const tag of wanted) assert.ok(tags(tree).has(tag), `${tag} in ${tex}`); }
});

test("nothing but formulas gets through", () => {
  for (const tex of [S`\href{https://a.example}{x}`, S`\url{https://a.example}`, S`\includegraphics{https://a.example/a.png}`, S`\style{color:red}{x}`, S`\class{card}{x}`, S`\id{a}{x}`, S`\data{a=b}{x}`, S`\label{a}x\ref{a}`,
    S`\frac{a`, S`\nosuchthing`, "", S`\def\a{\a\a}\a`, `${"{".repeat(3000)}x${"}".repeat(3000)}`, "x".repeat(4001)]) {
    const tree = treeOf(tex);
    if (tree) assert.deepEqual([...tags(tree)].filter((tag) => !/^m/.test(tag)), [], tex);
    if (/href|url|graphics|ref|frac|nosuch|def/.test(tex)) assert.equal(tree, null, tex);
    assert.ok(!JSON.stringify(tree ?? "").includes("a.example"), tex);
  }
  assert.equal(treeOf(S`\text{<img src=x onerror=alert(1)>}`).kids.every((kid) => kid.tag === "mtext" || typeof kid === "string"), true, "words stay words");
  // A formula leaves nothing behind for the next one.
  treeOf(S`\gdef\secret{x}\secret`);
  assert.equal(treeOf(S`\secret`), null);
});

test("formulas are read as words", () => {
  for (const [tex, ru, en] of [
    [S`\vec{R}`, "вектор эр", "vector R"], [S`\vec{V} = \text{const}`, "вектор вэ равно константа", "vector V equals constant"], ["x^2", "икс в квадрате", "x squared"], [S`\frac{a}{b}`, "а делить на бэ", "a over b"],
    [S`\sqrt{x}`, "корень из икс", "the square root of x"], [S`90^\circ`, "90 градусов", "90 degrees"], [S`\alpha + \beta`, "альфа плюс бэта".replace("бэта", "бета"), "alpha plus beta"], [S`|x| \le 5`, "модуль икс меньше или равно 5", "the absolute value of x is at most 5"],
    [S`\sum_{i=1}^{n} x_i`, "сумма по и от 1 до эн икс и", "the sum over i from 1 to n x i"], [S`\lim_{x \to 0} x`, "предел при икс стремящемся к 0, икс", "the limit as x goes to 0, x"], [S`\int_0^\infty x\,dx`, "интеграл от 0 до бесконечности икс дэ икс", "the integral from 0 to infinity x d x"],
    [S`\sin x`, "синус икс", "sine x"], [S`10^{-3}`, "10 в степени минус 3", "10 to the power of minus 3"], ["E = mc^2", "е равно эм цэ в квадрате", "E equals m c squared"],
  ]) assert.deepEqual([saidFormula({ tex }, "ru"), saidFormula({ tex }, "en")], [ru, en], tex);
  assert.equal(saidText(S`Равнодействующая $\vec{R}$ равна нулю.`), "Равнодействующая вектор эр равна нулю.");
  assert.equal(saidText(S`The force $\vec{R}$ is zero.`), "The force vector R is zero.");
  assert.deepEqual([saidText("$x$", "ru"), saidText("$x$", "en"), saidText("от $5 до $10")], ["икс", "x", "от $5 до $10"]);
  for (const tex of [S`\frac{a`, S`\begin{pmatrix}1&2\\3&4\end{pmatrix}`, S`\xrightarrow{t}\boxed{x}`, S`\begin{cases}x&y\\z&w\end{cases}`]) for (const language of ["ru", "en"]) assert.doesNotMatch(saidFormula({ tex }, language), /[\\${}^_]|undefined|null/, tex);
});

test("an answer with a formula can be typed in signs or as LaTeX", () => {
  assert.equal(plainText(S`**Сила** $\vec{R} = 0$`), "Сила R⃗ = 0");
  assert.equal(plainFormula({ source: "?", tex: S`\frac{a}{b}` }), "a/b");
  assert.equal(plainFormula({ source: S`$\frac{a$`, tex: S`\frac{a` }), S`$\frac{a$`);
  assert.equal(plainText("$a*b*c$ и *d*"), "a∗b∗c и d".normalize("NFKC"));
  const FORCE = S`Равнодействующая $\vec{R} = 0$`, LONG = S`Тело движется равномерно и прямолинейно, если равнодействующая всех сил $\vec{R} = 0$`;
  for (const [given, right, result] of [
    ["x^2", "$x^2$", true], ["x²", "$x^2$", true], ["$x^2$", "$x^2$", true], ["x^3", "$x^2$", false], ["2^x", "$x^2$", false], ["x", "$x^2$", false], ["x^2", "$x$", false], [S`$\frac{a}{b}$`, S`$\frac ab$`, true],
    ["a/b", S`$\frac{a}{b}$`, true], ["b/a", S`$\frac{a}{b}$`, false], ["a+b/c", S`$\frac{a+b}{c}$`, false], ["(a+b)/c", S`$\frac{a+b}{c}$`, true], ["a-b", "$a+b$", false], ["a - b", "$a-b$", true], ["b-a", "$a-b$", false],
    ["E=mc^2", "$E = mc^2$", true], ["e = m*c^2", "$E = mc^2$", true], ["x<=5", S`$x \le 5$`, true], ["x<5", S`$x \le 5$`, false], ["V = const", S`$\vec V = \text{const}$`, true], ["F_тяги = ma", "$F_{тяги} = ma$", true], ["sin x/x", S`$\frac{\sin x}{x}$`, true],
    ["sqrt(x)", S`$\sqrt{x}$`, true], ["", "$x$", false], ["-5", "$x$", false], ["это x^2", "$x^2$", true],
    ["равнодействующая R=0", FORCE, true], ["равнодействующая", FORCE, false], ["R = 0", FORCE, false], ["равнодействующая R = 1", FORCE, false],
    ["тело движется равномерно, прямолинейно, равнодействующая сил равна R = 0", LONG, true], ["тело движется равномерно и прямолинейно без равнодействующей", LONG, false], ["тело движется равномерно и прямолинейно, если R = 1", LONG, false],
  ]) assert.equal(isRight(given, right), result, `${given} / ${right}`);
  assert.deepEqual([sameText("a-b", "$a-b$"), sameText("a b", "$a-b$"), sameText("b-a", "$a-b$"), isRight("E=mc^2", "$E = mc^2$", { smart: false }), isRight("e=mc^2", "$E = mc^2$", { smart: false })], [true, false, false, true, false]);
  assert.equal(spokenText(S`**Вектор** $\vec{R}$`, "en"), "Вектор вектор эр");
  // A gap never cuts a formula.
  for (let n = 0; n < 40; n++) {
    const gap = gapIn(S`Равнодействующая $\vec{Force} = 1234$ всегда нулевая`, "Что?", () => n / 40);
    assert.ok(["Равнодействующая", "всегда", "нулевая"].includes(gap.word), gap.word);
    assert.equal(`${gap.before}${gap.word}${gap.after}`, S`Равнодействующая $\vec{Force} = 1234$ всегда нулевая`);
  }
  assert.equal(gapIn("$x = 1234$", "Что?"), null);
});
