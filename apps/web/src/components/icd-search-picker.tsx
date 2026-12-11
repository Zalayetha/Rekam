import { Badge } from "@/components/ui/badge.tsx";
import { Button } from "@/components/ui/button.tsx";
import { api } from "@/lib/api.ts";
import { Loader2, Plus, Search } from "lucide-react";
import { useState } from "react";

interface IcdCandidate {
  code: string;
  description: string;
  indonesianName: string;
}

interface IcdSearchPickerProps {
  existingCodes: ReadonlySet<string>;
  disabled?: boolean;
  onAdd: (candidate: { code: string; description: string; role: "primary" | "secondary" }) => void;
}

export function IcdSearchPicker({ existingCodes, disabled, onAdd }: IcdSearchPickerProps) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<IcdCandidate[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [searched, setSearched] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = query.trim();
    if (!trimmed || disabled) return;

    setIsSearching(true);
    setError(null);
    try {
      const res = await api.api.icd10.search.$get({ query: { q: trimmed, limit: "6" } });
      if (!res.ok) {
        setError("Gagal mencari kode ICD-10.");
        return;
      }
      const body = (await res.json()) as { candidates: IcdCandidate[] };
      setResults(body.candidates);
      setSearched(true);
    } catch {
      setError("Tidak dapat terhubung ke server pencarian ICD-10.");
    } finally {
      setIsSearching(false);
    }
  };

  return (
    <div className="space-y-2 rounded-md border bg-card p-3">
      <form onSubmit={handleSearch} className="flex items-center gap-2">
        <label htmlFor="icd-search-input" className="sr-only">
          Cari diagnosis FKTP ICD-10
        </label>
        <div className="relative flex-1">
          <Search
            className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
            aria-hidden="true"
          />
          <input
            id="icd-search-input"
            type="text"
            value={query}
            disabled={disabled || isSearching}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Cari kode atau diagnosis FKTP (mis. demam, GERD, hipertensi)…"
            className="h-8 w-full rounded-md border border-input bg-background pr-3 pl-8 text-xs text-foreground placeholder:text-muted-foreground focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring disabled:opacity-50"
          />
        </div>
        <Button
          type="submit"
          variant="outline"
          size="sm"
          disabled={disabled || isSearching || query.trim().length === 0}
          className="h-8 text-xs"
        >
          {isSearching ? <Loader2 className="size-3.5 animate-spin" /> : "Cari"}
        </Button>
      </form>

      {error && <p className="text-xs text-destructive">{error}</p>}

      {searched && results.length === 0 && !isSearching && (
        <p className="text-xs text-muted-foreground">Tidak ditemukan diagnosis FKTP yang cocok.</p>
      )}

      {results.length > 0 && (
        <ul className="divide-y rounded border bg-background">
          {results.map((item) => {
            const alreadyAdded = existingCodes.has(item.code);
            return (
              <li
                key={item.code}
                className="flex flex-wrap items-center justify-between gap-2 px-2.5 py-2 text-xs"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <Badge variant="outline" className="font-mono text-[11px]">
                      {item.code}
                    </Badge>
                    <span className="truncate font-medium text-foreground">{item.description}</span>
                  </div>
                  <p className="truncate text-[11px] text-muted-foreground">
                    {item.indonesianName}
                  </p>
                </div>
                {alreadyAdded ? (
                  <Badge variant="secondary" className="text-[10px]">
                    Sudah dipilih
                  </Badge>
                ) : (
                  <div className="flex items-center gap-1">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={disabled}
                      onClick={() =>
                        onAdd({ code: item.code, description: item.description, role: "primary" })
                      }
                      className="h-6 px-2 text-[11px]"
                    >
                      <Plus className="size-3" />
                      Primer
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      disabled={disabled}
                      onClick={() =>
                        onAdd({
                          code: item.code,
                          description: item.description,
                          role: "secondary",
                        })
                      }
                      className="h-6 px-2 text-[11px]"
                    >
                      <Plus className="size-3" />
                      Sekunder
                    </Button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
