import { describe, expect, it, vi } from "vitest";
import {
  datasetNameForSplit,
  syncDatasetsToLangfuse,
  type DatasetSyncClient,
} from "./langfuse-sync.ts";

describe("syncDatasetsToLangfuse", () => {
  it("creates tuning-v1, golden-v1, and benchmark-v1 datasets and upserts all 52 case cards", async () => {
    const createDataset = vi
      .fn<DatasetSyncClient["api"]["datasets"]["create"]>()
      .mockResolvedValue({});
    const createItem = vi
      .fn<DatasetSyncClient["api"]["datasetItems"]["create"]>()
      .mockResolvedValue({});
    const client: DatasetSyncClient = {
      api: {
        datasets: { create: createDataset },
        datasetItems: { create: createItem },
      },
    };

    const results = await syncDatasetsToLangfuse(client);

    expect(results).toEqual([
      { split: "tuning", datasetName: "rekam/tuning-v1", itemCount: 10 },
      { split: "golden", datasetName: "rekam/golden-v1", itemCount: 12 },
      { split: "benchmark", datasetName: "rekam/benchmark-v1", itemCount: 30 },
    ]);
    expect(createDataset).toHaveBeenCalledTimes(3);
    expect(createDataset).toHaveBeenCalledWith(
      expect.objectContaining({ name: datasetNameForSplit("tuning") }),
    );
    expect(createDataset).toHaveBeenCalledWith(
      expect.objectContaining({ name: datasetNameForSplit("golden") }),
    );
    expect(createDataset).toHaveBeenCalledWith(
      expect.objectContaining({ name: datasetNameForSplit("benchmark") }),
    );
    expect(createItem).toHaveBeenCalledTimes(52);
    expect(createItem).toHaveBeenCalledWith(
      expect.objectContaining({
        datasetName: "rekam/golden-v1",
        id: "golden-01-ispa-routine",
        input: expect.objectContaining({ caseId: "golden-01-ispa-routine" }),
      }),
    );
  });
});
