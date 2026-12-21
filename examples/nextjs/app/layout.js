export const metadata = {
  title: "Relic Next.js example",
  description: "Next.js starter that loads secrets through a Relic profile.",
};

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
