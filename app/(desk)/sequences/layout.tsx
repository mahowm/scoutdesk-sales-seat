import { pageTitle } from "@/lib/page-title";

export const metadata = pageTitle('Sequences');

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
