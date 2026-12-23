// Ausgabentabelle: Prüfung einer Zeile, Kapital je Gesellschafter mit Ausgleich, private Ausgaben.

/** Wert des Felds „Für“: Gesellschaft, privat noch offen, sonst die Personen-ID. */
export const FOR_COMPANY = "";
export const FOR_OPEN = "?";

export type ExpenseError = "date" | "account" | "amount" | "privatePaidByPerson";

/** Prüft eine Zeile; null = in Ordnung. */
export function expenseError(r: { date: Date | null; account: string; amount: number; paidById: string | null; isPrivate: boolean }): ExpenseError | null {
  if (!r.date || Number.isNaN(+r.date)) return "date";
  if (!r.account) return "account";
  // DECIMAL(12,2)
  if (!Number.isFinite(r.amount) || Math.round(r.amount * 100) === 0 || Math.abs(r.amount) >= 1e10) return "amount";
  // Selbst bezahlt und privat genutzt berührt die Gesellschaft nicht
  if (r.isPrivate && r.paidById) return "privatePaidByPerson";
  return null;
}

export type CapitalExpense = {
  amount: number;
  propertyId: string | null;
  paidById: string | null;
  isPrivate: boolean;
  forPersonId: string | null;
};
export type CapitalEntry = { personId: string; propertyId: string; type: string; amount: number };
export type CapitalShare = { personId: string; propertyId: string; share: number };

export type CapitalPerson = {
  personId: string;
  /** selbst bezahlte Ausgaben der Gesellschaft */
  expenses: number;
  /** Gesellschafterkonto am Objekt: Einlagen und Auslagen abzüglich Erstattungen und Entnahmen */
  account: number;
  contributed: number;
  /** Soll nach Anteilen */
  target: number;
  /** contributed − target: positiv = mehr eingebracht als der eigene Anteil */
  difference: number;
  /** private Ausgaben, die die Gesellschaft bezahlt hat, abzüglich Rückzahlungen */
  privateOpen: number;
};
export type CapitalOverview = {
  people: CapitalPerson[];
  /** Personen, die keine Gesellschafter sind: ihre Auslagen sind kein Kapital */
  others: { personId: string; paid: number; privateOpen: number }[];
  /** Zahlungen zwischen den Gesellschaftern, die das eingebrachte Kapital auf die Anteile bringen */
  transfers: { from: string; to: string; amount: number }[];
  /** privat, aber noch keiner Person zugeordnet */
  privateUnassigned: number;
};

const cents = (n: number) => Math.round(n * 100);
const SIGN: Record<string, number> = { EINLAGE: 1, AUSLAGE: 1, ERSTATTUNG: -1, ENTNAHME: -1 };

/**
 * Eingebrachtes Kapital je Person über alle Objekte und der Ausgleich nach Anteilen.
 * Das Soll wird je Objekt nach den heutigen Anteilen verteilt. Allgemeine Ausgaben und Objekte ohne
 * Gesellschafter folgen dem Durchschnitt der Anteile über die Objekte. Privates bleibt außen vor.
 * `partners`: alle heutigen und früheren Gesellschafter. Ist niemand hinterlegt, zählt jeder Zahler, dann ohne Ausgleich.
 */
