import { getTranslations } from "next-intl/server";
import { Download, TriangleAlert } from "lucide-react";
import { ExpenseSheet, type SheetRow } from "@/components/expense-sheet";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Link } from "@/i18n/navigation";
import { accountChoice, accountLabel, accountOptions } from "@/lib/cost-account";
import { FOR_COMPANY, FOR_OPEN } from "@/lib/expenses";
import { money } from "@/lib/format";
import { prisma } from "@/lib/prisma";
import { roleAllows, WRITE_ROLES } from "@/lib/rbac";
import { loadCostTypes } from "@/server/cost-types";
import { loadCapital } from "@/server/expenses";

/** Ausgabentabelle mit eingebrachtem Kapital und privaten Ausgaben je Gesellschafter. */
export async function ExpenseTab({
  tenantId,
  year: yearParam,
  role,
  locale,
  currency,
  df,
}: {
  tenantId: string;
  year?: string;
  role: Parameters<typeof roleAllows>[0];
  locale: string;
  currency: string;
  df: string;
}) {
  const t = await getTranslations("expenses");
  const tType = await getTranslations("costType");
  const now = new Date().getUTCFullYear();
  const all = yearParam === "all";
  const year = Number(yearParam) || now;
  const [list, capital, properties, persons, costAccounts, costTypes, range] = await Promise.all([
    prisma.expense.findMany({
      where: { tenantId, ...(all ? {} : { date: { gte: new Date(Date.UTC(year, 0, 1)), lt: new Date(Date.UTC(year + 1, 0, 1)) } }) },
      orderBy: [{ date: "desc" }, { createdAt: "desc" }],
    }),
    loadCapital(tenantId),
    prisma.property.findMany({
      where: { tenantId },
      orderBy: { name: "asc" },
      select: { id: true, name: true, buildings: { orderBy: { createdAt: "asc" }, select: { name: true, units: { select: { id: true, label: true } } } } },
    }),
    prisma.person.findMany({ where: { tenantId }, orderBy: [{ lastName: "asc" }, { firstName: "asc" }], select: { id: true, firstName: true, lastName: true } }),
    prisma.costAccount.findMany({ where: { tenantId }, select: { id: true, number: true, name: true, costType: true, active: true } }),
    loadCostTypes(tenantId),
    prisma.expense.aggregate({ where: { tenantId }, _min: { date: true }, _max: { date: true } }),
  ]);
  const m = (x: number) => money(x, locale, currency);
  const partnerIds = new Set(capital.partnerIds);
  const people = persons
    .map((p) => ({ id: p.id, name: [p.firstName, p.lastName].filter(Boolean).join(" "), partner: partnerIds.has(p.id) }))
    .sort((a, b) => Number(b.partner) - Number(a.partner));
  const nameOf = new Map(people.map((p) => [p.id, p.name]));
  // Gleiche Auswahl wie bei den Kostenpositionen; inaktive Konten bleiben an alten Zeilen lesbar
  const own = new Map(costAccounts.map((a) => [`acc:${a.id}`, a]));
  const accounts = accountOptions(costAccounts.map((a) => ({ ...a, active: true })), (k) => tType(k), null, costTypes).map((o) => {
    const a = own.get(o.value);
    return { value: o.value, label: a ? accountLabel(a) : o.label, option: o.label, active: a?.active ?? true };
  });
  const from = Math.min(range._min.date?.getUTCFullYear() ?? now, year, now);
  const to = Math.max(range._max.date?.getUTCFullYear() ?? now, year, now);
  const years = Array.from({ length: to - from + 1 }, (_, i) => to - i);
  const rows: SheetRow[] = list.map((e) => ({
    id: e.id,
    date: e.date.toISOString().slice(0, 10),
    propertyId: e.propertyId ?? "",
    unitId: e.unitId ?? "",
    account: accountChoice(e),
    payee: e.payee ?? "",
    note: e.note ?? "",
    amount: Number(e.amount),
    paidById: e.paidById ?? "",
    forId: e.isPrivate ? (e.forPersonId ?? FOR_OPEN) : FOR_COMPANY,
  }));

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <CardTitle className="text-base">{t("capital")}</CardTitle>
          <p className="text-xs text-muted-foreground">{t("capitalHint")}</p>
        </CardHeader>
        <CardContent className="space-y-4">
          {capital.partnerIds.length === 0 && (
            <p className="text-sm text-muted-foreground">
              {t("noPartners")}{" "}
              <Link href={properties.length === 1 ? `/properties/${properties[0].id}` : "/properties"} className="underline">
                {t("toProperties")}
              </Link>
            </p>
          )}
          {capital.people.length > 0 && (
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {capital.people.map((p) => (
                <div key={p.personId} className="rounded-lg border p-3 text-sm" data-testid={`capital-${p.personId}`}>
                  <div className="text-muted-foreground">{nameOf.get(p.personId)}</div>
                  <div className="text-xl font-semibold tabular-nums">{m(p.contributed)}</div>
                  <dl className="mt-2 space-y-0.5 text-xs text-muted-foreground [&>div]:flex [&>div]:justify-between [&_dd]:tabular-nums">
                    <div><dt>{t("ownExpenses")}</dt><dd>{m(p.expenses)}</dd></div>
                    <div><dt>{t("ownAccount")}</dt><dd>{m(p.account)}</dd></div>
                    {capital.partnerIds.length > 0 && <div><dt>{t("target")}</dt><dd>{m(p.target)}</dd></div>}
                    <div className="border-t pt-1 text-foreground"><dt>{t("privateBalance")}</dt><dd>{m(p.privateOpen)}</dd></div>
                  </dl>
                </div>
              ))}
            </div>
          )}
          {capital.transfers.map((x) => (
            <p key={`${x.from}${x.to}`} className="text-sm font-medium" data-testid="capital-transfer">
              {t("transfer", { from: nameOf.get(x.from) ?? "", to: nameOf.get(x.to) ?? "", amount: m(x.amount) })}
            </p>
          ))}
          {capital.others.length > 0 && (
            <div className="text-sm" data-testid="capital-others">
              <p className="text-xs text-muted-foreground">{t("othersTitle")}</p>
              {capital.others.map((o) => (
                <p key={o.personId} className="tabular-nums">
                  {nameOf.get(o.personId)}: {[o.paid !== 0 && `${t("othersPaid")} ${m(o.paid)}`, o.privateOpen !== 0 && `${t("othersPrivate")} ${m(o.privateOpen)}`].filter(Boolean).join(", ")}
                </p>
              ))}
            </div>
          )}
          {capital.privateUnassigned !== 0 && (
            <p className="flex items-center gap-1.5 text-sm" data-testid="private-unassigned">
              <TriangleAlert className="size-4 shrink-0 text-amber-600 dark:text-amber-400" />
              {t("unassigned", { amount: m(capital.privateUnassigned) })}
            </p>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-2 space-y-0">
          <div className="space-y-1">
            <CardTitle className="text-base">{t("title")}</CardTitle>
            <p className="text-xs text-muted-foreground">
              {t("hint")}{" "}
              <Link href="/finances?tab=chart" className="underline">{t("editAccounts")}</Link>
            </p>
          </div>
          <form method="get" className="flex flex-wrap items-center gap-2">
            <input type="hidden" name="tab" value="expenses" />
            <select name="y" defaultValue={all ? "all" : String(year)} aria-label={t("year")} className="h-8 rounded-lg border border-input bg-transparent px-2 text-sm dark:bg-input/30">
              {years.map((y) => <option key={y} value={y}>{y}</option>)}
              <option value="all">{t("allYears")}</option>
            </select>
            <Button size="sm" variant="outline" type="submit">{t("show")}</Button>
            <Button size="sm" variant="outline" render={<a href={`/api/export/expenses${all ? "" : `?year=${year}`}`} />}>
              <Download className="size-4" />
              CSV
            </Button>
          </form>
        </CardHeader>
        <CardContent>
          <ExpenseSheet
            key={all ? "all" : year}
            rows={rows}
            defaultDate={all || year === now ? new Date().toISOString().slice(0, 10) : `${year}-12-31`}
            properties={properties.map((p) => ({
              id: p.id,
              name: p.name,
              // Bei mehreren Gebäuden den Gebäudenamen voranstellen, „Whg 1“ gibt es sonst doppelt
              units: p.buildings
                .flatMap((b) => b.units.map((u) => ({ id: u.id, label: p.buildings.length > 1 ? `${b.name} · ${u.label}` : u.label })))
                .sort((a, b) => a.label.localeCompare(b.label, "de", { numeric: true })),
            }))}
            accounts={accounts}
            people={people}
            canWrite={roleAllows(role, WRITE_ROLES)}
            fmt={{ locale, currency, df }}
          />
        </CardContent>
      </Card>
    </div>
  );
}
