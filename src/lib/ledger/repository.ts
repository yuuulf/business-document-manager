import { desc, eq } from "drizzle-orm";
import type { Db, DbOrTx } from "@/db/create-db";
import {
  clients,
  invoices,
  ledgerEntries,
  owners,
  type LedgerEntry,
} from "@/db/schema";
import type { RowActionResult } from "@/lib/action-result";
import { invoiceNumberPrefix, nextInvoiceNumber } from "@/lib/invoices/calc";
import { getInvoice, saveInvoice } from "@/lib/invoices/repository";
import {
  buildSnapshot,
  checkCompleteness,
  checkTotal,
  totalsOf,
  type InvoiceSnapshot,
} from "@/lib/invoices/snapshot";
import type { InvoiceFormErrors } from "@/lib/invoices/validation";
import { LEDGER_SENT_CANNOT_DELETE } from "./status";
import { ownerDisplayName } from "@/lib/owners/labels";
import { ledgerNumbersWithPrefix } from "./numbers";
import type { LedgerStatusInput } from "./validation";

export type OutputData = { snapshot: InvoiceSnapshot; seal: Buffer | null };

export type PrepareResult =
  ({ ok: true } & OutputData) | { ok: false; errors: InvoiceFormErrors };

function prepare(db: DbOrTx, invoiceId: number): PrepareResult {
  const invoice = getInvoice(db, invoiceId);
  if (!invoice) throw new Error("請求書が見つかりません");
  const errors = checkCompleteness(invoice);
  if (Object.keys(errors).length > 0) return { ok: false, errors };

  const client = db
    .select()
    .from(clients)
    .where(eq(clients.id, invoice.clientId!))
    .get()!;
  const totalErrors = checkTotal(invoice, client.rounding);
  if (Object.keys(totalErrors).length > 0) {
    return { ok: false, errors: totalErrors };
  }
  const owner = db
    .select()
    .from(owners)
    .where(eq(owners.id, invoice.ownerId!))
    .get()!;
  return {
    ok: true,
    snapshot: buildSnapshot(invoice, client, owner),
    seal: owner.seal,
  };
}

/**
 * 作成中の請求書から PDF 用のデータを作る（確定前の出力。spec.md 7.4）。
 * 必須項目がそろっていなければエラーを返す。
 */
export function prepareInvoiceOutput(db: Db, invoiceId: number) {
  return prepare(db, invoiceId);
}

export type ConfirmResult =
  | { ok: true; ledgerId: number }
  | { ok: false; errors: InvoiceFormErrors }
  | { ok: false; renumbered: Renumbered };

/** 確定時に請求書番号を振り直した内容（spec.md 7.2） */
export type Renumbered = {
  from: string;
  to: string;
  /** duplicate: すでに台帳にある / gap: 台帳の番号に空きがある / behind: 台帳の番号より前 */
  reason: "duplicate" | "gap" | "behind";
};

/**
 * 請求書番号が台帳から見て正しい連番（spec.md 7.2）でなければ振り直し、その内容を返す。
 * 正しければ null
 */
function renumberIfNeeded(
  tx: DbOrTx,
  invoiceId: number,
  snapshot: Pick<InvoiceSnapshot, "invoiceNumber" | "issueDate" | "client">,
): Renumbered | null {
  const prefix = invoiceNumberPrefix(snapshot.client.code, snapshot.issueDate);
  const taken = ledgerNumbersWithPrefix(tx, prefix);
  const expected = nextInvoiceNumber(prefix, taken);
  const current = snapshot.invoiceNumber;
  if (current === expected) return null;

  tx.update(invoices)
    .set({ invoiceNumber: expected, updatedAt: new Date() })
    .where(eq(invoices.id, invoiceId))
    .run();
  // 先頭が違う（取引先コードや請求日の年月と合わない）番号は、連番の前後を比べられないため「それ以外」
  const reason = taken.includes(current)
    ? "duplicate"
    : current.startsWith(prefix) && current > expected
      ? "gap"
      : "behind";
  return { from: current, to: expected, reason };
}

