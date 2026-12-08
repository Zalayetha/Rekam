export function App() {
  return (
    <div className="flex h-dvh flex-col">
      <header className="flex items-center justify-between border-b px-4 py-2">
        <h1 className="font-semibold">Rekam</h1>
        <span className="text-sm text-muted-foreground">dr. Demo</span>
      </header>
      <main className="grid flex-1 grid-cols-2 divide-x overflow-hidden">
        <section aria-label="Patient chat" className="p-4">
          <h2 className="text-sm font-medium text-muted-foreground">Chat pasien</h2>
        </section>
        <section aria-label="Copilot" className="p-4">
          <h2 className="text-sm font-medium text-muted-foreground">Copilot</h2>
        </section>
      </main>
      <footer className="border-t px-4 py-2 text-xs text-muted-foreground">
        Rekam adalah asisten. Catatan klinis tetap menjadi tanggung jawab dokter.
      </footer>
    </div>
  );
}
