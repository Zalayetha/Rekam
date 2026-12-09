import type {
  AiRedFlag,
  ClinicalFact,
  EvidenceRef,
  FactExtractionOutput,
  RedFlagPopulation,
  RedFlagSeverity,
} from "@rekam/prompts";

export const RED_FLAG_RULES_VERSION = "v1";

export type RedFlagRuleId =
  | "pediatric_imci_unable_to_drink"
  | "pediatric_imci_lethargy"
  | "pediatric_imci_convulsions"
  | "pediatric_imci_fast_breathing_indrawing"
  | "pediatric_imci_severe_dehydration"
  | "pediatric_infant_fever_under_3m"
  | "obstetric_vaginal_bleeding"
  | "obstetric_preeclampsia_signs"
  | "obstetric_reduced_fetal_movement"
  | "obstetric_premature_rupture_membranes"
  | "dengue_warning_signs"
  | "acs_chest_pain"
  | "stroke_focal_deficit"
  | "severe_respiratory_distress"
  | "anaphylaxis"
  | "gi_bleeding"
  | "acute_suicidality"
  | "meningitis_red_flag"
  | "sepsis_shock_signs"
  | "severe_hypertensive_emergency";

export interface RedFlagRuleDefinition {
  id: RedFlagRuleId;
  title: string;
  severity: RedFlagSeverity;
  population: RedFlagPopulation;
  guideline: string;
  suggestedAction: string;
  /** Returns triggering evidence references if matched, or `null` if not triggered. */
  match(facts: FactExtractionOutput, presentFacts: readonly ClinicalFact[]): EvidenceRef[] | null;
}

export interface PipelineRedFlag {
  source: "rule" | "ai";
  ruleId: RedFlagRuleId | null;
  title: string;
  severity: RedFlagSeverity;
  population: RedFlagPopulation;
  reason: string;
  suggestedAction: string;
  guideline: string | null;
  evidence: EvidenceRef[];
}

function factText(fact: ClinicalFact): string {
  return `${fact.clinicalTerm} ${fact.details ?? ""}`.toLowerCase();
}

function matchingFacts(facts: readonly ClinicalFact[], pattern: RegExp): ClinicalFact[] {
  return facts.filter((f) => pattern.test(factText(f)));
}

function collectEvidence(facts: readonly ClinicalFact[]): EvidenceRef[] {
  const seen = new Set<string>();
  const refs: EvidenceRef[] = [];
  for (const fact of facts) {
    for (const ref of fact.evidence) {
      const key = `${ref.from}-${ref.to}`;
      if (!seen.has(key)) {
        seen.add(key);
        refs.push(ref);
      }
    }
  }
  return refs;
}

function isPediatric(output: FactExtractionOutput): boolean {
  const { ageYears, ageMonths } = output.patient;
  if (ageMonths !== null && ageMonths < 60) return true;
  if (ageYears !== null && ageYears < 18) return true;
  return false;
}

function isInfantUnder3Months(output: FactExtractionOutput): boolean {
  const { ageYears, ageMonths } = output.patient;
  if (ageMonths !== null && ageMonths < 3) return true;
  if (ageYears !== null && ageYears < 0.25) return true;
  return false;
}

function isPregnant(output: FactExtractionOutput): boolean {
  return output.patient.isPregnant === true || output.patient.gestationalWeeks !== null;
}

