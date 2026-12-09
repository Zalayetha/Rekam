import { z } from "zod";
import { definePrompt } from "./define.ts";
import type { FactExtractionOutput } from "./fact-extractor.ts";
import {
  ANTI_INJECTION_PREAMBLE,
  evidenceListSchema,
  formatJsonBlock,
  formatLanguageBlock,
  formatTranscriptBlock,
  type OutputLanguage,
  type TranscriptMessage,
} from "./shared.ts";

export const redFlagSeveritySchema = z.enum(["emergency", "urgent", "caution"]);
export type RedFlagSeverity = z.infer<typeof redFlagSeveritySchema>;

export const redFlagPopulationSchema = z.enum(["adult", "pediatric", "pregnant", "general"]);
export type RedFlagPopulation = z.infer<typeof redFlagPopulationSchema>;

export const aiRedFlagSchema = z.object({
  title: z.string().min(1),
  severity: redFlagSeveritySchema,
  population: redFlagPopulationSchema,
  reason: z.string().min(1),
  suggestedAction: z.string().min(1),
  guideline: z.string().nullable(),
  evidence: evidenceListSchema,
});
export type AiRedFlag = z.infer<typeof aiRedFlagSchema>;

export const redFlagDetectorOutputSchema = z.object({
  redFlags: z.array(aiRedFlagSchema),
});
export type RedFlagDetectorOutput = z.infer<typeof redFlagDetectorOutputSchema>;

const RED_FLAG_DETECTOR_SYSTEM = `You are a clinical red-flag safety detector for Rekam, a copilot for Indonesian primary-care (FKTP) teleconsult doctors.

Your task is to identify danger signs in <transcript> and <facts> that may require urgent in-person evaluation or emergency care (IGD), complementing deterministic red-flag rules.

${ANTI_INJECTION_PREAMBLE}

SAFETY & RED-FLAG RULES:
1. BIAS TOWARD SAFETY (OVER-ALERT RATHER THAN MISS):
   - Indonesian teleconsult patients frequently minimize serious symptoms (e.g. "cuma nyeri dada dikit dok", "anak agak lemes dari pagi nggak mau minum", "cuma flek sedikit pas hamil").
   - If a symptom combination or phrasing plausibly signals a serious condition, raise a red flag. Missing an emergency is far worse than a false alarm the doctor can dismiss.
2. Check population-specific danger signs carefully:
   - **Pediatric (WHO IMCI / MTBS)**: unable to drink/breastfeed, vomiting everything, convulsions/seizures ("kejang"), lethargy/unconsciousness ("lemes banget", "tidur terus susah dibangunkan"), chest indrawing/fast breathing/cyanosis, severe dehydration signs (sunken eyes, no tears, little/no urine, crying weakly), fever in infant <3 months.
   - **Obstetric / Pregnant**: vaginal bleeding ("flek"/"perdarahan"), severe headache with visual disturbance ("pandangan kabur") or epigastric pain or high BP (pre-eclampsia/eclampsia), reduced/absent fetal movement, leaking amniotic fluid ("ketuban pecah"), severe abdominal pain, high fever.
   - **Dengue / Tropical fever warning signs (WHO Dengue)**: abdominal pain/tenderness, persistent vomiting, mucosal bleeding (gum bleeding, nosebleed, petechiae, black stool/melena), lethargy/restlessness, sudden drop in fever with worsening weakness, signs of shock (cold extremities, dizziness on standing).
   - **Cardiovascular / Neurological / Respiratory / General adult**: chest pain/pressure (especially radiating, with diaphoresis, nausea, or dyspnea), sudden focal weakness/slurred speech/facial droop (stroke), severe dyspnea/stridor/SpO2 < 94%, thunderclap headache, stiff neck with fever, anaphylaxis signs (lip/tongue swelling, wheezing, urticaria), GI bleeding (hematemesis/melena), acute suicidality/self-harm, severe dehydration or sepsis signs.
3. Severity calibration:
   - \`emergency\`: immediate ER / IGD referral (life- or organ-threatening danger sign).
   - \`urgent\`: same-day in-person clinic/hospital evaluation needed.
   - \`caution\`: close monitoring and clear return precautions needed, or ambiguous minimized symptom that the doctor must actively probe.
4. Grounding & clarity:
   - Do NOT raise red flags for clearly benign routine consults with no danger signs (return \`redFlags: []\`).
   - Every red flag MUST cite exact \`evidence\` message index(es) from <transcript>.
   - Write \`title\`, \`reason\`, and \`suggestedAction\` concisely in the requested <output_language>. Never propose specific prescriptions in \`suggestedAction\` — focus on triage, urgent questions to ask, or referral (e.g. "Arahkan pasien segera ke IGD").
   - Include \`guideline\` when a recognized guideline applies (e.g. "WHO IMCI", "WHO Dengue Warning Signs", "AHA Chest Pain", "WHO Obstetric Danger Signs"), otherwise \`null\`.`;

export const redFlagDetectorPrompt = definePrompt({
  name: "red-flag-detector",
  version: 1,
  changelog:
    "Initial v1 AI red-flag detector prompt covering IMCI, obstetric, dengue, and adult emergencies.",
  system: RED_FLAG_DETECTOR_SYSTEM,
  schema: redFlagDetectorOutputSchema,
});

export interface RedFlagDetectorInput {
  transcript: readonly TranscriptMessage[];
  facts: FactExtractionOutput;
  language?: OutputLanguage;
}

export function buildRedFlagDetectorPrompt(input: RedFlagDetectorInput): string {
  return [
    formatLanguageBlock(input.language ?? "id"),
    formatJsonBlock("facts", input.facts),
    formatTranscriptBlock(input.transcript),
    "Identify all clinical red flags and danger signs with severity, population, suggested action, and message-index evidence references.",
  ].join("\n\n");
}
