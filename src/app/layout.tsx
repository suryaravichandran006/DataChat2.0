import "@fontsource-variable/inter";
import "./globals.css";
export const metadata = {
  title: "DataChat · Analytical workspace",
  description: "Explore your databases with evidence-backed analytics.",
};
export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
