import { createHash } from "node:crypto";
import { z } from "zod";
import { whoIcdCodeSchema } from "./icd-catalog.ts";

export const fhirDiagnosisInputSchema = z.object({
  code: whoIcdCodeSchema,
  description: z.string().min(1),
  role: z.enum(["primary", "secondary"]).default("primary"),
});

export const buildFhirBundleInputSchema = z.object({
  consultId: z.string().min(1),
  signedAt: z.iso.datetime(),
  patient: z.object({
    id: z.string().min(1),
    display: z.string().min(1),
  }),
  practitioner: z.object({
    id: z.string().min(1),
    display: z.string().min(1),
  }),
  soap: z.object({
    subjective: z.array(z.string().min(1)),
    objective: z.array(z.string().min(1)),
    assessment: z.array(z.string().min(1)),
    plan: z.array(z.string().min(1)),
  }),
  diagnoses: z.array(fhirDiagnosisInputSchema).min(1),
});
export type BuildFhirBundleInput = z.infer<typeof buildFhirBundleInputSchema>;

const fhirCodingSchema = z.object({
  system: z.string().min(1),
  code: z.string().min(1),
  display: z.string().min(1),
});

const fhirReferenceSchema = z.object({
  reference: z.string().min(1),
  display: z.string().min(1).optional(),
});

const fhirNarrativeSchema = z.object({
  status: z.literal("generated"),
  div: z.string().min(1),
});

export const fhirCompositionSchema = z.object({
  resourceType: z.literal("Composition"),
  id: z.string().min(1),
  status: z.literal("final"),
  type: z.object({ coding: z.array(fhirCodingSchema).min(1) }),
  subject: fhirReferenceSchema,
  encounter: fhirReferenceSchema,
  date: z.iso.datetime(),
  author: z.array(fhirReferenceSchema).min(1),
  title: z.string().min(1),
  section: z.array(
    z.object({
      title: z.string().min(1),
      text: fhirNarrativeSchema,
      entry: z.array(fhirReferenceSchema).optional(),
    }),
  ),
});

export const fhirEncounterSchema = z.object({
  resourceType: z.literal("Encounter"),
  id: z.string().min(1),
  status: z.literal("finished"),
  class: fhirCodingSchema,
  subject: fhirReferenceSchema,
  participant: z.array(
    z.object({
      type: z.array(z.object({ coding: z.array(fhirCodingSchema).min(1) })),
      individual: fhirReferenceSchema,
    }),
  ),
  period: z.object({ end: z.iso.datetime() }),
  diagnosis: z.array(
    z.object({
      condition: fhirReferenceSchema,
      rank: z.number().int().positive(),
    }),
  ),
});

export const fhirConditionSchema = z.object({
  resourceType: z.literal("Condition"),
  id: z.string().min(1),
  clinicalStatus: z.object({ coding: z.array(fhirCodingSchema).min(1) }),
  category: z.array(z.object({ coding: z.array(fhirCodingSchema).min(1) })).min(1),
  code: z.object({ coding: z.array(fhirCodingSchema).min(1) }),
  subject: fhirReferenceSchema,
  encounter: fhirReferenceSchema,
  recordedDate: z.iso.datetime(),
});

