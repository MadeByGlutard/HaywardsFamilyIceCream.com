/** Store info's lists: tags are saved as text, rows as an object with a name. */
type Data = Record<string, unknown>;

const entries = (saved: unknown) =>
  (Array.isArray(saved) ? saved : [])
    .map((entry) => String((typeof entry === "string" ? entry : entry?.name) ?? "").trim())
    .filter(Boolean);

export const storeLists = (data: Data) => ({
  flavorHeadings: entries(data.flavor_headings),
  capitalWords: entries(data.capital_words),
  allergenChoices: entries(data.allergen_choices),
});
