import { pageTitle } from "@/lib/page-title";

export const metadata = pageTitle('Request access');

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
