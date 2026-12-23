"use client";

import { useEffect, useRef, useState, useTransition, type KeyboardEvent, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { ArrowDown, ArrowUp } from "lucide-react";
import { DeleteButton } from "@/components/delete-button";
import { FOR_COMPANY, FOR_OPEN } from "@/lib/expenses";
import { intlLocale, money } from "@/lib/format";
import { cn } from "@/lib/utils";
import { deleteExpense, saveExpense } from "@/server/actions/expenses";

export type SheetRow = {
  id: string;
  date: string;
  propertyId: string;
  unitId: string;
  account: string; // „acc:<id>“ oder „type:<TYP>“
  payee: string;
  note: string;
  amount: number;
  paidById: string;
  forId: string;
};
type Draft = Omit<SheetRow, "id" | "amount"> & { amount: string };
type Col = keyof Draft;
type Option = [value: string, label: string];
type OptionGroup = { label: string; options: Option[] };

const COLS: { key: Col; className: string }[] = [
  { key: "date", className: "w-[7.75rem]" },
  { key: "propertyId", className: "w-36" },
  { key: "unitId", className: "w-24" },
  { key: "account", className: "w-40" },
  { key: "payee", className: "w-28" },
  { key: "note", className: "" },
  { key: "paidById", className: "w-[7.5rem]" },
  { key: "forId", className: "w-[7.5rem]" },
  { key: "amount", className: "w-[6.5rem] text-right" },
];
const NEW = "new";
const field = "h-8 w-full min-w-0 rounded border border-input bg-background px-1.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/50";
const filterCls = "h-8 rounded-lg border border-input bg-transparent px-2 text-sm dark:bg-input/30";

/**
 * Ausgaben wie in einer Tabellenkalkulation: Zelle anklicken, tippen, Enter speichert und springt in die
 * nächste Zeile, Escape verwirft. Verlassen der Zeile speichert ebenfalls. Nur die aktive Zeile hat Eingabefelder.
 */
export function ExpenseSheet({
  rows,
  defaultDate,
  properties,
  accounts,
  people,
  canWrite,
  fmt,
}: {
  rows: SheetRow[];
  defaultDate: string;
  properties: { id: string; name: string; units: { id: string; label: string }[] }[];
  /** Kontenplan: label in der Zelle, option in der Auswahl; inaktive nur noch zur Anzeige */
  accounts: { value: string; label: string; option: string; active: boolean }[];
  /** alle Personen, Gesellschafter zuerst */
  people: { id: string; name: string; partner: boolean }[];
  canWrite: boolean;
  fmt: { locale: string; currency: string; df: string };
}) {
  const t = useTranslations("expenses");
  const blank: Draft = { date: defaultDate, propertyId: "", unitId: "", account: "", payee: "", note: "", amount: "", paidById: "", forId: FOR_COMPANY };
  const [active, setActive] = useState<{ id: string; col: Col } | null>(null);
  const [drafts, setDrafts] = useState<Record<string, Draft>>({ [NEW]: blank });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [q, setQ] = useState("");
  const [property, setProperty] = useState("");
  const [account, setAccount] = useState("");
  const [view, setView] = useState("");
  const [sort, setSort] = useState<{ col: Col; dir: 1 | -1 } | null>(null);
  const [, start] = useTransition();
  const saving = useRef(new Set<string>());
  const table = useRef<HTMLTableElement>(null);

  // Fokus in die angeklickte Zelle, sobald die Zeile Eingabefelder hat
  useEffect(() => {
    if (!active) return;
    const el = table.current?.querySelector<HTMLElement>(`tr[data-row="${active.id}"] [data-col="${active.col}"]`);
    el?.focus();
    if (el instanceof HTMLInputElement && el.type !== "date") el.select();
  }, [active]);

  const propertyOf = new Map(properties.map((p) => [p.id, p]));
  const nameOf = new Map(people.map((p) => [p.id, p.name]));
  const accountOf = new Map(accounts.map((a) => [a.value, a]));
  const forLabel = (v: string) => (v === FOR_COMPANY ? t("company") : v === FOR_OPEN ? t("privateOpen") : t("privateOf", { name: nameOf.get(v) ?? "" }));
  const m = (x: number) => money(x, fmt.locale, fmt.currency);
  // Reiner Kalendertag: in UTC formatieren, sonst zeigt der Browser westlich von Greenwich den Vortag
  const dayFormat = fmt.df === "iso" ? null : new Intl.DateTimeFormat(intlLocale(fmt.df), { timeZone: "UTC" });
  const day = (iso: string) => (dayFormat ? dayFormat.format(new Date(iso)) : iso);
  const toDraft = ({ amount, ...r }: SheetRow): Draft => ({
    date: r.date, propertyId: r.propertyId, unitId: r.unitId, account: r.account, payee: r.payee, note: r.note,
    paidById: r.paidById, forId: r.forId,
    amount: fmt.locale === "en" ? amount.toFixed(2) : amount.toFixed(2).replace(".", ","),
  });
  const label = (d: Draft | SheetRow, col: Col): string => {
    if (col === "date") return d.date ? day(d.date) : "";
    if (col === "propertyId") return propertyOf.get(d.propertyId)?.name ?? t("general");
    if (col === "unitId") return propertyOf.get(d.propertyId)?.units.find((u) => u.id === d.unitId)?.label ?? "";
    if (col === "account") return accountOf.get(d.account)?.label ?? "";
    if (col === "paidById") return d.paidById ? (nameOf.get(d.paidById) ?? "") : t("company");
    if (col === "forId") return forLabel(d.forId);
    if (col === "amount") return typeof d.amount === "number" ? m(d.amount) : d.amount;
    return d[col];
  };

  const usedAccounts = accounts.filter((a) => rows.some((r) => r.account === a.value));

  const needle = q.trim().toLowerCase();
  const visible = rows.filter(
    (r) =>
      (!property || r.propertyId === (property === "-" ? "" : property)) &&
      (!account || r.account === account) &&
      (!view || (view === "company" ? r.forId === FOR_COMPANY : view === "own" ? !!r.paidById : view === "private" ? r.forId !== FOR_COMPANY : r.forId === FOR_OPEN)) &&
      (!needle || COLS.some((c) => label(r, c.key).toLowerCase().includes(needle))),
  );
  if (sort) {
    const key = (r: SheetRow) => (sort.col === "amount" ? r.amount : sort.col === "date" ? r.date : label(r, sort.col));
    visible.sort((a, b) => {
      const x = key(a);
      const y = key(b);
      return sort.dir * (typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y), fmt.locale, { numeric: true }));
    });
  }
  const sum = (list: SheetRow[]) => list.reduce((s, r) => s + Math.round(r.amount * 100), 0) / 100;
  const companySum = sum(visible.filter((r) => r.forId === FOR_COMPANY));
  const privateRows = visible.filter((r) => r.forId !== FOR_COMPANY);

  const without = <T,>(o: Record<string, T>, id: string) => Object.fromEntries(Object.entries(o).filter(([k]) => k !== id));
  const open = (id: string, col: Col) => {
    if (!canWrite) return;
    const row = rows.find((r) => r.id === id);
    if (row && !drafts[id]) setDrafts((d) => ({ ...d, [id]: toDraft(row) }));
    setActive({ id, col });
  };
  const change = (id: string, patch: Partial<Draft>) => {
    setDrafts((d) => {
      const next = { ...d[id], ...patch };
      if (patch.propertyId !== undefined && patch.propertyId !== d[id].propertyId) next.unitId = "";
      // Einheit ohne Objekt gewählt: das Objekt ergibt sich daraus
      if (patch.unitId && !next.propertyId) next.propertyId = properties.find((p) => p.units.some((u) => u.id === patch.unitId))?.id ?? "";
      // Privates zahlt hier immer die Gesellschaft; selbst Bezahltes ist für die Gesellschaft
      if (patch.forId && patch.forId !== FOR_COMPANY) next.paidById = "";
      if (patch.paidById) next.forId = FOR_COMPANY;
      return { ...d, [id]: next };
    });
    setErrors((e) => without(e, id));
  };
  const save = (id: string) => {
    const d = drafts[id];
    if (!d || saving.current.has(id)) return;
    const row = rows.find((r) => r.id === id);
    if (row && JSON.stringify(toDraft(row)) === JSON.stringify(d)) {
      setDrafts((x) => without(x, id));
      return;
    }
    saving.current.add(id);
    start(async () => {
      let error = "";
      try {
        const r = await saveExpense({ id: id === NEW ? null : id, ...d });
        if ("error" in r) error = t(`error.${r.error}`);
      } catch {
        error = t("error.failed");
      }
      saving.current.delete(id);
      start(() => {
        if (error) setErrors((e) => ({ ...e, [id]: error }));
        // Datum, Objekt und Zahler bleiben für die nächste Zeile stehen
        else if (id === NEW) setDrafts((x) => ({ ...x, [NEW]: { ...blank, date: d.date, propertyId: d.propertyId, unitId: d.unitId, paidById: d.paidById } }));
        else setDrafts((x) => without(x, id));
      });
    });
  };
  const cancel = (id: string) => {
    setErrors((e) => without(e, id));
    setDrafts((d) => (id === NEW ? { ...d, [NEW]: blank } : without(d, id)));
    setActive(null);
  };
  const leave = (id: string) => {
    setActive((a) => (a?.id === id ? null : a));
    const d = drafts[id];
    // Angefangene neue Zeile bleibt stehen, bis das Nötigste ausgefüllt ist
    if (id === NEW && !(d.date && d.account && d.amount.trim())) return;
    save(id);
  };
  const onKey = (e: KeyboardEvent<HTMLTableRowElement>, id: string, editing: boolean) => {
    const col = (e.target as HTMLElement).dataset?.col as Col | undefined;
    if (!editing) {
      if (e.target === e.currentTarget && (e.key === "Enter" || e.key === "F2")) {
        e.preventDefault();
        open(id, "date");
      }
      return;
    }
    if (!col) return;
    const order = [NEW, ...visible.map((r) => r.id)];
    const go = (step: number) => {
      const next = order[order.indexOf(id) + step];
      if (next) open(next, col);
    };
    if (e.key === "Escape") cancel(id);
    else if (e.key === "Enter") {
      e.preventDefault();
      if (id === NEW) {
        save(id);
        setActive({ id, col: "account" });
      } else if (order.indexOf(id) < order.length - 1) go(1); // Verlassen der Zeile speichert
      else (e.target as HTMLElement).blur();
    } else if ((e.key === "ArrowDown" || e.key === "ArrowUp") && e.target instanceof HTMLInputElement && e.target.type !== "date") {
      e.preventDefault();
      go(e.key === "ArrowDown" ? 1 : -1);
    }
  };

  const editor = (id: string, d: Draft, col: Col): ReactNode => {
    const common = { "data-col": col, "aria-label": t(COL_LABEL[col]), className: cn(field, col === "amount" && "text-right tabular-nums") };
    const option = ([v, l]: Option) => <option key={v} value={v}>{l}</option>;
    const select = (value: string, items: (Option | OptionGroup)[]) => (
      <select {...common} value={value} onChange={(e) => change(id, { [col]: e.target.value })}>
        {items.map((x) => (Array.isArray(x) ? option(x) : x.options.length > 0 && <optgroup key={x.label} label={x.label}>{x.options.map(option)}</optgroup>))}
      </select>
    );
    // Gesellschafter zuerst, damit sie bei vielen Personen oben stehen
    const persons = (name: (p: { id: string; name: string }) => string): (Option | OptionGroup)[] => {
      const options = (partner: boolean) => people.filter((p) => p.partner === partner).map((p): Option => [p.id, name(p)]);
      return people.some((p) => p.partner) ? [{ label: t("partnerGroup"), options: options(true) }, { label: t("personGroup"), options: options(false) }] : options(false);
    };
    if (col === "propertyId") return select(d.propertyId, [["", t("general")], ...properties.map((p): Option => [p.id, p.name])]);
    if (col === "unitId") {
      const units = (p?: (typeof properties)[number]) => (p?.units ?? []).map((u): Option => [u.id, u.label]);
      return select(d.unitId, [["", "–"], ...(d.propertyId ? units(propertyOf.get(d.propertyId)) : properties.map((p) => ({ label: p.name, options: units(p) })))]);
    }
    if (col === "account") {
      return select(d.account, [...(d.account ? [] : [["", t("chooseAccount")] as Option]), ...accounts.filter((a) => a.active || a.value === d.account).map((a): Option => [a.value, a.option])]);
    }
    if (col === "paidById") return select(d.paidById, [["", t("company")], ...persons((p) => p.name)]);
    if (col === "forId") return select(d.forId, [[FOR_COMPANY, t("company")], [FOR_OPEN, t("privateOpen")], ...persons((p) => forLabel(p.id))]);
    return (
      <input
        {...common}
        type={col === "date" ? "date" : "text"}
        inputMode={col === "amount" ? "decimal" : undefined}
        placeholder={id === NEW && col !== "date" ? t(COL_LABEL[col]) : undefined}
        value={d[col]}
        onChange={(e) => change(id, { [col]: e.target.value })}
      />
    );
  };

  const renderRow = (id: string, row?: SheetRow) => {
    const draft = drafts[id];
    const editing = canWrite && !!draft && (id === NEW || active?.id === id);
    const shown = draft ?? row;
    if (!shown) return null;
    return (
      <tr
        key={id}
        data-row={id}
        tabIndex={canWrite && !editing ? 0 : undefined}
        onKeyDown={(e) => onKey(e, id, editing)}
        onBlur={(e) => {
          if (editing && !e.currentTarget.contains(e.relatedTarget)) leave(id);
        }}
        className={cn("border-b align-top outline-none focus-visible:bg-muted", id === NEW && "bg-muted/40", !editing && canWrite && "cursor-cell hover:bg-muted/50")}
      >
        {COLS.map((c) => (
          <td
            key={c.key}
            className={cn("px-1 py-1", c.className)}
            onClick={editing ? undefined : () => open(id, c.key)}
            onFocus={editing ? () => active?.id !== id && setActive({ id, col: c.key }) : undefined}
          >
            {editing ? (
              editor(id, draft, c.key)
            ) : (
              <div className={cn("truncate px-1.5 py-1.5", c.key === "amount" && "tabular-nums", c.key === "forId" && shown.forId !== FOR_COMPANY && "font-medium text-amber-700 dark:text-amber-400", c.key === "paidById" && shown.paidById && "font-medium")} title={label(shown, c.key)}>
                {label(shown, c.key)}
              </div>
            )}
            {c.key === "account" && errors[id] && <p role="alert" className="px-1.5 pt-1 text-xs text-destructive">{errors[id]}</p>}
          </td>
        ))}
        <td className="w-10 py-1">{canWrite && row && !editing && <DeleteButton action={deleteExpense} id={id} />}</td>
      </tr>
    );
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("search")} aria-label={t("search")} className={cn(filterCls, "w-44")} />
        <select value={property} onChange={(e) => setProperty(e.target.value)} aria-label={t("property")} className={filterCls}>
          <option value="">{t("allProperties")}</option>
          {properties.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          <option value="-">{t("general")}</option>
        </select>
        <select value={account} onChange={(e) => setAccount(e.target.value)} aria-label={t("account")} className={filterCls}>
          <option value="">{t("allAccounts")}</option>
          {usedAccounts.map((a) => <option key={a.value} value={a.value}>{a.label}</option>)}
        </select>
        <select value={view} onChange={(e) => setView(e.target.value)} aria-label={t("view")} className={filterCls}>
          <option value="">{t("viewAll")}</option>
          <option value="company">{t("viewCompany")}</option>
          <option value="own">{t("viewOwn")}</option>
          <option value="private">{t("viewPrivate")}</option>
          <option value="open">{t("viewOpen")}</option>
        </select>
        <span className="text-xs text-muted-foreground">{t("count", { count: visible.length })}</span>
      </div>
      <div className="overflow-x-auto rounded-lg border">
        <table ref={table} className="w-full min-w-[72rem] table-fixed text-sm">
          <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
            <tr className="border-b">
              {COLS.map((c) => (
                <th key={c.key} className={cn("px-1 py-1 font-medium", c.className)} aria-sort={sort?.col === c.key ? (sort.dir === 1 ? "ascending" : "descending") : undefined}>
                  <button
                    type="button"
                    className="inline-flex items-center gap-1 rounded px-1.5 py-1 hover:text-foreground"
                    onClick={() => setSort((s) => (s?.col !== c.key ? { col: c.key, dir: 1 } : s.dir === 1 ? { col: c.key, dir: -1 } : null))}
                  >
                    {t(COL_LABEL[c.key])}
                    {sort?.col === c.key && (sort.dir === 1 ? <ArrowUp className="size-3" /> : <ArrowDown className="size-3" />)}
                  </button>
                </th>
              ))}
              <th className="w-10" />
            </tr>
          </thead>
          <tbody>
            {canWrite && renderRow(NEW)}
            {visible.map((r) => renderRow(r.id, r))}
            {visible.length === 0 && (
              <tr><td colSpan={COLS.length + 1} className="p-6 text-center text-muted-foreground">{t(rows.length ? "noMatch" : "empty")}</td></tr>
            )}
          </tbody>
          <tfoot className="bg-muted/50 font-medium">
            <tr>
              <td colSpan={COLS.length - 1} className="px-2.5 py-2">{t("sumCompany")}</td>
              <td className="px-2.5 py-2 text-right tabular-nums" data-testid="expense-sum">{m(companySum)}</td>
              <td />
            </tr>
            {privateRows.length > 0 && (
              <tr className="border-t text-muted-foreground">
                <td colSpan={COLS.length - 1} className="px-2.5 py-2">{t("sumPrivate")}</td>
                <td className="px-2.5 py-2 text-right tabular-nums" data-testid="expense-sum-private">{m(sum(privateRows))}</td>
                <td />
              </tr>
            )}
          </tfoot>
        </table>
      </div>
      {canWrite && <p className="text-xs text-muted-foreground">{t("keys")}</p>}
    </div>
  );
}

const COL_LABEL = {
  date: "date",
  propertyId: "property",
  unitId: "unit",
  account: "account",
  payee: "payee",
  note: "note",
  paidById: "paidBy",
  forId: "for",
  amount: "amount",
} as const satisfies Record<Col, string>;
