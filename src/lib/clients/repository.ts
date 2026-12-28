import { asc, eq, isNotNull, isNull } from "drizzle-orm";
import type { Db } from "@/db/create-db";
import type { RowActionResult } from "@/lib/action-result";
import { isClientInUse } from "@/lib/invoices/repository";
import { clients, type Client } from "@/db/schema";
import type { ClientInput } from "./validation";

/** 取引先の一覧。archived=true でアーカイブ一覧（spec.md 4.2） */
export function listClients(
  db: Db,
  { archived }: { archived: boolean },
): Client[] {
  return db
    .select()
    .from(clients)
    .where(
      archived ? isNotNull(clients.archivedAt) : isNull(clients.archivedAt),
    )
    .orderBy(asc(clients.id))
    .all();
}

export function getClient(db: Db, id: number): Client | undefined {
  return db.select().from(clients).where(eq(clients.id, id)).get();
}

export function createClient(db: Db, input: ClientInput) {
  db.insert(clients).values(input).run();
}

export function updateClient(db: Db, id: number, input: ClientInput) {
  db.update(clients)
    .set({ ...input, updatedAt: new Date() })
    .where(eq(clients.id, id))
    .run();
}

/** 請求書で使っている取引先はアーカイブできない（spec.md 4.1） */
export function archiveClient(db: Db, id: number): RowActionResult {
  if (isClientInUse(db, id)) {
    return {
      error: "この取引先は請求書で使われているため、アーカイブできません",
    };
  }
  db.update(clients)
    .set({ archivedAt: new Date() })
    .where(eq(clients.id, id))
    .run();
}

export function restoreClient(db: Db, id: number) {
  db.update(clients).set({ archivedAt: null }).where(eq(clients.id, id)).run();
}

/** 請求書で使っている取引先は削除できない（spec.md 4.1） */
export function deleteClient(db: Db, id: number): RowActionResult {
  if (isClientInUse(db, id)) {
    return { error: "この取引先は請求書で使われているため、削除できません" };
  }
  db.delete(clients).where(eq(clients.id, id)).run();
}
