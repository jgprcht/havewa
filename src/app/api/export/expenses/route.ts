import { getTranslations } from "next-intl/server";
import { auth } from "@/auth";
import { actingTenantId } from "@/lib/acting-tenant";
import { accountLabel, typeLabelWith } from "@/lib/cost-account";
import { roleAllows } from "@/lib/rbac";
import { prisma } from "@/lib/prisma";
import { toCsv, csvResponse } from "@/lib/csv";
import { loadCostTypes } from "@/server/cost-types";

// Ausgabentabelle als CSV, ein Jahr oder alle.
export async function GET(req: Request) {
  const session = await auth();
  if (!session?.user) return new Response("Unauthorized", { status: 401 });
  if (!roleAllows(session.user.role, ["VERWALTER", "BUCHHALTUNG"])) return new Response("Forbidden", { status: 403 });

  const tenantId = await actingTenantId(session.user);
  const year = Number(new URL(req.url).searchParams.get("year")) || null;
  const t = await getTranslations({ locale: "de" });
  const typeLabel = typeLabelWith(await loadCostTypes(tenantId), (k) => t(`costType.${k}`));
  const person = { select: { firstName: true, lastName: true } } as const;
  const list = await prisma.expense.findMany({
    where: { tenantId, ...(year ? { date: { gte: new Date(Date.UTC(year, 0, 1)), lt: new Date(Date.UTC(year + 1, 0, 1)) } } : {}) },
    include: { property: { select: { name: true } }, unit: { select: { label: true } }, account: { select: { number: true, name: true } }, paidBy: person, forPerson: person },
    orderBy: [{ date: "asc" }, { createdAt: "asc" }],
  });
  const full = (p: { firstName: string; lastName: string }) => [p.firstName, p.lastName].filter(Boolean).join(" ");
  const rows = list.map((e) => [
    e.date.toISOString().slice(0, 10),
    e.property?.name ?? "",
    e.unit?.label ?? "",
    e.account ? accountLabel(e.account) : typeLabel(e.type),
    e.payee ?? "",
    e.note ?? "",
    e.paidBy ? full(e.paidBy) : t("expenses.company"),
    e.isPrivate ? (e.forPerson ? t("expenses.privateOf", { name: full(e.forPerson) }) : t("expenses.privateOpen")) : t("expenses.company"),
    Number(e.amount).toFixed(2).replace(".", ","),
  ]);
  const head = [t("expenses.date"), t("expenses.property"), t("expenses.unit"), t("expenses.account"), t("expenses.payee"), t("expenses.note"), t("expenses.paidBy"), t("expenses.for"), t("expenses.amount")];
  return csvResponse(`ausgaben-${year ?? "alle"}.csv`, toCsv(head, rows));
}
