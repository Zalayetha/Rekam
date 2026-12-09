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

export const fhirBundleOutputSchema = z.object({
  bundle: z.record(z.string(), z.unknown()),
});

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
export function buildSatusehatFhirBundle(input: BuildFhirBundleInput): Record<string, unknown> {
  const compositionId = `composition-${input.consultId}`;
  const encounterId = `encounter-${input.consultId}`;
  const patientRef = {
    reference: `Patient/${input.patient.id}`,
    display: input.patient.display,
  };
  const practitionerRef = {
    reference: `Practitioner/${input.practitioner.id}`,
    display: input.practitioner.display,
  };

  const conditions = input.diagnoses.map((diag, idx) => {
    const conditionId = `condition-${input.consultId}-${idx + 1}`;
    return {
      fullUrl: `urn:uuid:${conditionId}`,
      id: conditionId,
      rank: diag.role === "primary" ? 1 : idx + 2,
      resource: {
        resourceType: "Condition",
        id: conditionId,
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
        encounter: { reference: `urn:uuid:${encounterId}` },
        recordedDate: input.signedAt,
      },
    };
  });

  const encounterResource = {
    resourceType: "Encounter",
    id: encounterId,
    status: "finished",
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
    resourceType: "Composition",
    id: compositionId,
    status: "final",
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
    encounter: { reference: `urn:uuid:${encounterId}` },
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

  return {
    resourceType: "Bundle",
    id: `bundle-${input.consultId}`,
    type: "document",
    timestamp: input.signedAt,
    identifier: {
      system: "https://rekam.id/fhir/bundle",
      value: input.consultId,
    },
    entry: [
      { fullUrl: `urn:uuid:${compositionId}`, resource: compositionResource },
      { fullUrl: `urn:uuid:${encounterId}`, resource: encounterResource },
      ...conditions.map((c) => ({ fullUrl: c.fullUrl, resource: c.resource })),
    ],
  };
}
