import { beforeEach, describe, expect, test } from "vitest";
import type { Db } from "@/db/create-db";
import { createTestDb } from "@/db/test-utils";
import { invoices, ledgerEntries } from "@/db/schema";
import {
  archiveInvoice,
  getInvoice,
  saveInvoice,
} from "@/lib/invoices/repository";
import type { InvoiceSnapshot } from "@/lib/invoices/snapshot";
import { emptyDraft } from "@/lib/invoices/test-fixtures";
import {
  archiveClient,
  createClient,
  deleteClient,
  getClient,
  listClients,
  restoreClient,
  updateClient,
} from "./repository";
import type { ClientInput } from "./validation";

function input(overrides: Partial<ClientInput> = {}): ClientInput {
  return {
    name: "サンプル産業株式会社",
    code: "ABC",
    department: null,
    contactName: null,
    paymentTermType: "next_month_end",
    paymentTermDay: null,
    feeBearer: "none",
    rounding: "floor",
    ...overrides,
  };
}

let db: Db;

beforeEach(() => {
  db = createTestDb();
});

function idOf(code: string) {
  const client = [
    ...listClients(db, { archived: false }),
    ...listClients(db, { archived: true }),
  ].find((c) => c.code === code);
  if (!client) throw new Error(`not found: ${code}`);
  return client.id;
}

describe("取引先の作成", () => {
  test("作成した取引先が一覧に取引先コード順で並ぶ", () => {
    createClient(db, input({ code: "XYZ", name: "B社" }));
    createClient(db, input({ code: "ABC", name: "A社" }));
    expect(listClients(db, { archived: false }).map((c) => c.code)).toEqual([
      "ABC",
      "XYZ",
    ]);
  });

  test("取引先コードが重複していたら作成できない", () => {
    createClient(db, input());
    expect(createClient(db, input({ name: "別会社" }))).toEqual({
      ok: false,
      errors: { code: "この取引先コードは既に使われています" },
    });
    expect(listClients(db, { archived: false })).toHaveLength(1);
  });

  test("アーカイブ済みの取引先とも取引先コードは重複できない", () => {
    createClient(db, input());
    archiveClient(db, idOf("ABC"));
    expect(createClient(db, input()).ok).toBe(false);
  });
});

describe("取引先の変更", () => {
  test("内容を変更できる", () => {
    createClient(db, input());
    const id = idOf("ABC");
    expect(
      updateClient(db, id, input({ name: "新社名", rounding: "ceil" })),
    ).toEqual({
      ok: true,
    });
    expect(getClient(db, id)).toMatchObject({
      name: "新社名",
      rounding: "ceil",
    });
  });

  test("自分自身の取引先コードはそのまま使える", () => {
    createClient(db, input());
    expect(updateClient(db, idOf("ABC"), input()).ok).toBe(true);
  });

  test("他の取引先の取引先コードには変更できない", () => {
    createClient(db, input({ code: "ABC" }));
    createClient(db, input({ code: "XYZ" }));
    expect(updateClient(db, idOf("XYZ"), input({ code: "ABC" }))).toEqual({
      ok: false,
      errors: { code: "この取引先コードは既に使われています" },
    });
  });
});

describe("取引先コードの変更と請求書番号（spec.md 7.2）", () => {
  function numberOf(invoiceId: number) {
    return getInvoice(db, invoiceId)?.invoiceNumber;
  }

  function createDraft(clientId: number, issueDate: string | null) {
    const result = saveInvoice(
      db,
      undefined,
      emptyDraft({ clientId, issueDate }),
    );
    if (!result.ok) throw new Error(JSON.stringify(result.errors));
    return result.id;
  }

  test("取引先コードを変えると、その取引先を使う作成中の請求書（アーカイブ済みを含む）の番号を振り直す", () => {
    createClient(db, input({ code: "ABC" }));
    createClient(db, input({ code: "DEF" }));
    const id = idOf("ABC");
    const active = createDraft(id, "2026-11-30");
    const archived = createDraft(id, "2026-12-01");
    archiveInvoice(db, archived);
    const unnumbered = createDraft(id, null);
    const other = createDraft(idOf("DEF"), "2026-11-30");

    expect(updateClient(db, id, input({ code: "XYZ" }))).toEqual({ ok: true });

    expect(numberOf(active)).toBe("INV-XYZ-202611-001");
    expect(numberOf(archived)).toBe("INV-XYZ-202612-001");
    expect(numberOf(unnumbered)).toBeNull();
    expect(numberOf(other)).toBe("INV-DEF-202611-001");
  });

  test("振り直す番号は、新しいコードの台帳の番号の続きにする", () => {
    createClient(db, input({ code: "ABC" }));
    const id = idOf("ABC");
    const invoiceId = createDraft(id, "2026-11-30");
    db.insert(ledgerEntries)
      .values({
        invoiceNumber: "INV-XYZ-202611-001",
        issueDate: "2026-11-01",
        clientName: "以前の取引先",
        subject: "件名",
        total: 0,
        snapshot: {} as InvoiceSnapshot,
      })
      .run();

    updateClient(db, id, input({ code: "XYZ" }));
    expect(numberOf(invoiceId)).toBe("INV-XYZ-202611-002");
  });

  test("取引先コードを変えなければ、請求書の番号と更新日時はそのまま", () => {
    createClient(db, input({ code: "ABC" }));
    const id = idOf("ABC");
    const invoiceId = createDraft(id, "2026-11-30");
    const past = new Date("2026-01-01T00:00:00Z");
    db.update(invoices).set({ updatedAt: past }).run();

    updateClient(db, id, input({ name: "新社名" }));
    expect(getInvoice(db, invoiceId)).toMatchObject({
      invoiceNumber: "INV-ABC-202611-001",
      updatedAt: past,
    });
  });

  test("取引先コードが重複して変更できなかったときは振り直さない", () => {
    createClient(db, input({ code: "ABC" }));
    createClient(db, input({ code: "XYZ" }));
    const invoiceId = createDraft(idOf("ABC"), "2026-11-30");

    updateClient(db, idOf("ABC"), input({ code: "XYZ" }));
    expect(numberOf(invoiceId)).toBe("INV-ABC-202611-001");
  });
});

describe("アーカイブ・削除", () => {
  test("アーカイブすると一覧から消えてアーカイブ一覧に出る。元に戻せる", () => {
    createClient(db, input());
    const id = idOf("ABC");

    archiveClient(db, id);
    expect(listClients(db, { archived: false })).toHaveLength(0);
    expect(listClients(db, { archived: true }).map((c) => c.id)).toEqual([id]);

    restoreClient(db, id);
    expect(listClients(db, { archived: false }).map((c) => c.id)).toEqual([id]);
    expect(listClients(db, { archived: true })).toHaveLength(0);
  });

  test("削除するとデータが消える", () => {
    createClient(db, input());
    const id = idOf("ABC");
    deleteClient(db, id);
    expect(getClient(db, id)).toBeUndefined();
  });
});

describe("請求書で使っている取引先（spec.md 4.1）", () => {
  test("アーカイブも削除もできない", () => {
    createClient(db, input());
    const id = idOf("ABC");
    saveInvoice(db, undefined, emptyDraft({ clientId: id }));

    expect(archiveClient(db, id)).toEqual({
      error: "この取引先は請求書で使われているため、アーカイブできません",
    });
    expect(deleteClient(db, id)).toEqual({
      error: "この取引先は請求書で使われているため、削除できません",
    });
    expect(getClient(db, id)).toMatchObject({ archivedAt: null });
  });
});
