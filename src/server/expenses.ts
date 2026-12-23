import "server-only";
import { capitalOverview } from "@/lib/expenses";
import { activeAt } from "@/lib/partners";
import { prisma } from "@/lib/prisma";

/** Kapital je Gesellschafter über alle Objekte und Jahre, nach den heute gültigen Anteilen. */
export async function loadCapital(tenantId: string) {
  const [expenses, partners] = await Promise.all([
    prisma.expense.findMany({
      where: { tenantId, OR: [{ paidById: { not: null } }, { isPrivate: true }] },
      select: { amount: true, propertyId: true, paidById: true, isPrivate: true, forPersonId: true },
    }),
    prisma.propertyPartner.findMany({
      where: { tenantId },
      select: { propertyId: true, personId: true, share: true, validFrom: true, validTo: true, entries: { select: { type: true, amount: true } } },
      orderBy: { createdAt: "asc" },
    }),
  ]);
  const now = new Date();
  const partnerIds = [...new Set(partners.map((p) => p.personId))];
  const overview = capitalOverview({
    partners: partnerIds,
    expenses: expenses.map((e) => ({ ...e, amount: Number(e.amount) })),
    entries: partners.flatMap((p) => p.entries.map((e) => ({ personId: p.personId, propertyId: p.propertyId, type: e.type, amount: Number(e.amount) }))),
    shares: partners.filter((p) => activeAt(p, now)).map((p) => ({ propertyId: p.propertyId, personId: p.personId, share: Number(p.share) })),
  });
  return { ...overview, partnerIds };
}
