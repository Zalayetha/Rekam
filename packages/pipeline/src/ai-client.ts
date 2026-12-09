import { type DeepPartial, generateText, type LanguageModel, Output, streamText } from "ai";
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

/** A streamed call. Both fields throw the provider's error if the call fails. */
export interface StageStream<Partial, Final> {
  /** The result so far: the text so far, or successive partial objects. */
  partials: AsyncIterable<Partial>;
  /** The complete text, or the object validated by the schema. */
  final: Promise<Final>;
}

/**
 * The one way the codebase calls a model. Every call names its stage, gets the
 * stage's model and is traced as `rekam.<stage>`. Calls made inside
 * `withPipelineTrace` nest in that pipeline run's trace.
 */
export function createAiClient(source: ModelSource) {
  const callSettings = ({
    stage,
    system,
    prompt,
    schema,
  }: CallOptions & { schema?: z.ZodType }) => ({
    model:
      typeof source === "function"
        ? source(stage)
        : modelFor(source.registry, source.config, stage),
    instructions: system,
    prompt,
    output: schema ? Output.object({ schema }) : Output.text(),
    telemetry: stageTelemetry(stage),
  });

  /** Returns the text, or the object validated by `schema` when one is given. */
  function generate<T>(options: CallOptions & { schema: z.ZodType<T> }): Promise<T>;
  function generate(options: CallOptions): Promise<string>;
  async function generate(options: CallOptions & { schema?: z.ZodType }): Promise<unknown> {
    return (await generateText(callSettings(options))).output;
  }

  /** Streams the text, or partial objects when `schema` is given. */
  function stream<T>(
    options: CallOptions & { schema: z.ZodType<T> },
  ): StageStream<DeepPartial<T>, T>;
  function stream(options: CallOptions): StageStream<string, string>;
  function stream(options: CallOptions & { schema?: z.ZodType }): StageStream<unknown, unknown> {
    // streamText reports a mid-stream error through onError instead of throwing,
    // so keep it and rethrow it from both partials and final.
    let failure: unknown;
    const result = streamText({
      ...callSettings(options),
      onError: ({ error }) => {
        failure ??= error;
      },
    });
    // Drain the stream even if the caller never reads it: the stage span only
    // ends once the stream does.
    const drained = result.consumeStream();

    async function* partials() {
      yield* result.partialOutputStream;
      if (failure) throw failure;
    }
    // Settle only once the stream has finished, so a settled call is also a traced one.
    const final = Promise.all([result.output, drained]).then(
      ([output]) => {
        if (failure) throw failure;
        return output;
      },
      (error: unknown) => {
        throw failure ?? error;
      },
    );
    // A caller that only reads partials must not see an unhandled rejection.
    final.catch(() => {});

    return { partials: partials(), final };
  }

  return { generate, stream };
}

export type AiClient = ReturnType<typeof createAiClient>;
