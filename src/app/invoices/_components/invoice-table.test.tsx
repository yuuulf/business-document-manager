import { render, screen, within } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import { InvoiceTable } from "./invoice-table";
import type { InvoiceSortKey } from "@/lib/invoices/list-query";
import type { ListView } from "@/lib/list-query";

const view: ListView<InvoiceSortKey> = {
  basePath: "/invoices",
  sort: null,
  query: "",
  filtered: false,
};

vi.mock("../actions", () => ({
  archiveInvoiceAction: vi.fn(),
  restoreInvoiceAction: vi.fn(),
  deleteInvoiceAction: vi.fn(),
  copyInvoiceAction: vi.fn(),
}));

test("請求書番号・取引先・件名・請求日・合計を表示し、未採番はその旨を出す", () => {
  render(
    <InvoiceTable
      view={view}
      archived={false}
      invoices={[
        {
          id: 2,
          invoiceNumber: "INV-202611-001",
          clientName: "サンプル産業株式会社",
          subject: "Webサイト保守",
          issueDate: "2026-11-30",
          total: 134000,
        },
        {
          id: 1,
          invoiceNumber: null,
          clientName: null,
          subject: "下書き",
          issueDate: null,
          total: null,
        },
      ]}
    />,
  );
  const [first, second] = screen.getAllByRole("row").slice(1);
  for (const text of [
    "INV-202611-001",
    "サンプル産業株式会社",
    "Webサイト保守",
    "2026-11-30",
    "134,000",
  ]) {
    expect(within(first).getByText(text)).toBeInTheDocument();
  }
  expect(within(first).getByRole("link", { name: "編集" })).toHaveAttribute(
    "href",
    "/invoices/2/edit",
  );
  expect(within(second).getByText("未採番")).toBeInTheDocument();
});

test("0件のときは案内を表示する", () => {
  const { rerender } = render(
    <InvoiceTable view={view} invoices={[]} archived={false} />,
  );
  expect(screen.getByText("作成中の請求書はありません。")).toBeInTheDocument();
  rerender(<InvoiceTable view={view} invoices={[]} archived />);
  expect(
    screen.getByText("アーカイブした請求書はありません。"),
  ).toBeInTheDocument();
});

test("取引先・件名は 1 行で省略し、請求書番号・請求日・合計は切らずに表示する", () => {
  render(
    <InvoiceTable
      view={view}
      archived={false}
      invoices={[
        {
          id: 2,
          invoiceNumber: "INV-202611-001",
          clientName: "サンプル産業株式会社",
          subject: "Webサイト保守",
          issueDate: "2026-11-30",
          total: 134000,
        },
      ]}
    />,
  );
  expect(screen.getByRole("table")).toHaveClass("table-fixed");
  expect(screen.getByText("サンプル産業株式会社")).toHaveClass("truncate");
  expect(screen.getByText("Webサイト保守")).toHaveClass("truncate");
  for (const text of ["INV-202611-001", "2026-11-30", "134,000"]) {
    expect(screen.getByText(text)).toHaveClass("whitespace-nowrap");
  }
});
