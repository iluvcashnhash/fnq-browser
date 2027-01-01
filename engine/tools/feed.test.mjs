import assert from "node:assert/strict";
import { test } from "node:test";
import { add, check, isNewer, newKey, versionIn } from "./feed.mjs";

const { secret, key } = newKey();
const image = Buffer.from("an image");
const make = (more) => add({ image, version: "0.23.4.57", url: "https://example.com/FnQ.dmg", system: "13.0", secret, key, ...more });

test("a version is newer by its numbers and not by its letters", () => {
  assert(isNewer("0.23.4.100", "0.23.4.99"));
  assert(isNewer("0.24.0.2", "0.23.9.900"));
  assert(!isNewer("0.23.4.57", "0.23.4.57"));
  assert(!isNewer("0.23.4.9", "0.23.4.10"));
  assert.throws(() => isNewer("0.23.4", "0.23.4.1"), /four numbers/);
});

test("the signed image fits the feed, and a changed one does not", () => {
  const feed = make();
  assert(check({ feed, image, key }));
  assert(!check({ feed, image: Buffer.from("an imagE"), key }));
  assert(!check({ feed, image: Buffer.from("an image and more"), key }));
  assert(!check({ feed, image, key: newKey().key }));
});

test("the feed never goes back, also when an older build is finished later", () => {
  const before = make();
  assert.throws(() => make({ version: "0.23.4.56", before }), /not newer/);
  assert.throws(() => make({ before }), /not newer/);
  assert.equal(versionIn(make({ version: "0.23.5.58", before })), "0.23.5.58");
});

test("a damaged old feed stops the publishing", () => assert.throws(() => make({ before: "<html>502</html>" }), /no version/));

test("a secret of another key, no secret and an address without https are refused", () => {
  assert.throws(() => make({ secret: newKey().secret }), /does not belong/);
  assert.throws(() => make({ secret: "" }), /32 bytes/);
  assert.throws(() => make({ url: "http://example.com/FnQ.dmg" }), /safe address/);
});

test("comments in the notes are not shown to people", () => {
  const feed = make({ notes: "<!-- news: pdf, cross -->\nFaster\n<!-- two\nlines -->\nand safer" });
  assert.match(feed, />Faster\nand safer<\/description>/);
  assert.doesNotMatch(feed, /news:|lines/);
});

test("notes cannot break out of the feed", () => {
  const feed = make({ notes: 'Faster & safer <b>"now"</b></description><sparkle:version>9.9.9.9</sparkle:version>' });
  assert.equal(feed.match(/<sparkle:version>/g).length, 1);
  assert.equal(versionIn(feed), "0.23.4.57");
});
