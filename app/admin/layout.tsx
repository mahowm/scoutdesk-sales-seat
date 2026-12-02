import type { Metadata } from "next";
import { AdminShell } from "@/components/admin/shell";
import { pageTitle } from "@/lib/page-title";

export const metadata: Metadata = pageTitle("Admin");

export default function AdminLayout({ children }: { children: React.ReactNode }) {
  return <AdminShell>{children}</AdminShell>;
}
