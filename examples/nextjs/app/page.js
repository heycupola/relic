// Render on each request so the presence check reflects the environment that
// `relic run` injected. Values are never rendered.
export const dynamic = "force-dynamic";

const EXPECTED_KEYS = ["DATABASE_URL", "NEXT_PUBLIC_API_URL", "SESSION_SECRET"];

export default function Page() {
  const keys = EXPECTED_KEYS.map((name) => ({
    name,
    present: Boolean(process.env[name]),
  }));

  return (
    <main style={{ fontFamily: "system-ui, sans-serif", maxWidth: 640, padding: "3rem" }}>
      <h1>Next.js + Relic</h1>
      <p>
        This page checks whether the profile&apos;s environment variables were injected by{" "}
        <code>relic run</code>. Secret values are never printed.
      </p>
      <ul>
        {keys.map(({ name, present }) => (
          <li key={name}>
            <code>{name}</code>: {present ? "present" : "missing"}
          </li>
        ))}
      </ul>
      <pre>relic run -e development --profile app -- npm run dev</pre>
    </main>
  );
}
