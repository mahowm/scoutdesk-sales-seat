import { pageTitle } from "@/lib/page-title";

export const metadata = pageTitle("Lead pipeline");

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
