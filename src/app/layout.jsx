import "../styles/index.css";
export const metadata = {
  title: "BlueKing — Play with friends",
  description: "BlueKing — Ludo on Base: Free Play, Testnet and Mainnet modes.",
  icons: { icon: "/logo.webp" },
};
export const viewport = {
  themeColor: "#0052ff",
  width: "device-width",
  initialScale: 1,
};
export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
