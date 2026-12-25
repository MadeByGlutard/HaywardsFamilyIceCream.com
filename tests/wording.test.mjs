// The business's name and the words visitors read are EmDash's: none of them in the code.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";

const root = new URL("../src/", import.meta.url);
const seed = JSON.parse(readFileSync(new URL("../seed/seed.json", import.meta.url), "utf8"));

const files = readdirSync(root, { recursive: true })
  .filter((file) => /\.(astro|tsx?)$/.test(file) && !file.startsWith("admin/"))
  .map((file) => ({
    file,
    text: readFileSync(
      new URL(encodeURI(file).replace(/[[\]]/g, encodeURIComponent), root),
      "utf8",
    ),
  }));

/** Apostrophes and "&" can be written more than one way. */
const plain = (text) => text.replace(/’|&#39;|&apos;/g, "'").replace(/&amp;/g, "&");

const holders = (words) =>
  files.filter(({ text }) => plain(text).includes(plain(words))).map(({ file }) => file);

test("the site's name and address are only in EmDash", () => {
  const { address, phone, email } = seed.content.store[0].data;

  for (const words of [seed.settings.title, address, "Elm Street", phone, email])
    assert.deepEqual(holders(words), [], words);
});

test("Store info's wording is only in Store info", () => {
  const { fields } = seed.collections.find(({ slug }) => slug === "store");
  const store = seed.content.store[0].data;

  for (const field of [
    "directions_button",
    "email_button",
    "hiring_label",
    "closing_call",
    "contact_heading",
    "blog_empty",
    "reopening_line",
    "reopening_note",
  ]) {
    assert.ok(
      fields.some(({ slug }) => slug === field),
      `${field} is in the form`,
    );

    assert.ok(store[field], `${field} starts with text`);
    assert.deepEqual(holders(store[field].replace(/ ?\{date\}\.?/, " $")), [], field);
  }
});
