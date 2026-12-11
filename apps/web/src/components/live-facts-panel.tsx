import { EvidenceChips } from "@/components/evidence-chips.tsx";
import { Badge } from "@/components/ui/badge.tsx";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card.tsx";
import type { EvidenceRef, FactExtractionOutput } from "@/lib/types.ts";

interface LiveFactsPanelProps {
  facts: FactExtractionOutput | null;
  activeRange: EvidenceRef | null;
  onSelectEvidence: (range: EvidenceRef) => void;
}

const CATEGORY_LABELS: Record<string, string> = {
  symptom: "Gejala",
  onset: "Onset",
  duration: "Durasi",
  severity: "Derajat",
  allergy: "Alergi",
  medication: "Obat",
  history: "Riwayat",
  vital: "Tanda vital",
  other: "Lainnya",
};

function formatPatientMeta(patient: FactExtractionOutput["patient"]): string[] {
  const items: string[] = [];
  if (patient.ageYears !== null) items.push(`${patient.ageYears} thn`);
  else if (patient.ageMonths !== null) items.push(`${patient.ageMonths} bln`);
  if (patient.sex === "female") items.push("Perempuan");
  else if (patient.sex === "male") items.push("Laki-laki");
  if (patient.isPregnant) {
    items.push(
      patient.gestationalWeeks !== null ? `Hamil ${patient.gestationalWeeks} mgg` : "Hamil",
    );
  }
  return items;
}

function formatVitals(vitals: FactExtractionOutput["vitals"]): { label: string; value: string }[] {
  const rows: { label: string; value: string }[] = [];
  if (vitals.tempC !== null) rows.push({ label: "Suhu", value: `${vitals.tempC}°C` });
  if (vitals.bpSystolic !== null && vitals.bpDiastolic !== null) {
    rows.push({ label: "TD", value: `${vitals.bpSystolic}/${vitals.bpDiastolic} mmHg` });
  }
  if (vitals.heartRate !== null) rows.push({ label: "Nadi", value: `${vitals.heartRate}/mnt` });
  if (vitals.respiratoryRate !== null) {
    rows.push({ label: "RR", value: `${vitals.respiratoryRate}/mnt` });
  }
  if (vitals.spo2 !== null) rows.push({ label: "SpO₂", value: `${vitals.spo2}%` });
  if (vitals.weightKg !== null) rows.push({ label: "BB", value: `${vitals.weightKg} kg` });
  return rows;
}

export function LiveFactsPanel({ facts, activeRange, onSelectEvidence }: LiveFactsPanelProps) {
  if (!facts) {
    return (
      <div className="flex min-h-48 flex-col items-center justify-center rounded-md border border-dashed p-6 text-center">
        <p className="text-sm font-medium text-foreground">Belum ada fakta klinis</p>
        <p className="mt-1 max-w-xs text-xs text-muted-foreground">
          Kirim pesan pasien atau putar ulang kasus demo untuk mengekstrak fakta klinis secara
          langsung.
        </p>
      </div>
    );
  }

  const patientMeta = formatPatientMeta(facts.patient);
  const vitals = formatVitals(facts.vitals);
  const presentFacts = facts.facts.filter((f) => f.status !== "denied");
  const deniedFacts = facts.facts.filter((f) => f.status === "denied");

  return (
    <div className="space-y-4">
      {(patientMeta.length > 0 || vitals.length > 0) && (
        <Card className="py-3 shadow-none">
          <CardContent className="space-y-2.5 px-4 py-0">
            {patientMeta.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-xs font-medium text-muted-foreground">Pasien:</span>
                {patientMeta.map((item) => (
                  <Badge key={item} variant="secondary" className="text-xs font-normal">
                    {item}
                  </Badge>
                ))}
              </div>
            )}
            {vitals.length > 0 && (
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-medium text-muted-foreground">Vital:</span>
                {vitals.map((v) => (
                  <span
                    key={v.label}
                    className="inline-flex items-center gap-1 rounded border bg-muted/50 px-2 py-0.5 text-xs"
                  >
                    <span className="text-muted-foreground">{v.label}</span>
                    <span className="font-mono font-medium tabular-nums text-foreground">
                      {v.value}
                    </span>
                  </span>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      )}

      <Card className="py-3 shadow-none">
        <CardHeader className="px-4 py-0 pb-2">
          <CardTitle className="flex items-center justify-between text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            <span>Temuan klinis</span>
            <span className="font-mono font-normal">{presentFacts.length}</span>
          </CardTitle>
        </CardHeader>
        <CardContent className="px-4 py-0">
          {presentFacts.length === 0 ? (
            <p className="text-xs text-muted-foreground">Belum ada temuan aktif.</p>
          ) : (
            <ul className="divide-y">
              {presentFacts.map((fact) => (
                <li
                  key={`${fact.category}-${fact.clinicalTerm}-${fact.details ?? ""}`}
                  className="flex items-start justify-between gap-3 py-2 first:pt-0 last:pb-0"
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Badge variant="outline" className="h-5 px-1.5 text-[10px] font-normal">
                        {CATEGORY_LABELS[fact.category] ?? fact.category}
                      </Badge>
                      <span className="text-sm font-medium text-foreground">
                        {fact.clinicalTerm}
                      </span>
                      {fact.status === "uncertain" && (
                        <Badge variant="secondary" className="h-5 px-1.5 text-[10px]">
                          Belum pasti
                        </Badge>
                      )}
                    </div>
                    {fact.details && (
                      <p className="text-xs text-muted-foreground">{fact.details}</p>
                    )}
                  </div>
                  <EvidenceChips
                    evidence={fact.evidence}
                    activeRange={activeRange}
                    onSelect={onSelectEvidence}
                    className="shrink-0 pt-0.5"
                  />
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      {deniedFacts.length > 0 && (
        <Card className="py-3 shadow-none">
          <CardHeader className="px-4 py-0 pb-2">
            <CardTitle className="flex items-center justify-between text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              <span>Negatif bermakna</span>
              <span className="font-mono font-normal">{deniedFacts.length}</span>
            </CardTitle>
          </CardHeader>
          <CardContent className="px-4 py-0">
            <ul className="space-y-1.5">
              {deniedFacts.map((fact) => (
                <li
                  key={`denied-${fact.clinicalTerm}-${fact.details ?? ""}`}
                  className="flex items-center justify-between gap-2 text-xs"
                >
                  <span className="text-muted-foreground">
                    Tidak ada <span className="text-foreground">{fact.clinicalTerm}</span>
                    {fact.details ? ` (${fact.details})` : ""}
                  </span>
                  <EvidenceChips
                    evidence={fact.evidence}
                    activeRange={activeRange}
                    onSelect={onSelectEvidence}
                  />
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