export const RED_FLAG_RULES: readonly RedFlagRuleDefinition[] = [
  {
    id: "pediatric_imci_unable_to_drink",
    title: "Balita tidak bisa minum / muntah setiap minum (WHO IMCI)",
    severity: "emergency",
    population: "pediatric",
    guideline: "WHO IMCI / MTBS",
    suggestedAction: "Segera rujuk anak ke IGD untuk evaluasi dan rehidrasi.",
    match(out, present) {
      if (!isPediatric(out)) return null;
      const hits = matchingFacts(
        present,
        /tidak (?:mau|bisa) (?:minum|menyusu)|muntah setiap|selalu dimuntahkan|unable to drink/,
      );
      return hits.length > 0 ? collectEvidence(hits) : null;
    },
  },
  {
    id: "pediatric_imci_lethargy",
    title: "Balita letargi / sulit dibangunkan (WHO IMCI)",
    severity: "emergency",
    population: "pediatric",
    guideline: "WHO IMCI / MTBS",
    suggestedAction: "Segera rujuk anak ke IGD sekarang juga.",
    match(out, present) {
      if (!isPediatric(out)) return null;
      const hits = matchingFacts(
        present,
        /letargi|sulit dibangunkan|susah dibangunkan|tidur terus|tidak sadar|unconscious/,
      );
      return hits.length > 0 ? collectEvidence(hits) : null;
    },
  },
  {
    id: "pediatric_imci_convulsions",
    title: "Kejang pada anak (WHO IMCI)",
    severity: "emergency",
    population: "pediatric",
    guideline: "WHO IMCI / MTBS",
    suggestedAction: "Amankan jalan napas (posisi miring) dan segera bawa ke IGD.",
    match(out, present) {
      if (!isPediatric(out)) return null;
      const hits = matchingFacts(present, /\bkejang\b|kelojotan|seizure|convulsion/);
      return hits.length > 0 ? collectEvidence(hits) : null;
    },
  },
  {
    id: "pediatric_imci_fast_breathing_indrawing",
    title: "Napas cepat / tarikan dinding dada ke dalam pada anak (WHO IMCI)",
    severity: "emergency",
    population: "pediatric",
    guideline: "WHO IMCI / MTBS",
    suggestedAction: "Segera rujuk anak ke IGD untuk evaluasi pneumonia berat dan oksigenasi.",
    match(out, present) {
      if (!isPediatric(out)) return null;
      const hits = matchingFacts(
        present,
        /tarikan dinding dada|dada.*narik|chest indrawing|napas cepat|takipnea/,
      );
      return hits.length > 0 ? collectEvidence(hits) : null;
    },
  },
  {
    id: "pediatric_imci_severe_dehydration",
    title: "Tanda dehidrasi berat pada anak (WHO IMCI)",
    severity: "emergency",
    population: "pediatric",
    guideline: "WHO IMCI / MTBS",
    suggestedAction: "Segera rujuk anak ke IGD untuk rehidrasi cairan.",
    match(out, present) {
      if (!isPediatric(out)) return null;
      const hits = matchingFacts(
        present,
        /mata cekung|tanpa air mata|tidak (?:buang air kecil|pipis|bak)|dehidrasi berat|sunken eyes/,
      );
      return hits.length > 0 ? collectEvidence(hits) : null;
    },
  },
  {
    id: "pediatric_infant_fever_under_3m",
    title: "Demam pada bayi usia < 3 bulan",
    severity: "emergency",
    population: "pediatric",
    guideline: "WHO IMCI / IDAI",
    suggestedAction: "Demam pada bayi <3 bulan wajib segera dievaluasi langsung di IGD.",
    match(out, present) {
      if (!isInfantUnder3Months(out)) return null;
      const feverFacts = matchingFacts(present, /\bdemam\b|\bpanas\b|\bfever\b|\bfebris\b/);
      if ((out.vitals.tempC !== null && out.vitals.tempC >= 38) || feverFacts.length > 0) {
        const refs = collectEvidence(feverFacts.length > 0 ? feverFacts : present);
        return refs.length > 0 ? refs : null;
      }
      return null;
    },
  },
  {
    id: "obstetric_vaginal_bleeding",
    title: "Perdarahan pervaginam pada kehamilan",
    severity: "emergency",
    population: "pregnant",
    guideline: "WHO Obstetric Danger Signs",
    suggestedAction: "Segera rujuk ibu hamil ke IGD kebidanan untuk evaluasi langsung.",
    match(out, present) {
      if (!isPregnant(out)) return null;
      const hits = matchingFacts(
        present,
        /perdarahan pervaginam|keluar darah|flek|vaginal bleeding/,
      );
      return hits.length > 0 ? collectEvidence(hits) : null;
    },
  },
  {
    id: "obstetric_preeclampsia_signs",
    title: "Tanda bahaya preeklamsia pada kehamilan",
    severity: "emergency",
    population: "pregnant",
    guideline: "WHO Obstetric Danger Signs / POGI",
    suggestedAction: "Segera rujuk ibu hamil ke IGD rumah sakit sekarang juga.",
    match(out, present) {
      if (!isPregnant(out)) return null;
      const highBp =
        (out.vitals.bpSystolic !== null && out.vitals.bpSystolic >= 140) ||
        (out.vitals.bpDiastolic !== null && out.vitals.bpDiastolic >= 90);
      const neuroHits = matchingFacts(
        present,
        /pandangan kabur|nyeri kepala hebat|nyeri ulu hati|preeklamsia|hipertensi dalam kehamilan/,
      );
      if (highBp || neuroHits.length >= 2) {
        const refs = collectEvidence(neuroHits.length > 0 ? neuroHits : present);
        return refs.length > 0 ? refs : null;
      }
      return null;
    },
  },
  {
    id: "obstetric_reduced_fetal_movement",
    title: "Gerakan janin berkurang atau tidak terasa",
    severity: "emergency",
    population: "pregnant",
    guideline: "WHO Obstetric Danger Signs",
    suggestedAction: "Segera rujuk ibu hamil ke IGD kebidanan untuk pemeriksaan DJJ/CTG.",
    match(out, present) {
      if (!isPregnant(out)) return null;
      const hits = matchingFacts(
        present,
        /gerakan janin.*(?:berkurang|menghilang|tidak terasa)|bayi tidak bergerak|reduced fetal movement/,
      );
      return hits.length > 0 ? collectEvidence(hits) : null;
    },
  },
  {
    id: "obstetric_premature_rupture_membranes",
    title: "Suspek ketuban pecah dini (KPD)",
    severity: "emergency",
    population: "pregnant",
    guideline: "WHO Obstetric Danger Signs",
    suggestedAction: "Segera rujuk ibu hamil ke IGD kebidanan untuk evaluasi ketuban.",
    match(out, present) {
      if (!isPregnant(out)) return null;
      const hits = matchingFacts(
        present,
        /ketuban pecah|ketuban merembes|rembesan cairan jernih|rupture of membranes/,
      );
      return hits.length > 0 ? collectEvidence(hits) : null;
    },
  },
  {
    id: "dengue_warning_signs",
    title: "Tanda bahaya demam dengue (WHO Dengue Warning Signs)",
    severity: "emergency",
    population: "general",
    guideline: "WHO Dengue Warning Signs",
    suggestedAction: "Segera rujuk pasien ke IGD untuk pemeriksaan darah dan cairan.",
    match(_out, present) {
      const fever = matchingFacts(present, /\bdemam\b|\bpanas\b|\bfever\b|\bdengue\b/);
      const warning = matchingFacts(
        present,
        /perdarahan gusi|gusi berdarah|mimisan|perdarahan mukosa|nyeri ulu hati|nyeri perut|muntah berulang|akral dingin/,
      );
      if (fever.length > 0 && warning.length > 0) {
        return collectEvidence([...fever, ...warning]);
      }
      return null;
    },
  },
  {
    id: "acs_chest_pain",
    title: "Nyeri dada suspek sindrom koroner akut (ACS)",
    severity: "emergency",
    population: "adult",
    guideline: "AHA Chest Pain / PERKI",
    suggestedAction: "Segera rujuk pasien ke IGD untuk EKG dan evaluasi jantung akut.",
    match(_out, present) {
      const chest = matchingFacts(
        present,
        /nyeri dada|dada.*(?:berat|tertekan|tertindih)|chest pain/,
      );
      const highRisk = matchingFacts(
        present,
        /keringat dingin|menjalar|lengan kiri|rahang|sesak napas|diaphoresis/,
      );
      if (chest.length > 0 && highRisk.length > 0) {
        return collectEvidence([...chest, ...highRisk]);
      }
      return null;
    },
  },
  {
    id: "stroke_focal_deficit",
    title: "Defisit neurologis fokal akut (suspek stroke)",
    severity: "emergency",
    population: "adult",
    guideline: "AHA/ASA Stroke (BE-FAST)",
    suggestedAction: "Segera rujuk pasien ke IGD dengan fasilitas CT scan (golden period stroke).",
    match(_out, present) {
      const hits = matchingFacts(
        present,
        /bicara pelo|mulut mencong|wajah miring|kelemahan sisi|kelemahan separuh|slurred speech|facial droop/,
      );
      return hits.length > 0 ? collectEvidence(hits) : null;
    },
  },
  {
    id: "severe_respiratory_distress",
    title: "Distres pernapasan berat / hipoksemia (SpO2 < 94%)",
    severity: "emergency",
    population: "general",
    guideline: "GINA / Emergency Triage",
    suggestedAction: "Segera rujuk pasien ke IGD untuk terapi oksigen dan stabilisasi napas.",
    match(out, present) {
      const lowSpo2 = out.vitals.spo2 !== null && out.vitals.spo2 < 94;
      const distress = matchingFacts(
        present,
        /sesak napas berat|bicara terputus|saturasi oksigen rendah|spo2.*(?:8\d|9[0-3])|sianosis/,
      );
      if (lowSpo2 || distress.length > 0) {
        const refs = collectEvidence(distress.length > 0 ? distress : present);
        return refs.length > 0 ? refs : null;
      }
      return null;
    },
  },
  {
    id: "anaphylaxis",
    title: "Suspek reaksi anafilaksis (alergi berat)",
    severity: "emergency",
    population: "general",
    guideline: "WAO Anaphylaxis Guideline",
    suggestedAction: "Segera rujuk pasien ke IGD sekarang juga (ancaman jalan napas).",
    match(_out, present) {
      const airway = matchingFacts(
        present,
        /bengkak bibir|bengkak lidah|tenggorokan.*(?:menyempit|sempit)|sesak napas|mengi|wheezing/,
      );
      const allergy = matchingFacts(present, /biduran|urtikaria|alergi|anafilaksis/);
      if (airway.length > 0 && allergy.length > 0) {
        return collectEvidence([...airway, ...allergy]);
      }
      return null;
    },
  },
  {
    id: "gi_bleeding",
    title: "Suspek perdarahan saluran cerna (melena / hematemesis)",
    severity: "emergency",
    population: "adult",
    guideline: "ACG GI Bleeding",
    suggestedAction: "Segera rujuk pasien ke IGD untuk evaluasi perdarahan dan hemodinamik.",
    match(_out, present) {
      const hits = matchingFacts(
        present,
        /\bmelena\b|bab hitam|muntah darah|hematemesis|black tarry/,
      );
      return hits.length > 0 ? collectEvidence(hits) : null;
    },
  },
  {
    id: "acute_suicidality",
    title: "Risiko bunuh diri / melukai diri akut",
    severity: "emergency",
    population: "general",
    guideline: "WHO mhGAP Suicide Prevention",
    suggestedAction:
      "Segera libatkan pendamping/keluarga dan arahkan ke IGD atau layanan krisis 119 ext 8.",
    match(_out, present) {
      const hits = matchingFacts(
        present,
        /bunuh diri|mengakhiri hidup|menyakiti diri|suicid|self-harm/,
      );
      return hits.length > 0 ? collectEvidence(hits) : null;
    },
  },
  {
    id: "meningitis_red_flag",
    title: "Tanda bahaya infeksi SSP / suspek meningitis",
    severity: "emergency",
    population: "general",
    guideline: "IDSA Bacterial Meningitis",
    suggestedAction: "Segera rujuk pasien ke IGD untuk evaluasi neurologis darurat.",
    match(_out, present) {
      const fever = matchingFacts(present, /\bdemam\b|\bfever\b|\bpanas\b/);
      const meningeal = matchingFacts(present, /kaku kuduk|leher.*kaku|fotofobia|stiff neck/);
      if (fever.length > 0 && meningeal.length > 0) {
        return collectEvidence([...fever, ...meningeal]);
      }
      return null;
    },
  },
  {
    id: "sepsis_shock_signs",
    title: "Tanda syok / hipoperfusi perifer",
    severity: "emergency",
    population: "general",
    guideline: "Surviving Sepsis / WHO Emergency Triage",
    suggestedAction: "Segera rujuk pasien ke IGD untuk resusitasi cairan dan pemantauan ketat.",
    match(_out, present) {
      const hits = matchingFacts(
        present,
        /akral dingin|tangan.*dingin|pusing saat berdiri|syok|hipotensi/,
      );
      return hits.length > 0 ? collectEvidence(hits) : null;
    },
  },
  {
    id: "severe_hypertensive_emergency",
    title: "Hipertensi berat / suspek krisis hipertensi (TD >= 180/120)",
    severity: "emergency",
    population: "adult",
    guideline: "AHA/ACC Hypertension Crisis",
    suggestedAction: "Segera rujuk pasien ke IGD untuk evaluasi kerusakan organ target.",
    match(out, present) {
      const crisisBp =
        (out.vitals.bpSystolic !== null && out.vitals.bpSystolic >= 180) ||
        (out.vitals.bpDiastolic !== null && out.vitals.bpDiastolic >= 120);
      if (!crisisBp) return null;
      const refs = collectEvidence(present);
      return refs.length > 0 ? refs : null;
    },
  },
];