export function capitalOverview(o: { expenses: CapitalExpense[]; entries: CapitalEntry[]; shares: CapitalShare[]; partners: string[] }): CapitalOverview {
  type Acc = { expenses: number; account: number; target: number; privateOpen: number };
  const people = new Map<string, Acc>();
  const person = (id: string) => {
    let p = people.get(id);
    if (!p) people.set(id, (p = { expenses: 0, account: 0, target: 0, privateOpen: 0 }));
    return p;
  };
  const byProperty = new Map<string, { personId: string; share: number }[]>();
  for (const s of o.shares) {
    if (!(s.share > 0)) continue;
    person(s.personId);
    byProperty.set(s.propertyId, [...(byProperty.get(s.propertyId) ?? []), { personId: s.personId, share: s.share }]);
  }
  const average = new Map<string, number>();
  for (const list of byProperty.values()) for (const s of list) average.set(s.personId, (average.get(s.personId) ?? 0) + s.share);
  const general = [...average].map(([personId, share]) => ({ personId, share }));

  const pools = new Map<string, number>();
  const pool = (propertyId: string | null, c: number) => {
    const key = propertyId && byProperty.has(propertyId) ? propertyId : "";
    pools.set(key, (pools.get(key) ?? 0) + c);
  };
  const partners = new Set(o.partners);
  const isPartner = (id: string) => !partners.size || partners.has(id);
  const others = new Map<string, { paid: number; privateOpen: number }>();
  const other = (id: string) => {
    let x = others.get(id);
    if (!x) others.set(id, (x = { paid: 0, privateOpen: 0 }));
    return x;
  };
  let unassigned = 0;
  for (const e of o.expenses) {
    const c = cents(e.amount);
    if (e.isPrivate) {
      if (e.forPersonId) (isPartner(e.forPersonId) ? person : other)(e.forPersonId).privateOpen += c;
      else unassigned += c;
      continue;
    }
    if (!e.paidById) continue;
    if (!isPartner(e.paidById)) {
      other(e.paidById).paid += c;
      continue;
    }
    person(e.paidById).expenses += c;
    pool(e.propertyId, c);
  }
  for (const e of o.entries) {
    const c = cents(e.amount) * (SIGN[e.type] ?? 0); // Forderungen sind noch kein Geld
    if (!c) continue;
    person(e.personId).account += c;
    pool(e.propertyId, c);
  }
  // Erst über alle Objekte summieren, dann einmal auf Cent runden: je Objekt gerundet liefen die Restcents auf
  const exact = new Map<string, number>();
  let total = 0;
  for (const [key, c] of pools) {
    const list = byProperty.get(key) ?? general;
    const whole = list.reduce((s, x) => s + x.share, 0);
    if (!whole) continue;
    total += c;
    for (const x of list) exact.set(x.personId, (exact.get(x.personId) ?? 0) + (c * x.share) / whole);
  }
  const parts = [...exact].map(([id, raw]) => ({ id, floor: Math.floor(raw + 1e-6), raw }));
  let rest = total - parts.reduce((s, x) => s + x.floor, 0);
  for (const x of [...parts].sort((a, b) => b.raw - b.floor - (a.raw - a.floor))) person(x.id).target = x.floor + (rest-- > 0 ? 1 : 0);

  // Ohne Anteile kein Soll und damit kein Ausgleich
  const hasShares = general.length > 0;
  const rows = [...people].map(([personId, p]) => {
    const contributed = p.expenses + p.account;
    return { personId, ...p, contributed, difference: hasShares ? contributed - p.target : 0 };
  });
  const give = rows.filter((r) => r.difference < 0).map((r) => ({ id: r.personId, left: -r.difference })).sort((a, b) => b.left - a.left);
  const take = rows.filter((r) => r.difference > 0).map((r) => ({ id: r.personId, left: r.difference })).sort((a, b) => b.left - a.left);
  const transfers: CapitalOverview["transfers"] = [];
  for (let i = 0, j = 0; i < give.length && j < take.length; ) {
    const c = Math.min(give[i].left, take[j].left);
    transfers.push({ from: give[i].id, to: take[j].id, amount: c / 100 });
    give[i].left -= c;
    take[j].left -= c;
    if (!give[i].left) i++;
    if (!take[j].left) j++;
  }
  return {
    people: rows.map((r) => ({
      personId: r.personId, expenses: r.expenses / 100, account: r.account / 100,
      contributed: r.contributed / 100, target: r.target / 100, difference: r.difference / 100, privateOpen: r.privateOpen / 100,
    })),
    others: [...others].map(([personId, x]) => ({ personId, paid: x.paid / 100, privateOpen: x.privateOpen / 100 })),
    transfers,
    privateUnassigned: unassigned / 100,
  };
}