export type CheckNumberResult =
  | { ok: true }
  | { ok: false; errors: InvoiceFormErrors }
  | { ok: false; renumbered: Renumbered };

/**
 * 発行の前に請求書番号をチェックし、必要なら振り直す（spec.md 7.2）。
 * 「発行」を押した直後、確認ダイアログを出す前に使う（spec.md 7.4）。
 */
export function checkInvoiceNumber(
  db: Db,
  invoiceId: number,
): CheckNumberResult {
  return db.transaction((tx) => {
    const prepared = prepare(tx, invoiceId);
    if (!prepared.ok) return prepared;
    const renumbered = renumberIfNeeded(tx, invoiceId, prepared.snapshot);
    return renumbered ? { ok: false, renumbered } : { ok: true };
  });
}

/**
 * 請求書を確定して台帳に記録し、元の請求書を一覧から消す（spec.md 7.4）。
 * 請求書番号が台帳から見て正しい連番でなければ、振り直して確定を止める（spec.md 7.2）。
 */
export function confirmInvoice(db: Db, invoiceId: number): ConfirmResult {
  return db.transaction((tx) => {
    const prepared = prepare(tx, invoiceId);
    if (!prepared.ok) return prepared;
    const { snapshot, seal } = prepared;

    // 発行ボタンを押した直後にもチェックしているが、確認ダイアログの間に
    // 別の請求書が発行されることがあるため、記録する直前にもう一度チェックする
    const renumbered = renumberIfNeeded(tx, invoiceId, snapshot);
    if (renumbered) return { ok: false, renumbered };

    const { id } = tx
      .insert(ledgerEntries)
      .values({
        invoiceNumber: snapshot.invoiceNumber,
        issueDate: snapshot.issueDate,
        clientName: snapshot.client.name,
        subject: snapshot.subject,
        total: snapshot.total,
        snapshot,
        seal,
      })
      .returning({ id: ledgerEntries.id })
      .get();
    tx.delete(invoices).where(eq(invoices.id, invoiceId)).run();
    return { ok: true, ledgerId: id };
  });
}

export type LedgerListRow = Pick<
  LedgerEntry,
  | "id"
  | "invoiceNumber"
  | "issueDate"
  | "clientName"
  | "subject"
  | "total"
  | "confirmedAt"
  | "sentOn"
  | "paidOn"
  | "sentFileUrl"
  | "memo"
>;

/** 台帳の一覧（新しい順） */
export function listLedger(db: Db): LedgerListRow[] {
  return db
    .select({
      id: ledgerEntries.id,
      invoiceNumber: ledgerEntries.invoiceNumber,
      issueDate: ledgerEntries.issueDate,
      clientName: ledgerEntries.clientName,
      subject: ledgerEntries.subject,
      total: ledgerEntries.total,
      confirmedAt: ledgerEntries.confirmedAt,
      sentOn: ledgerEntries.sentOn,
      paidOn: ledgerEntries.paidOn,
      sentFileUrl: ledgerEntries.sentFileUrl,
      memo: ledgerEntries.memo,
    })
    .from(ledgerEntries)
    .orderBy(desc(ledgerEntries.id))
    .all();
}

export type LedgerDetail = LedgerListRow & {
  /** 確定時の事業主の表示名（屋号（氏名）） */
  ownerName: string;
  /** 確定時の支払い期限 */
  dueDate: string;
};

/** 台帳の編集画面に出すデータ（確定した内容の主な項目と、送信・入金・備考） */
export function getLedgerEntry(db: Db, id: number): LedgerDetail | undefined {
  const row = db
    .select({
      id: ledgerEntries.id,
      invoiceNumber: ledgerEntries.invoiceNumber,
      issueDate: ledgerEntries.issueDate,
      clientName: ledgerEntries.clientName,
      subject: ledgerEntries.subject,
      total: ledgerEntries.total,
      confirmedAt: ledgerEntries.confirmedAt,
      sentOn: ledgerEntries.sentOn,
      paidOn: ledgerEntries.paidOn,
      sentFileUrl: ledgerEntries.sentFileUrl,
      memo: ledgerEntries.memo,
      snapshot: ledgerEntries.snapshot,
    })
    .from(ledgerEntries)
    .where(eq(ledgerEntries.id, id))
    .get();
  if (!row) return undefined;
  const { snapshot, ...rest } = row;
  return {
    ...rest,
    ownerName: ownerDisplayName(snapshot.owner),
    dueDate: snapshot.dueDate,
  };
}

