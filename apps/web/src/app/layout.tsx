import type { Metadata } from "next";
import { Bricolage_Grotesque, Figtree } from "next/font/google";
import { AuthProvider } from "@/components/AuthProvider";
import { Navbar } from "@/components/Navbar";
import "./globals.css";

const bricolage = Bricolage_Grotesque({
  subsets: ["latin"],
  variable: "--font-bricolage",
  display: "swap",
  weight: ["500", "600", "700"],
});

const figtree = Figtree({
  subsets: ["latin"],
  variable: "--font-figtree",
  display: "swap",
  weight: ["400", "500", "600", "700"],
});

export const metadata: Metadata = {
  title: "Twiggy Genie — Safe AI Food Ordering",
  description:
    "Safe Indian food ordering by conversation with code-enforced allergen, diet, budget, and confirmation checks.",
};

// Default to obsidian-plum dark theme matching reference UI; respects persisted user toggle
const THEME_INIT_SCRIPT = `(function(){try{var t=localStorage.getItem('twiggy_theme');if(t==='light'||t==='dark'){document.documentElement.setAttribute('data-theme',t);}else{document.documentElement.setAttribute('data-theme','dark');}}catch(e){document.documentElement.setAttribute('data-theme','dark');}})();`;

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html
      lang="en"
      data-theme="dark"
      className={`${bricolage.variable} ${figtree.variable}`}
      suppressHydrationWarning
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
      </head>
      <body className="min-h-dvh w-full overflow-x-hidden antialiased">
        <AuthProvider>
          <Navbar />
          <main className="mx-auto w-full max-w-[1680px] px-3 py-3 sm:px-5 lg:px-6">{children}</main>
        </AuthProvider>
      </body>
    </html>
  );
}
