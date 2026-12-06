"use client";

import type { ReactNode } from "react";
import { BrandLogo } from "@/components/brand-logo";
import { SeatIdentity } from "@/components/seat-identity";
import { cx } from "@/components/ui";

export function ClientSidebar({
  menuOpen,
  onToggleMenu,
  signOut,
  identity,
  children,
}: {
  menuOpen: boolean;
  onToggleMenu: () => void;
  signOut: () => void | Promise<void>;
  identity: { person: string | null; role: string | null; company: string | null };
  children: ReactNode;
}) {
  return (
    <aside className="bg-rail text-paper md:min-h-screen">
      <div className="flex items-center justify-between gap-3 px-4 py-3 md:block md:py-4">
        <div>
          <BrandLogo tone="dark" href="/today" />
          <div className="mt-3 hidden md:block">
            <SeatIdentity person={identity.person} role={identity.role} company={identity.company} />
          </div>
        </div>
        <div className="flex gap-2">
          <button
            type="button"
            className="btn btn-ghost text-sm text-paper md:hidden"
            aria-expanded={menuOpen}
            onClick={onToggleMenu}
          >
            {menuOpen ? "Close" : "Menu"}
          </button>
        </div>
      </div>
      {menuOpen ? (
        <div className="px-4 pb-2 md:hidden">
          <SeatIdentity person={identity.person} role={identity.role} company={identity.company} />
        </div>
      ) : null}
      {children}
      <div className={cx("px-4 pb-6", menuOpen ? "block" : "hidden md:block")}>
        <button type="button" className="btn btn-ghost px-0 text-sm text-paper" onClick={() => void signOut()}>
          Sign out
        </button>
      </div>
    </aside>
  );
}
