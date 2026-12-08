import { createHash } from "node:crypto";
import type { z } from "zod";

/**
 * A versioned prompt kept in git. The id `name@version` is recorded on every
 * trace, analysis_run, note and eval dataset run.
 */
export interface PromptDefinition<TSchema extends z.ZodType = z.ZodType> {
  name: string;
  version: number;
  /** One line describing what changed in this version. */
  changelog: string;
  system: string;
  schema: TSchema;
}

export function definePrompt<TSchema extends z.ZodType>(
  def: PromptDefinition<TSchema>,
): PromptDefinition<TSchema> & { id: string } {
  return { ...def, id: promptId(def) };
}

export function promptId(def: Pick<PromptDefinition, "name" | "version">): string {
  return `${def.name}@v${def.version}`;
}

/** Hash of everything that changes model behaviour. Used by the version check. */
export function promptHash(def: PromptDefinition): string {
  return createHash("sha256").update(def.system).digest("hex").slice(0, 16);
}
