export function App() {
  const platform = typeof window.lockin?.platform === "string" ? window.lockin.platform : "unknown";

  return (
    <main className="mx-auto flex min-h-screen max-w-3xl flex-col justify-center gap-3 px-6 py-12">
      <h1 className="text-3xl font-semibold tracking-tight">Lockin</h1>
      <p className="text-sm text-slate-400">Desktop shell ready ({platform}).</p>
    </main>
  );
}