/**
 * 台帳の送信・入金・備考を保存する（spec.md 7.6）。確定した内容は変えない。
 * 入金日は送信日がないと保存できない
 */
export function updateLedgerStatus(
  db: Db,
  id: number,
  input: LedgerStatusInput,
): void {
  if (input.paidOn && !input.sentOn) {
    throw new Error("送信日のない台帳を入金済みにはできません");
  }
  const { changes } = db
    .update(ledgerEntries)
    .set(input)
    .where(eq(ledgerEntries.id, id))
    .run();
  if (changes === 0) throw new Error("台帳が見つかりません");
}

/** 台帳から PDF を再出力するためのデータ（spec.md 7.4） */
export function getLedgerOutput(db: Db, id: number): OutputData | undefined {
  return db
    .select({ snapshot: ledgerEntries.snapshot, seal: ledgerEntries.seal })
    .from(ledgerEntries)
    .where(eq(ledgerEntries.id, id))
    .get();
}

/**
 * 台帳を削除する。確認のため請求書番号の入力が一致している必要がある（spec.md 4）。
 * 送信済みの台帳は削除できない（spec.md 7.6）
 */
export function deleteLedgerEntry(
  db: Db,
  id: number,
  typedInvoiceNumber: string,
): RowActionResult {
  const entry = db
    .select({
      invoiceNumber: ledgerEntries.invoiceNumber,
      sentOn: ledgerEntries.sentOn,
    })
    .from(ledgerEntries)
    .where(eq(ledgerEntries.id, id))
    .get();
  if (!entry) return { error: "台帳が見つかりません" };
  if (entry.sentOn) return { error: LEDGER_SENT_CANNOT_DELETE };
  if (entry.invoiceNumber !== typedInvoiceNumber.trim()) {
    return { error: "請求書番号が一致しません" };
  }
  db.delete(ledgerEntries).where(eq(ledgerEntries.id, id)).run();
}

/**
 * 台帳から、請求書画面で設定するデータだけを新しい請求書にコピーする（spec.md 7.4）。
 * 取引先・事業主は、削除・アーカイブされていなければ選択した状態にする。
 * 支払い期限は確定時の日付を保つため、手動変更扱いにする。
 */
export function copyLedgerToInvoice(db: Db, id: number): number {
  const output = getLedgerOutput(db, id);
  if (!output) throw new Error("台帳が見つかりません");
  const { snapshot } = output;

  const activeClient = db
    .select({ archivedAt: clients.archivedAt })
    .from(clients)
    .where(eq(clients.id, snapshot.clientId))
    .get();
  const activeOwner = db
    .select({ archivedAt: owners.archivedAt })
    .from(owners)
    .where(eq(owners.id, snapshot.ownerId))
    .get();

  const result = saveInvoice(db, undefined, {
    clientId:
      activeClient && !activeClient.archivedAt ? snapshot.clientId : null,
    ownerId: activeOwner && !activeOwner.archivedAt ? snapshot.ownerId : null,
    issueDate: snapshot.issueDate,
    subject: snapshot.subject,
    periodType: snapshot.period.type,
    periodMonth:
      snapshot.period.type === "month" ? snapshot.period.month : null,
    periodStart:
      snapshot.period.type === "range" ? snapshot.period.start : null,
    periodEnd: snapshot.period.type === "range" ? snapshot.period.end : null,
    dueDate: snapshot.dueDate,
    dueDateManual: true,
    notes: snapshot.notes,
    taxMode: totalsOf(snapshot).tax === null ? "excluded" : "included",
    items: snapshot.items.map(
      ({ position, description, quantity, unit, unitPrice }) => ({
        position,
        description,
        quantity,
        unit,
        unitPrice,
      }),
    ),
  });
  if (!result.ok) throw new Error("請求書へのコピーに失敗しました");
  return result.id;
}
