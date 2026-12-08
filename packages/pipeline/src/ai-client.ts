import {
  type DeepPartial,
  generateText,
  type LanguageModel,
  Output,
  streamText,
  type StreamTextResult,
  type ToolSet,
} from "ai";
import type { z } from "zod";
import { modelFor, type ModelConfig, type ModelRegistry, type PipelineStage } from "./models.ts";
import { stageTelemetry } from "./telemetry.ts";

/**
 * Where the client gets each stage's model: a model config plus the registry
 * (production, evals), or a function per stage (tests, with a mock model).
 */
export type ModelSource =
  | { config: ModelConfig; registry: ModelRegistry }
  | ((stage: PipelineStage) => LanguageModel);

export interface CallOptions {
  stage: PipelineStage;
  /** The stage's system prompt. Passed to the AI SDK as `instructions`. */
  system?: string;
  prompt: string;
}

/**
 * The one way the codebase calls a model. Every call names its stage, gets the
 * stage's model and is traced as `rekam.<stage>`. Calls made inside
 * `withPipelineTrace` nest in that pipeline run's trace.
 */
export function createAiClient(source: ModelSource) {
  const model = (stage: PipelineStage) =>
    typeof source === "function" ? source(stage) : modelFor(source.registry, source.config, stage);

  const settings = ({ stage, system, prompt }: CallOptions) => ({
    model: model(stage),
    instructions: system,
    prompt,
    telemetry: stageTelemetry(stage),
  });

  /** Returns the text, or the object validated by `schema` when one is given. */
  function generate<T>(options: CallOptions & { schema: z.ZodType<T> }): Promise<T>;
  function generate(options: CallOptions): Promise<string>;
  async function generate(options: CallOptions & { schema?: z.ZodType }) {
    if (!options.schema) return (await generateText(settings(options))).text;
    const result = await generateText({
      ...settings(options),
      output: Output.object({ schema: options.schema }),
    });
    return result.output;
  }

  /** Streams text, or partial objects (`partialOutputStream`) when `schema` is given. */
  function stream<T>(options: CallOptions & { schema: z.ZodType<T> }): ObjectStream<T>;
  function stream(options: CallOptions): TextStream;
  function stream(
    options: CallOptions & { schema?: z.ZodType },
  ): TextStream | ObjectStream<unknown> {
    if (!options.schema) return streamText(settings(options));
    return streamText({ ...settings(options), output: Output.object({ schema: options.schema }) });
  }

  return { generate, stream };
}

type Stream<O extends Output.Output> = StreamTextResult<ToolSet, Record<string, unknown>, O>;
/** `textStream` yields the text as it arrives. */
type TextStream = Stream<Output.Output<string, string, never>>;
/** `partialOutputStream` yields partial objects; `output` resolves to the validated object. */
type ObjectStream<T> = Stream<Output.Output<T, DeepPartial<T>, never>>;

export type AiClient = ReturnType<typeof createAiClient>;
