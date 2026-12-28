import { beforeEach, describe, expect, test } from "vitest";
import type { Db } from "@/db/create-db";
import { createTestDb } from "@/db/test-utils";
import { saveInvoice } from "@/lib/invoices/repository";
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

function idOf(name: string) {
  const client = [
    ...listClients(db, { archived: false }),
    ...listClients(db, { archived: true }),
  ].find((c) => c.name === name);
  if (!client) throw new Error(`not found: ${name}`);
  return client.id;
}

describe("取引先の作成", () => {
  test("作成した取引先が一覧に登録順（ID順）で並ぶ", () => {
    createClient(db, input({ name: "B社" }));
    createClient(db, input({ name: "A社" }));
    expect(listClients(db, { archived: false }).map((c) => c.name)).toEqual([
      "B社",
      "A社",
    ]);
  });
});

describe("取引先の変更", () => {
  test("内容を変更できる", () => {
    createClient(db, input());
    const id = idOf("サンプル産業株式会社");
    updateClient(db, id, input({ name: "新社名", rounding: "ceil" }));
    expect(getClient(db, id)).toMatchObject({
      name: "新社名",
      rounding: "ceil",
    });
  });
});

describe("アーカイブ・削除", () => {
  test("アーカイブすると一覧から消えてアーカイブ一覧に出る。元に戻せる", () => {
    createClient(db, input());
    const id = idOf("サンプル産業株式会社");

    archiveClient(db, id);
    expect(listClients(db, { archived: false })).toHaveLength(0);
    expect(listClients(db, { archived: true }).map((c) => c.id)).toEqual([id]);

    restoreClient(db, id);
    expect(listClients(db, { archived: false }).map((c) => c.id)).toEqual([id]);
    expect(listClients(db, { archived: true })).toHaveLength(0);
  });

  test("削除するとデータが消える", () => {
    createClient(db, input());
    const id = idOf("サンプル産業株式会社");
    deleteClient(db, id);
    expect(getClient(db, id)).toBeUndefined();
  });
});

describe("請求書で使っている取引先（spec.md 4.1）", () => {
  test("アーカイブも削除もできない", () => {
    createClient(db, input());
    const id = idOf("サンプル産業株式会社");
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
