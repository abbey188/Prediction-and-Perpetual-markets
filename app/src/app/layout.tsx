import type { Metadata, Viewport } from "next";
import { Schibsted_Grotesk, Geist_Mono } from "next/font/google";
import "./globals.css";
import Providers from "@/components/Providers";
import Shell from "@/components/Shell";

const grotesk = Schibsted_Grotesk({ variable: "--font-grotesk", subsets: ["latin"], weight: ["400", "500", "600", "700", "800"] });
const mono = Geist_Mono({ variable: "--font-geist-mono", subsets: ["latin"] });

export const metadata: Metadata = {
  title: "Wickless",
  description: "Get paid for where a token's price ends, with no liquidation. Test USDC on Solana devnet.",
  icons: { icon: [{ url: "/mark.svg", type: "image/svg+xml" }, { url: "/favicon.ico", sizes: "48x48" }], apple: "/apple-touch-icon.png" },
};

export const viewport: Viewport = { themeColor: "#0C121D", colorScheme: "dark light" };

// Dark is the default; the saved choice is applied before first paint so the page never flashes the other theme.
const themeScript = `try{var t=localStorage.getItem("wl-theme");document.documentElement.dataset.theme=t==="light"?"light":"dark";var m=document.querySelector('meta[name=theme-color]');if(m)m.setAttribute("content",t==="light"?"#E8EDF2":"#0C121D")}catch(e){document.documentElement.dataset.theme="dark"}`;

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" data-theme="dark" suppressHydrationWarning className={`${grotesk.variable} ${mono.variable} h-full antialiased`}>
      <head><script dangerouslySetInnerHTML={{ __html: themeScript }} /></head>
      <body className="min-h-full flex flex-col"><Providers><Shell>{children}</Shell></Providers></body>
    </html>
  );
}