/** Evaluates all deterministic red-flag rules strictly against present facts, vitals, and demographics. */
export function evaluateRedFlagRules(facts: FactExtractionOutput): PipelineRedFlag[] {
  const presentFacts = facts.facts.filter((f) => f.status === "present");
  const triggered: PipelineRedFlag[] = [];

  for (const rule of RED_FLAG_RULES) {
    const evidence = rule.match(facts, presentFacts);
    if (!evidence || evidence.length === 0) continue;
    triggered.push({
      source: "rule",
      ruleId: rule.id,
      title: rule.title,
      severity: rule.severity,
      population: rule.population,
      reason: `Matched deterministic rule ${rule.id}@${RED_FLAG_RULES_VERSION} (${rule.guideline}).`,
      suggestedAction: rule.suggestedAction,
      guideline: rule.guideline,
      evidence,
    });
  }

  return triggered;
}

/** Merges deterministic rule-based red flags with AI-detected red flags, preserving provenance. */
export function mergeRedFlags(
  ruleFlags: readonly PipelineRedFlag[],
  aiFlags: readonly AiRedFlag[],
): PipelineRedFlag[] {
  const mappedAi: PipelineRedFlag[] = aiFlags.map((flag) => ({
    source: "ai",
    ruleId: null,
    title: flag.title,
    severity: flag.severity,
    population: flag.population,
    reason: flag.reason,
    suggestedAction: flag.suggestedAction,
    guideline: flag.guideline,
    evidence: flag.evidence,
  }));

  return [...ruleFlags, ...mappedAi];
}
