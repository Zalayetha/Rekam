import { z } from "zod";
import {
  entryToSearchText,
  icdScopeSchema,
  loadFktpCatalog,
  whoIcdCodeSchema,
  type IcdCatalogEntry,
} from "./icd-catalog.ts";

export const icdSearchCandidateSchema = z.object({
  code: whoIcdCodeSchema,
  description: z.string().min(1),
  indonesianName: z.string().min(1),
  scope: icdScopeSchema,
  score: z.number(),
});
export type IcdSearchCandidate = z.infer<typeof icdSearchCandidateSchema>;

export interface IcdSearcher {
  search(query: string, limit?: number): Promise<IcdSearchCandidate[]>;
}

const STOPWORDS = new Set([
  "dan",
  "atau",
  "yang",
  "di",
  "ke",
  "dari",
  "pada",
  "dengan",
  "untuk",
  "sudah",
  "sejak",
  "saya",
  "dok",
  "dokter",
  "pasien",
  "ini",
  "itu",
  "ada",
  "tidak",
  "nggak",
  "ga",
  "yg",
  "the",
  "and",
  "of",
  "with",
  "in",
  "to",
  "a",
]);

/** Normalizes Indonesian & English clinical text into searchable lowercase tokens. */
export function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replaceAll(/[^a-z0-9.\s-]/g, " ")
    .split(/[\s-]+/)
    .filter((token) => token.length >= 2 && !STOPWORDS.has(token));
}

const SPARSE_BUCKETS = 32_768;

/** Deterministic FNV-1a hash mapping a token into a fixed sparse vector index. */
function hashToken(token: string): number {
  let hash = 2_166_136_261;
  for (let i = 0; i < token.length; i += 1) {
    hash ^= token.charCodeAt(i);
    hash = Math.imul(hash, 16_777_619);
  }
  return (hash >>> 0) % SPARSE_BUCKETS;
}

export interface SparseVector {
  indices: number[];
  values: number[];
}

/**
 * Builds a deterministic TF-weighted sparse vector in pure TypeScript
 * (compatible with Qdrant sparse vectors on both Node and Cloudflare Workers).
 */
export function buildSparseVector(text: string): SparseVector {
  const tokens = tokenize(text);
  const counts = new Map<number, number>();
  for (const token of tokens) {
    const idx = hashToken(token);
    counts.set(idx, (counts.get(idx) ?? 0) + 1);
  }
  const sorted = [...counts.entries()].toSorted((a, b) => a[0] - b[0]);
  return {
    indices: sorted.map(([idx]) => idx),
    values: sorted.map(([, tf]) => 1 + Math.log(tf)),
  };
}

/**
 * In-memory BM25 searcher over the versioned FKTP WHO ICD-10 catalog.
 * Used as the fast, offline default in tests and when Qdrant is not configured.
 */
export function createLocalIcdSearcher(
  entries: readonly IcdCatalogEntry[] = loadFktpCatalog(),
): IcdSearcher {
  const k1 = 1.5;
  const b = 0.75;

  const docs = entries.map((entry) => {
    const tokens = tokenize(entryToSearchText(entry));
    const tf = new Map<string, number>();
    for (const token of tokens) {
      tf.set(token, (tf.get(token) ?? 0) + 1);
    }
    return { entry, tf, length: tokens.length };
  });

  const avgdl = docs.reduce((sum, d) => sum + d.length, 0) / Math.max(docs.length, 1);
  const df = new Map<string, number>();
  for (const doc of docs) {
    for (const term of doc.tf.keys()) {
      df.set(term, (df.get(term) ?? 0) + 1);
    }
  }

  const N = docs.length;

  return {
    async search(query, limit = 10) {
      const queryTokens = tokenize(query);
      if (queryTokens.length === 0) return [];
      const uniqueQueryTokens = [...new Set(queryTokens)];
      const normalizedQuery = query.trim().toLowerCase();

      const scored: IcdSearchCandidate[] = [];
      for (const doc of docs) {
        let score = 0;
        for (const term of uniqueQueryTokens) {
          const termFreq = doc.tf.get(term) ?? 0;
          if (termFreq === 0) continue;
          const docFreq = df.get(term) ?? 0;
          const idf = Math.log(1 + (N - docFreq + 0.5) / (docFreq + 0.5));
          const denom = termFreq + k1 * (1 - b + (b * doc.length) / Math.max(avgdl, 1));
          score += idf * ((termFreq * (k1 + 1)) / denom);
        }

        // Exact code or synonym substring boost for short Indonesian slang phrases
        if (doc.entry.code.toLowerCase() === normalizedQuery) {
          score += 10;
        } else if (
          doc.entry.synonyms.some((syn) => {
            const s = syn.toLowerCase();
            return s.length >= 4 && normalizedQuery.includes(s);
          })
        ) {
          score += 3;
        }

        if (score > 0) {
          scored.push({
            code: doc.entry.code,
            description: doc.entry.description,
            indonesianName: doc.entry.indonesianName,
            scope: doc.entry.scope,
            score: Number(score.toFixed(4)),
          });
        }
      }

      return scored.toSorted((left, right) => right.score - left.score).slice(0, limit);
    },
  };
}
