import { defineConfig } from "vitepress";
import mathjax3 from "markdown-it-mathjax3";

const customElements = ["mjx-container", "mjx-assistive-mml", "math", "maction", "maligngroup", "malignmark", "menclose", "merror", "mfenced", "mfrac", "mi", "mlongdiv", "mmultiscripts", "mn", "mo", "mover", "mpadded", "mphantom", "mroot", "mrow", "ms", "mscarries", "mscarry", "mscarries", "msgroup", "mstack", "mlongdiv", "msline", "mstack", "mspace", "msqrt", "msrow", "mstack", "mstyle", "msub", "msup", "msubsup", "mtable", "mtd", "mtext", "mtr", "munder", "munderover", "semantics", "annotation", "annotation-xml"];

export default defineConfig({
  title: "Wickless",
  description: "Get paid for where a token's price ends, with no liquidation. How it works, how it is priced, what it costs and how it settles.",
  lang: "en-US",
  cleanUrls: true,
  lastUpdated: false,
  head: [
    ["link", { rel: "icon", href: "/icon.svg", type: "image/svg+xml" }],
    ["link", { rel: "icon", href: "/favicon.ico", sizes: "48x48" }],
    ["link", { rel: "apple-touch-icon", href: "/apple-touch-icon.png" }],
    ["meta", { name: "theme-color", content: "#2f73ea" }],
    ["link", { rel: "preconnect", href: "https://fonts.googleapis.com" }],
    ["link", { rel: "preconnect", href: "https://fonts.gstatic.com", crossorigin: "" }],
    ["link", { rel: "stylesheet", href: "https://fonts.googleapis.com/css2?family=Schibsted+Grotesk:wght@400;500;600;700;800&display=swap" }],
  ],
  markdown: { config: (md) => { md.use(mathjax3); } },
  vue: { template: { compilerOptions: { isCustomElement: (tag) => customElements.includes(tag) } } },
  themeConfig: {
    logo: { light: "/mark.svg", dark: "/mark-dark.svg", alt: "Wickless" },
    siteTitle: "wickless docs",
    nav: [
      { text: "Guide", link: "/guide/overview" },
      { text: "Pricing", link: "/pricing/fair-value" },
      { text: "Fees", link: "/pricing/fees" },
      { text: "Open the app", link: "https://wickless.vercel.app/app" },
    ],
    sidebar: [
      { text: "Start here", items: [
        { text: "Overview", link: "/guide/overview" },
        { text: "How a position works", link: "/guide/positions" },
        { text: "Using the app", link: "/guide/using-the-app" },
      ] },
      { text: "Pricing and costs", items: [
        { text: "Fair value", link: "/pricing/fair-value" },
        { text: "Fees and costs", link: "/pricing/fees" },
        { text: "Worked examples", link: "/pricing/examples" },
      ] },
      { text: "Safety", items: [
        { text: "Vaults and collateral", link: "/safety/vaults" },
        { text: "Settlement and oracle", link: "/safety/settlement" },
        { text: "Trust model", link: "/safety/trust" },
      ] },
      { text: "Reference", items: [
        { text: "Markets and epochs", link: "/reference/markets" },
        { text: "Accounts and addresses", link: "/reference/accounts" },
        { text: "Verify it yourself", link: "/reference/verify" },
        { text: "Limits and open items", link: "/reference/limits" },
      ] },
    ],
    socialLinks: [{ icon: "github", link: "https://github.com/abbey188/Wickless" }],
    search: { provider: "local" },
    outline: { level: [2, 3] },
    footer: { message: "Devnet and test funds only. Unaudited.", copyright: "Wickless" },
  },
});
