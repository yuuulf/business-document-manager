"use client";

import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";
import logo from "./logo.png";

export const navItems = [
  { href: "/clients", label: "取引先" },
  { href: "/owners", label: "事業主" },
  { href: "/invoices", label: "請求書" },
  { href: "/ledger", label: "台帳" },
] as const;

function isActive(pathname: string, href: string) {
  return pathname === href || pathname.startsWith(`${href}/`);
}

/**
 * サイドバーの表示部分。pathname が null のときは現在のページを強調しない
 * （動的ルートのプリレンダー時に使う Suspense のフォールバック用）。
 */
export function SidebarNav({ pathname }: { pathname: string | null }) {
  return (
    <nav
      aria-label="メインメニュー"
      className="w-48 shrink-0 border-r border-zinc-200 bg-zinc-50"
    >
      <p className="flex items-center gap-2 px-4 py-5 text-lg font-bold">
        {/* 文字の「業務書類管理」で名前が伝わるため、ロゴは装飾として読み上げない。
            画像を import すると URL に内容のハッシュが付き、差し替えたときに古い画像のキャッシュが使われない */}
        <Image src={logo} alt="" width={28} height={28} priority />
        業務書類管理
      </p>
      <ul>
        {navItems.map(({ href, label }) => {
          const active = pathname !== null && isActive(pathname, href);
          return (
            <li key={href}>
              <Link
                href={href}
                aria-current={active ? "page" : undefined}
                className={
                  active
                    ? "block bg-zinc-200 px-4 py-2 font-bold"
                    : "block px-4 py-2 hover:bg-zinc-100"
                }
              >
                {label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

/** 現在のページを強調するサイドバー。レイアウトでは Suspense で囲んで使う。 */
export function Sidebar() {
  return <SidebarNav pathname={usePathname()} />;
}
