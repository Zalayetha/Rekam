import type { CaseCard } from "./case-card.ts";
import { loadCaseCards, loadGoldenCases } from "./cases.ts";

export type DatasetTarget = "tuning" | "benchmark" | "golden";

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
  DatasetTarget,
  {
    name: string;
    idPrefix: string;
    description: string;
    load: () => CaseCard[];
  }
> = {
  tuning: {
    name: "rekam/tuning-v1",
    idPrefix: "tuning-v1",
    description: "Rekam teleconsult tuning dataset (22 cases) for prompt iteration and debugging.",
    load: () => loadCaseCards("dev"),
  },
  benchmark: {
    name: "rekam/benchmark-v1",
    idPrefix: "benchmark-v1",
    description:
      "Rekam teleconsult held-out benchmark dataset (30 cases) for unbiased model comparison and reported metrics.",
    load: () => loadCaseCards("test"),
  },
  golden: {
    name: "rekam/golden-v1",
    idPrefix: "golden-v1",
    description:
      "Rekam fast regression gate (12 must-pass cases: emergencies, prompt injection, corrections, benign mimics).",
    load: () => loadGoldenCases(),
  },
};

export function datasetNameForTarget(target: DatasetTarget): string {
  return DATASET_CONFIG[target].name;
}

export interface SyncTargetResult {
  target: DatasetTarget;
  datasetName: string;
  itemCount: number;
}

/**
 * Idempotently creates/updates one Langfuse dataset (`rekam/tuning-v1`,
 * `rekam/benchmark-v1`, or `rekam/golden-v1`) and upserts its case cards using
 * dataset-scoped stable IDs (Langfuse item IDs are unique per project).
 */
export async function syncTargetToLangfuse(
  client: DatasetSyncClient,
  target: DatasetTarget,
  cards: readonly CaseCard[] = DATASET_CONFIG[target].load(),
): Promise<SyncTargetResult> {
  const config = DATASET_CONFIG[target];
  const redFlagCount = cards.filter((c) => c.expectedRedFlags.length > 0).length;
  const hardCount = cards.filter((c) => c.difficulty === "hard").length;

  await client.api.datasets.create({
    name: config.name,
    description: config.description,
    metadata: {
      target,
      totalCases: cards.length,
      redFlagCases: redFlagCount,
      hardCases: hardCount,
    },
  });

  await Promise.all(
    cards.map((card) =>
      client.api.datasetItems.create({
        datasetName: config.name,
        id: `${config.idPrefix}--${card.id}`,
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
          golden: card.golden,
          patientSummary: card.patientSummary,
        },
      }),
    ),
  );

  return { target, datasetName: config.name, itemCount: cards.length };
}

export async function syncDatasetsToLangfuse(
  client: DatasetSyncClient,
  targets: readonly DatasetTarget[] = ["tuning", "benchmark", "golden"],
): Promise<SyncTargetResult[]> {
  return Promise.all(targets.map((target) => syncTargetToLangfuse(client, target)));
}
