import type { CaseCard, EvalSplit } from "./case-card.ts";
import { loadCaseCards } from "./cases.ts";

export interface DatasetSyncClient {
  api: {
    datasets: {
      create(request: { name: string; description?: string; metadata?: unknown }): Promise<unknown>;
    };
    datasetItems: {
      create(request: {
        datasetName: string;
        id?: string;
        input?: unknown;
        expectedOutput?: unknown;
        metadata?: unknown;
      }): Promise<unknown>;
    };
  };
}

const DATASET_CONFIG: Record<
  EvalSplit,
  {
    name: string;
    description: string;
  }
> = {
  tuning: {
    name: "rekam/tuning-v1",
    description: "Rekam teleconsult tuning dataset for prompt iteration and debugging.",
  },
  golden: {
    name: "rekam/golden-v1",
    description:
      "Rekam fast regression gate (must-pass emergencies, prompt injection, corrections, benign mimics).",
  },
  benchmark: {
    name: "rekam/benchmark-v1",
    description:
      "Rekam teleconsult held-out benchmark dataset for unbiased model comparison and reported metrics.",
  },
};

export function datasetNameForSplit(split: EvalSplit): string {
  return DATASET_CONFIG[split].name;
}

export interface SyncSplitResult {
  split: EvalSplit;
  datasetName: string;
  itemCount: number;
}

/**
 * Idempotently creates/updates one Langfuse dataset (`rekam/tuning-v1`,
 * `rekam/golden-v1`, or `rekam/benchmark-v1`) and upserts its case cards by
 * their stable project-unique `card.id`.
 */
export async function syncSplitToLangfuse(
  client: DatasetSyncClient,
  split: EvalSplit,
  cards: readonly CaseCard[] = loadCaseCards(split),
): Promise<SyncSplitResult> {
  const config = DATASET_CONFIG[split];
  const redFlagCount = cards.filter((c) => c.expectedRedFlags.length > 0).length;
  const hardCount = cards.filter((c) => c.difficulty === "hard").length;

  await client.api.datasets.create({
    name: config.name,
    description: config.description,
    metadata: {
      split,
      totalCases: cards.length,
      redFlagCases: redFlagCount,
      hardCases: hardCount,
    },
  });

  await Promise.all(
    cards.map((card) =>
      client.api.datasetItems.create({
        datasetName: config.name,
        id: card.id,
        input: {
          caseId: card.id,
          transcript: card.transcript,
        },
        expectedOutput: {
          expectedIcd: card.expectedIcd,
          expectedRedFlags: card.expectedRedFlags,
          keyFacts: card.keyFacts,
          forbiddenClaims: card.forbiddenClaims,
        },
        metadata: {
          title: card.title,
          split: card.split,
          domain: card.domain,
          difficulty: card.difficulty,
          hardCaseType: card.hardCaseType,
          seededDemo: card.seededDemo,
          patientSummary: card.patientSummary,
        },
      }),
    ),
  );

  return { split, datasetName: config.name, itemCount: cards.length };
}

export async function syncDatasetsToLangfuse(
  client: DatasetSyncClient,
  splits: readonly EvalSplit[] = ["tuning", "golden", "benchmark"],
): Promise<SyncSplitResult[]> {
  return Promise.all(splits.map((split) => syncSplitToLangfuse(client, split)));
}
