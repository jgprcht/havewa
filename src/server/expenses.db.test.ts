// Ausgabentabelle gegen die echte Datenbank: Speichern, Mandantentrennung, Kapital, Löschen.
//   HAVEWA_DB_TEST=1 npx vitest run src/server/expenses.db.test.ts
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { prisma } from "@/lib/prisma";
import { deleteExpense, saveExpense, type ExpenseInput } from "@/server/actions/expenses";
import { loadCapital } from "@/server/expenses";

const me = vi.hoisted(() => ({ tenantId: "" }));
vi.mock("@/lib/rbac", () => ({ requireWriter: async () => ({ id: "u", tenantId: me.tenantId }) }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("server-only", () => ({}));

const on = process.env.HAVEWA_DB_TEST === "1";

describe.skipIf(!on)("Ausgabentabelle", () => {
  let other = "";
  let house = "";
  let unit = "";
  let otherHouse = "";
  let ann = "";
  let ben = "";
  let stranger = "";
  let account = "";
  let otherAccount = "";
  const row = (more: Partial<ExpenseInput>): ExpenseInput => ({
    id: null, date: "2026-02-07", propertyId: house, unitId: "", account: "type:INSTANDHALTUNG",
    payee: "", note: "", amount: "100", paidById: "", forId: "", ...more,
  });
  const property = (tenantId: string, name: string) =>
    prisma.property.create({
      data: { tenantId, name, street: "Weg 1", zip: "1", city: "Ort", buildings: { create: { tenantId, name: "Haus", units: { create: { tenantId, label: "1", area: 50 } } } } },
      select: { id: true, buildings: { select: { units: { select: { id: true } } } } },
    });

  beforeAll(async () => {
    me.tenantId = (await prisma.tenant.create({ data: { name: "ZZ Ausgaben-Test" } })).id;
    other = (await prisma.tenant.create({ data: { name: "ZZ Ausgaben-Test fremd" } })).id;
    const h = await property(me.tenantId, "Haus");
    house = h.id;
    unit = h.buildings[0].units[0].id;
    otherHouse = (await property(other, "Fremd")).id;
    const person = async (tenantId: string, lastName: string) => (await prisma.person.create({ data: { tenantId, firstName: "", lastName } })).id;
    ann = await person(me.tenantId, "Ann");
    ben = await person(me.tenantId, "Ben");
    stranger = await person(other, "Fremd");
    account = (await prisma.costAccount.create({ data: { tenantId: me.tenantId, number: 4711, name: "Renovierung", costType: "INSTANDHALTUNG" } })).id;
    otherAccount = (await prisma.costAccount.create({ data: { tenantId: other, name: "Fremd", costType: "SONSTIGE" } })).id;
    await prisma.propertyPartner.createMany({ data: [ann, ben].map((personId) => ({ tenantId: me.tenantId, propertyId: house, personId, share: 50 })) });
  });
  afterAll(async () => {
    await prisma.expense.deleteMany({ where: { tenantId: { in: [me.tenantId, other] } } });
    await prisma.costAccount.deleteMany({ where: { tenantId: { in: [me.tenantId, other] } } });
    await prisma.tenant.deleteMany({ where: { id: { in: [me.tenantId, other] } } });
    await prisma.$disconnect();
  });

  it("speichert deutsche Beträge, Einheit und Zahler; Kapital und Privates werden getrennt geführt", async () => {
    expect(await saveExpense(row({ amount: "9.100,50", unitId: unit, paidById: ben }))).toEqual({ ok: true });
    expect(await saveExpense(row({ amount: "-100,50", paidById: ben }))).toEqual({ ok: true });
    expect(await saveExpense(row({ amount: "209", forId: ann, propertyId: "" }))).toEqual({ ok: true });
    expect(await saveExpense(row({ amount: "75,74", forId: "?" }))).toEqual({ ok: true });
    const c = await loadCapital(me.tenantId);
    expect(c.people.find((p) => p.personId === ben)?.contributed).toBe(9000);
    expect(c.people.find((p) => p.personId === ann)).toMatchObject({ contributed: 0, privateOpen: 209 });
    expect(c.privateUnassigned).toBe(75.74);
    expect(c.transfers).toEqual([{ from: ann, to: ben, amount: 4500 }]);
  });

  it("übernimmt das Konto aus dem Kontenplan; benutzte Konten lassen sich nicht löschen", async () => {
    expect(await saveExpense(row({ account: `acc:${account}`, note: "Konto" }))).toEqual({ ok: true });
    expect(await prisma.expense.findFirst({ where: { tenantId: me.tenantId, note: "Konto" }, select: { accountId: true, type: true } })).toEqual({ accountId: account, type: "INSTANDHALTUNG" });
    await expect(prisma.costAccount.deleteMany({ where: { id: account } })).rejects.toThrow();
  });

  it("lehnt ungültige Zeilen und fremde Verweise ab", async () => {
    const before = await prisma.expense.count({ where: { tenantId: me.tenantId } });
    expect(await saveExpense(row({ amount: "abc" }))).toEqual({ error: "amount" });
    expect(await saveExpense(row({ date: "07.02.2026" }))).toEqual({ error: "date" });
    expect(await saveExpense(row({ paidById: ann, forId: ben }))).toEqual({ error: "privatePaidByPerson" });
    expect(await saveExpense(row({ propertyId: otherHouse }))).toEqual({ error: "reference" });
    expect(await saveExpense(row({ account: "" }))).toEqual({ error: "account" });
    expect(await saveExpense(row({ account: "type:QUATSCH" }))).toEqual({ error: "account" });
    expect(await saveExpense(row({ account: `acc:${otherAccount}` }))).toEqual({ error: "reference" });
    expect(await saveExpense(row({ paidById: stranger }))).toEqual({ error: "reference" });
    expect(await saveExpense(row({ forId: stranger }))).toEqual({ error: "reference" });
    expect(await prisma.expense.count({ where: { tenantId: me.tenantId } })).toBe(before);
  });

  it("ändert und löscht nur Zeilen des eigenen Mandanten", async () => {
    const foreign = await prisma.expense.create({ data: { tenantId: other, date: new Date("2026-01-01"), type: "HEIZUNG", amount: 1 } });
    expect(await saveExpense(row({ id: foreign.id }))).toEqual({ error: "gone" });
    const fd = new FormData();
    fd.set("id", foreign.id);
    await deleteExpense(fd);
    expect(Number((await prisma.expense.findUniqueOrThrow({ where: { id: foreign.id } })).amount)).toBe(1);
  });

  it("Person mit Ausgaben lässt sich nicht löschen, der Mandant samt Ausgaben schon", async () => {
    await expect(prisma.person.delete({ where: { id: ben } })).rejects.toThrow();
    const t = await prisma.tenant.create({ data: { name: "ZZ Ausgaben-Test weg" } });
    const p = await prisma.person.create({ data: { tenantId: t.id, firstName: "", lastName: "X" } });
    await prisma.expense.create({ data: { tenantId: t.id, date: new Date("2026-01-01"), type: "HEIZUNG", amount: 1, paidById: p.id } });
    await prisma.tenant.delete({ where: { id: t.id } });
    expect(await prisma.expense.count({ where: { tenantId: t.id } })).toBe(0);
  });
});
