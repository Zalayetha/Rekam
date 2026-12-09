import { describe, expect, it, vi } from "vitest";
import {
  datasetNameForTarget,
  syncDatasetsToLangfuse,
  type DatasetSyncClient,
} from "./langfuse-sync.ts";

describe("syncDatasetsToLangfuse", () => {
  it("creates tuning-v1, benchmark-v1, and golden-v1 datasets with scoped item ids", async () => {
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
      { target: "tuning", datasetName: "rekam/tuning-v1", itemCount: 22 },
      { target: "benchmark", datasetName: "rekam/benchmark-v1", itemCount: 30 },
      { target: "golden", datasetName: "rekam/golden-v1", itemCount: 12 },
    ]);
    expect(createDataset).toHaveBeenCalledTimes(3);
    expect(createDataset).toHaveBeenCalledWith(
      expect.objectContaining({ name: datasetNameForTarget("tuning") }),
    );
    expect(createDataset).toHaveBeenCalledWith(
      expect.objectContaining({ name: datasetNameForTarget("benchmark") }),
    );
    expect(createDataset).toHaveBeenCalledWith(
      expect.objectContaining({ name: datasetNameForTarget("golden") }),
    );
    expect(createItem).toHaveBeenCalledTimes(64);
    expect(createItem).toHaveBeenCalledWith(
      expect.objectContaining({
        datasetName: "rekam/tuning-v1",
        id: "tuning-v1--dev-01-ispa-routine",
        input: expect.objectContaining({ caseId: "dev-01-ispa-routine" }),
      }),
    );
    expect(createItem).toHaveBeenCalledWith(
      expect.objectContaining({
        datasetName: "rekam/golden-v1",
        id: "golden-v1--dev-01-ispa-routine",
        input: expect.objectContaining({ caseId: "dev-01-ispa-routine" }),
      }),
    );
  });
});
