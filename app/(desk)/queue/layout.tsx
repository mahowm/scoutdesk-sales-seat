import { pageTitle } from "@/lib/page-title";

export const metadata = pageTitle('LinkedIn messages');

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
