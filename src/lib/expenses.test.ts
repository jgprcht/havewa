import { describe, expect, it } from "vitest";
import { capitalOverview as overview, expenseError, type CapitalExpense } from "./expenses";

const x = (amount: number, paidById: string | null, more: Partial<CapitalExpense> = {}): CapitalExpense => ({
  amount, paidById, propertyId: "h1", isPrivate: false, forPersonId: null, ...more,
});
// Gesellschafter sind, wenn nicht anders angegeben, alle mit Anteil
const capitalOverview = (o: Omit<Parameters<typeof overview>[0], "partners"> & { partners?: string[] }) =>
  overview({ partners: [...new Set(o.shares.map((s) => s.personId))], ...o });
const half = [
  { propertyId: "h1", personId: "a", share: 50 },
  { propertyId: "h1", personId: "b", share: 50 },
];
const of = (r: ReturnType<typeof capitalOverview>, id: string) => r.people.find((p) => p.personId === id)!;

describe("capitalOverview", () => {
  it("zählt selbst bezahlte Ausgaben, Ausgleich ist die halbe Differenz", () => {
    const r = capitalOverview({
      expenses: [x(1000, "a"), x(500, "a"), x(2500.5, "b"), x(9999, null)],
      entries: [], shares: half,
    });
    expect(of(r, "a")).toMatchObject({ expenses: 1500, contributed: 1500 });
    expect(of(r, "b").contributed).toBe(2500.5);
    expect(r.transfers).toEqual([{ from: "a", to: "b", amount: 500.25 }]);
  });

  it("Rückgaben mindern das Kapital", () => {
    const r = capitalOverview({ expenses: [x(100, "a"), x(-40, "a")], entries: [], shares: half });
    expect(of(r, "a").contributed).toBe(60);
    expect(r.transfers).toEqual([{ from: "b", to: "a", amount: 30 }]);
  });

  it("Privates ist kein Kapital: Person schuldet den Betrag, Rückzahlung gleicht aus, Offenes extra", () => {
    const p = { isPrivate: true, propertyId: null };
    const r = capitalOverview({
      expenses: [x(200, null, { ...p, forPersonId: "a" }), x(-50, null, { ...p, forPersonId: "a" }), x(75, null, p)],
      entries: [], shares: half,
    });
    expect(of(r, "a")).toMatchObject({ contributed: 0, privateOpen: 150 });
    expect(r.privateUnassigned).toBe(75);
    expect(r.transfers).toEqual([]);
  });

  it("Gesellschafterkonto zählt mit: Einlage und Auslage plus, Erstattung und Entnahme minus, Forderung nicht", () => {
    const e = (type: string, amount: number) => ({ personId: "a", propertyId: "h1", type, amount });
    const r = capitalOverview({
      expenses: [], entries: [e("EINLAGE", 5000), e("AUSLAGE", 300), e("ERSTATTUNG", 300), e("ENTNAHME", 1000), e("FORDERUNG", 9000)], shares: half,
    });
    expect(of(r, "a").account).toBe(4000);
    expect(r.transfers).toEqual([{ from: "b", to: "a", amount: 2000 }]);
  });

  it("Anteile gelten je Objekt; Allgemeines und Objekte ohne Gesellschafter nach dem Durchschnitt", () => {
    const shares = [
      ...half,
      { propertyId: "h2", personId: "a", share: 90 },
      { propertyId: "h2", personId: "b", share: 10 },
    ];
    // h2: a soll 900. Allgemein: (50+90):(50+10) = 70:30
    const r = capitalOverview({ expenses: [x(1000, "b", { propertyId: "h2" }), x(100, "b", { propertyId: null }), x(100, "b", { propertyId: "h3" })], entries: [], shares });
    expect(of(r, "a").target).toBe(1040);
    expect(r.transfers).toEqual([{ from: "a", to: "b", amount: 1040 }]);
  });

  it("drei Gesellschafter: Ausgleich geht auf den Cent auf", () => {
    const shares = ["a", "b", "c"].map((personId) => ({ propertyId: "h1", personId, share: 33.3333 }));
    const r = capitalOverview({ expenses: [x(100, "a")], entries: [], shares });
    expect(r.people.reduce((s, p) => s + Math.round(p.difference * 100), 0)).toBe(0);
    expect(r.transfers.reduce((s, t) => s + Math.round(t.amount * 100), 0)).toBe(Math.round(of(r, "a").difference * 100));
  });

  it("rundet erst am Ende: halbe Cents mehrerer Objekte summieren sich nicht auf", () => {
    const shares = ["h1", "h2", "h3", "h4"].flatMap((propertyId) => ["a", "b"].map((personId) => ({ propertyId, personId, share: 50 })));
    const expenses = ["h1", "h2", "h3", "h4"].map((propertyId) => x(0.01, "a", { propertyId }));
    expect(capitalOverview({ expenses, entries: [], shares }).transfers).toEqual([{ from: "b", to: "a", amount: 0.02 }]);
  });

  it("Auslagen anderer Personen sind kein Kapital, ausgeschiedene Gesellschafter zählen weiter", () => {
    const r = capitalOverview({
      expenses: [x(100, "a"), x(40, "handwerker"), x(10, "alt"), x(5, null, { isPrivate: true, forPersonId: "handwerker" })],
      entries: [], shares: half, partners: ["a", "b", "alt"],
    });
    expect(r.others).toEqual([{ personId: "handwerker", paid: 40, privateOpen: 5 }]);
    expect(r.people.map((p) => [p.personId, p.contributed, p.target])).toEqual([["a", 100, 55], ["b", 0, 55], ["alt", 10, 0]]);
    expect(r.transfers).toEqual([{ from: "b", to: "a", amount: 45 }, { from: "b", to: "alt", amount: 10 }]);
  });

  it("ohne hinterlegte Anteile kein Ausgleich", () => {
    const r = capitalOverview({ expenses: [x(100, "a")], entries: [], shares: [] });
    expect(of(r, "a")).toMatchObject({ contributed: 100, difference: 0 });
    expect(r.transfers).toEqual([]);
  });
});

describe("expenseError", () => {
  const ok = { date: new Date("2026-01-01"), account: "type:SONSTIGE", amount: 10, paidById: null, isPrivate: false };
  it("prüft Datum, Konto, Betrag und die Kombination privat/selbst bezahlt", () => {
    expect(expenseError(ok)).toBeNull();
    expect(expenseError({ ...ok, amount: -10 })).toBeNull();
    expect(expenseError({ ...ok, date: null })).toBe("date");
    expect(expenseError({ ...ok, account: "" })).toBe("account");
    expect(expenseError({ ...ok, amount: 0 })).toBe("amount");
    expect(expenseError({ ...ok, amount: NaN })).toBe("amount");
    expect(expenseError({ ...ok, isPrivate: true })).toBeNull();
    expect(expenseError({ ...ok, isPrivate: true, paidById: "a" })).toBe("privatePaidByPerson");
  });
});
