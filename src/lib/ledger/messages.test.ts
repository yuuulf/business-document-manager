import { expect, test } from "vitest";
import { renumberedMessage } from "./messages";

test("重複のときは、その番号がすでに台帳にあると伝える", () => {
  expect(
    renumberedMessage({
      from: "INV-202611-004",
      to: "INV-202611-005",
      reason: "duplicate",
    }),
  ).toBe(
    "請求書番号 INV-202611-004 はすでに台帳にあるため、INV-202611-005 に振り直しました。プレビューを確認して、もう一度発行してください。",
  );
});

test("空きがあるときは、変更前と変更後を伝える", () => {
  expect(
    renumberedMessage({
      from: "INV-202611-003",
      to: "INV-202611-002",
      reason: "gap",
    }),
  ).toBe(
    "台帳の番号に空きがあるため、請求書番号を INV-202611-003 から INV-202611-002 に振り直しました。プレビューを確認して、もう一度発行してください。",
  );
});

test("それ以外は、台帳の連番に合わせたと伝える", () => {
  expect(
    renumberedMessage({
      from: "INV-202611-001",
      to: "INV-202611-003",
      reason: "behind",
    }),
  ).toBe(
    "台帳の連番に合わせて、請求書番号を INV-202611-001 から INV-202611-003 に振り直しました。プレビューを確認して、もう一度発行してください。",
  );
});