export const fhirBundleEntrySchema = z.object({
  fullUrl: z
    .string()
    .regex(/^urn:uuid:[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/),
  resource: z.discriminatedUnion("resourceType", [
    fhirCompositionSchema,
    fhirEncounterSchema,
    fhirConditionSchema,
  ]),
});

export const fhirBundleSchema = z.object({
  resourceType: z.literal("Bundle"),
  id: z.string().min(1),
  type: z.literal("document"),
  timestamp: z.iso.datetime(),
  identifier: z.object({
    system: z.string().min(1),
    value: z.string().min(1),
  }),
  entry: z.array(fhirBundleEntrySchema).min(3),
});
export type FhirBundle = z.infer<typeof fhirBundleSchema>;

export const fhirBundleOutputSchema = z.object({
  bundle: fhirBundleSchema,
});

/** Deterministic RFC 4122 v5-shaped UUID for stable FHIR `urn:uuid:` links. */
export function deterministicUuid(seed: string): string {
  const bytes = createHash("sha256").update(seed).digest().subarray(0, 16);
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x50;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = bytes.toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

function escapeHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function narrativeDiv(lines: readonly string[]): { status: "generated"; div: string } {
  const body =
    lines.length === 0 ? "<p>-</p>" : lines.map((line) => `<p>${escapeHtml(line)}</p>`).join("");
  return {
    status: "generated",
    div: `<div xmlns="http://www.w3.org/1999/xhtml">${body}</div>`,
  };
}

/**
 * Builds a FHIR R4 Document Bundle in SATUSEHAT shape containing Composition,
 * Encounter, and ICD-10 Condition resources for a signed teleconsult note.
 */
export function buildSatusehatFhirBundle(input: BuildFhirBundleInput): FhirBundle {
  const compositionUuid = deterministicUuid(`composition:${input.consultId}`);
  const encounterUuid = deterministicUuid(`encounter:${input.consultId}`);
  const encounterUrn = `urn:uuid:${encounterUuid}`;
  const patientRef = {
    reference: `Patient/${input.patient.id}`,
    display: input.patient.display,
  };
  const practitionerRef = {
    reference: `Practitioner/${input.practitioner.id}`,
    display: input.practitioner.display,
  };

  const conditions = input.diagnoses.map((diag, idx) => {
    const conditionUuid = deterministicUuid(`condition:${input.consultId}:${diag.code}:${idx}`);
    return {
      fullUrl: `urn:uuid:${conditionUuid}`,
      rank: diag.role === "primary" ? 1 : idx + 2,
      resource: {
        resourceType: "Condition" as const,
        id: conditionUuid,
        clinicalStatus: {
          coding: [
            {
              system: "http://terminology.hl7.org/CodeSystem/condition-clinical",
              code: "active",
              display: "Active",
            },
          ],
        },
        category: [
          {
            coding: [
              {
                system: "http://terminology.hl7.org/CodeSystem/condition-category",
                code: "encounter-diagnosis",
                display: "Encounter Diagnosis",
              },
            ],
          },
        ],
        code: {
          coding: [
            {
              system: "http://hl7.org/fhir/sid/icd-10",
              code: diag.code,
              display: diag.description,
            },
          ],
        },
        subject: patientRef,
        encounter: { reference: encounterUrn },
        recordedDate: input.signedAt,
      },
    };
  });

  const encounterResource = {
    resourceType: "Encounter" as const,
    id: encounterUuid,
    status: "finished" as const,
    class: {
      system: "http://terminology.hl7.org/CodeSystem/v3-ActCode",
      code: "VR",
      display: "virtual",
    },
    subject: patientRef,
    participant: [
      {
        type: [
          {
            coding: [
              {
                system: "http://terminology.hl7.org/CodeSystem/v3-ParticipationType",
                code: "ATND",
                display: "attender",
              },
            ],
          },
        ],
        individual: practitionerRef,
      },
    ],
    period: { end: input.signedAt },
    diagnosis: conditions.map((c) => ({
      condition: { reference: c.fullUrl },
      rank: c.rank,
    })),
  };

  const compositionResource = {
    resourceType: "Composition" as const,
    id: compositionUuid,
    status: "final" as const,
    type: {
      coding: [
        {
          system: "http://loinc.org",
          code: "11488-4",
          display: "Consult note",
        },
      ],
    },
    subject: patientRef,
    encounter: { reference: encounterUrn },
    date: input.signedAt,
    author: [practitionerRef],
    title: "Catatan Klinis Telekonsultasi (SOAP)",
    section: [
      { title: "Subjective", text: narrativeDiv(input.soap.subjective) },
      { title: "Objective", text: narrativeDiv(input.soap.objective) },
      {
        title: "Assessment",
        text: narrativeDiv(input.soap.assessment),
        entry: conditions.map((c) => ({ reference: c.fullUrl })),
      },
      { title: "Plan", text: narrativeDiv(input.soap.plan) },
    ],
  };

  return fhirBundleSchema.parse({
    resourceType: "Bundle",
    id: `bundle-${input.consultId}`,
    type: "document",
    timestamp: input.signedAt,
    identifier: {
      system: "https://rekam.id/fhir/bundle",
      value: input.consultId,
    },
    entry: [
      { fullUrl: `urn:uuid:${compositionUuid}`, resource: compositionResource },
      { fullUrl: encounterUrn, resource: encounterResource },
      ...conditions.map((c) => ({ fullUrl: c.fullUrl, resource: c.resource })),
    ],
  });
}
