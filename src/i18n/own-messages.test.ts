import { expect, it } from "vitest";
import { routing } from "./routing";
import de from "../../messages/own/de.json";
import original from "../../messages/de.json";

const keys = (o: object, prefix = ""): string[] =>
  Object.entries(o).flatMap(([k, v]) => (v && typeof v === "object" ? keys(v, `${prefix}${k}.`) : [`${prefix}${k}`]));

it("eigene Texte: gleiche Schlüssel in allen Sprachen, kein Bereich des Originals überschrieben", async () => {
  for (const locale of ["en", "pt-BR"]) {
    expect(routing.locales).toContain(locale);
    expect(keys((await import(`../../messages/own/${locale}.json`)).default).sort()).toEqual(keys(de).sort());
  }
  for (const k of Object.keys(de)) expect(original).not.toHaveProperty(k);
});
