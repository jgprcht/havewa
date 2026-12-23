"use server";

import { revalidatePath } from "next/cache";
import { audit } from "@/lib/audit";
import { accountLabel, parseAccountChoice } from "@/lib/cost-account";
import { FOR_COMPANY, FOR_OPEN, expenseError, type ExpenseError } from "@/lib/expenses";
import { prisma } from "@/lib/prisma";
import { requireWriter } from "@/lib/rbac";
import { parseDecimal } from "@/lib/schemas";

export type ExpenseInput = {
  id: string | null; // null = neue Zeile
  date: string; // YYYY-MM-DD
  propertyId: string;
  unitId: string;
  account: string; // „acc:<id>“ oder „type:<TYP>“ wie bei den Kostenpositionen
  payee: string;
  note: string;
  amount: string;
  paidById: string; // leer = Gesellschaft
  forId: string; // leer = Gesellschaft, "?" = privat noch offen, sonst Person
};
export type ExpenseResult = { ok: true } | { error: ExpenseError | "reference" | "gone" };

const clean = (v: string, max: number) => String(v ?? "").trim().slice(0, max);

/** Zeile der Ausgabentabelle anlegen oder ändern. */
export async function saveExpense(input: ExpenseInput): Promise<ExpenseResult> {
  const user = await requireWriter();
  const { tenantId } = user;
  const date = /^\d{4}-\d{2}-\d{2}$/.test(input.date) ? new Date(`${input.date}T00:00:00Z`) : null;
  const amount = Math.round(parseDecimal(String(input.amount ?? "")) * 100) / 100;
  const paidById = input.paidById || null;
  const isPrivate = input.forId !== FOR_COMPANY;
  const forPersonId = isPrivate && input.forId !== FOR_OPEN ? input.forId : null;
  const choice = parseAccountChoice(String(input.account ?? ""));
  const error = expenseError({ date, account: choice ? input.account : "", amount, paidById, isPrivate });
  if (error || !choice) return { error: error ?? "account" };

  const propertyId = input.propertyId || null;
  const unitId = (propertyId && input.unitId) || null;
  const personIds = [...new Set([paidById, forPersonId].filter((x): x is string => !!x))];
  // Verweise müssen zum Mandanten gehören, die Einheit zum Objekt
  const [property, unit, persons, account] = await Promise.all([
    propertyId ? prisma.property.count({ where: { id: propertyId, tenantId } }) : 1,
    unitId ? prisma.unit.count({ where: { id: unitId, tenantId, building: { propertyId: propertyId! } } }) : 1,
    personIds.length ? prisma.person.count({ where: { id: { in: personIds }, tenantId } }) : 0,
    "accountId" in choice ? prisma.costAccount.findFirst({ where: { id: choice.accountId, tenantId }, select: { id: true, number: true, name: true, costType: true } }) : null,
  ]);
  if (!property || !unit || persons !== personIds.length || ("accountId" in choice && !account)) return { error: "reference" };

  const data = {
    date: date!, propertyId, unitId, amount, paidById, isPrivate, forPersonId,
    accountId: account?.id ?? null,
    type: "type" in choice ? choice.type : account!.costType,
    payee: clean(input.payee, 200) || null,
    note: clean(input.note, 1000) || null,
  };
  const summary = `${input.date} · ${account ? accountLabel(account) : data.type} · ${amount.toFixed(2)}`;
  if (input.id) {
    const r = await prisma.expense.updateMany({ where: { id: input.id, tenantId }, data });
    if (!r.count) return { error: "gone" };
    await audit(user, "UPDATE", "Expense", input.id, summary);
  } else {
    const e = await prisma.expense.create({ data: { ...data, tenantId }, select: { id: true } });
    await audit(user, "CREATE", "Expense", e.id, summary);
  }
  revalidatePath("/", "layout");
  return { ok: true };
}

export async function deleteExpense(fd: FormData): Promise<void> {
  const user = await requireWriter();
  const id = String(fd.get("id") ?? "");
  const e = await prisma.expense.findFirst({ where: { id, tenantId: user.tenantId }, select: { date: true, type: true, amount: true, account: { select: { number: true, name: true } } } });
  if (!e) return;
  await prisma.expense.deleteMany({ where: { id, tenantId: user.tenantId } });
  await audit(user, "DELETE", "Expense", id, `${e.date.toISOString().slice(0, 10)} · ${e.account ? accountLabel(e.account) : e.type} · ${Number(e.amount).toFixed(2)}`);
  revalidatePath("/", "layout");
}
