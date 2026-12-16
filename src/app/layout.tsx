import type { Metadata } from "next";

import "./globals.css";

export const metadata: Metadata = { title: "Auralith Report Builder", description: "Build reports by dragging your data onto a page" };

// Runs before the first paint, so a dark page never flashes white.
const themeScript = `try{var t=localStorage.getItem("auralith-theme")||(matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light");document.documentElement.dataset.theme=t}catch{}`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body>{children}</body>
    </html>
  );
}
