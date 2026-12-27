// Store info's lists, as Field Kit saves them.
import assert from "node:assert/strict";
import test from "node:test";
import { storeLists } from "../src/lib/store-lists.ts";
import { json } from "./database.mjs";

test("tags and rows both come out as names, without empty ones", () => {
  assert.deepEqual(
    storeLists({
      flavor_headings: [{ name: "Sorbet" }, { name: " Ice cream " }, { name: "" }, {}],
      capital_words: ["Reese’s", ""],
      allergen_choices: [],
    }),
    { flavorHeadings: ["Sorbet", "Ice cream"], capitalWords: ["Reese’s"], allergenChoices: [] },
  );
});

test("a list nobody has filled in is empty", () => {
  assert.deepEqual(storeLists({ capital_words: null }), {
    flavorHeadings: [],
    capitalWords: [],
    allergenChoices: [],
  });
});

test("the seed's lists are where the site looks for them", () => {
  const [{ data }] = json("seed/seed.json").content.store;
  for (const list of Object.values(storeLists(data))) assert.ok(list.length);
});
