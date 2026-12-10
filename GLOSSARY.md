# Rekam

A copilot for Indonesian teleconsult doctors. It turns a text-chat consult into a reviewed, signed clinical note with ICD-10 codes and red-flag alerts. Every AI claim links back to the chat lines that support it.

## Language

### Consult

**Consult**:
One text-chat conversation between a doctor and a patient, from first message to sign-off.
_Avoid_: Consultation, session, encounter (Encounter is the FHIR resource it exports to)

**Doctor**:
The clinician who runs the consult, reviews the AI output and signs off. The seeded demo doctor is "dr. Demo".
_Avoid_: User, clinician, physician

**Visitor**:
Someone trying the public demo or judging the project, such as a hiring manager or an integrator. A visitor never reviews or signs notes.
_Avoid_: Reviewer (review is something the doctor does), user, tester

**Transcript**:
The ordered, numbered messages of a consult, each labeled with its role (patient or doctor).
_Avoid_: Chat log, conversation history

**Message**:
One numbered line of a transcript. Its index is what evidence references point at.
_Avoid_: Turn, utterance

**Seeded case**:
A synthetic consult stored in the demo so a visitor can replay it without setting anything up.
_Avoid_: Demo consult, sample

### Clinical output

**Fact**:
One structured clinical finding taken from the transcript, such as a symptom, onset, allergy or vital sign, with its evidence references.
_Avoid_: Finding, entity, extraction

**Pertinent negative**:
A fact recording something the patient denies, such as "tidak batuk" ("no cough").
_Avoid_: Negative finding, denial

**Evidence reference**:
An inclusive range of message indices in the transcript that supports a claim.
_Avoid_: Citation, source, link

**Claim**:
Any single statement in the AI output that must be backed by evidence: a fact, a SOAP sentence, an ICD suggestion or an AI-detected red flag.
_Avoid_: Assertion, statement

**Unsupported claim**:
A claim whose evidence references are missing, out of range, or don't support it. An unsupported ICD suggestion is flagged and kept for the doctor to review; any other unsupported claim is removed.
_Avoid_: Hallucination

**Red flag**:
A danger sign in the consult that may need in-person or emergency care. It is either rule-based or AI-detected.
_Avoid_: Alert (that's the UI element showing a red flag), warning, danger sign

**Red-flag rule**:
A deterministic, versioned condition over facts that raises a rule-based red flag. It names the population it applies to and its source guideline.
_Avoid_: Heuristic, check

**SOAP note**:
The clinical note in Subjective, Objective, Assessment and Plan sections.
_Avoid_: Summary, report

**ICD suggestion**:
One of the top-3 ranked ICD-10 codes proposed for a consult, with a reason and evidence.
_Avoid_: Diagnosis, prediction

**Candidate set**:
The ICD-10 codes returned by retrieval for a consult. An ICD suggestion must come from it.
_Avoid_: Shortlist, options

**FKTP diagnosis list**:
The 144 diagnoses BPJS primary-care doctors must handle, mapped to ICD-10. It is the only scope ICD suggestions can come from.
_Avoid_: ICD list, code list

### Review

**Draft**:
The AI-generated note and codes before the doctor has finished reviewing them.
_Avoid_: Suggestion, output

**Review action**:
The doctor's accept, edit, reject or dismiss decision on one SOAP section, ICD suggestion or red flag.
_Avoid_: Feedback, correction

**Sign-off**:
The doctor's final approval that turns a fully reviewed draft into a read-only, timestamped signed note.
_Avoid_: Approval, finalize, submit

**Signed note**:
A note after sign-off. It can't be changed, and only a signed note can be exported to FHIR.
_Avoid_: Final note, record

**Medication check**:
An optional review of the medications the doctor writes, covering allergies, interactions and paediatric dosing. Rekam never proposes medications itself.
_Avoid_: Prescription suggestion, drug recommendation

### Pipeline

**Pipeline**:
The fixed sequence of AI stages that turns a transcript into clinical output. The order is set in code, not by a model, so it is not an agent.
_Avoid_: Agent, chain, workflow

**Stage**:
One step of the pipeline with its own prompt and model: fact extraction, SOAP writer, ICD coder, red-flag detector or evidence verifier.
_Avoid_: Step, node, task

**Mode**:
Which pipeline variant runs.
_Avoid_: Profile, type

**Live mode**:
The cheap, fast pipeline that runs after every patient message: fact extraction and red-flag check only.
_Avoid_: Realtime, streaming mode

**Final mode**:
The on-demand pipeline, run on a stronger model, that produces the SOAP note, ICD suggestions and verification report.
_Avoid_: Full mode, generate mode

**Pipeline run**:
One execution of the pipeline in one mode for one consult. It is recorded as one trace.
_Avoid_: Job, invocation

**Analysis run**:
The stored record of a pipeline run: its mode, models, prompt versions, trace and output.
_Avoid_: Result, execution

**Model config**:
The choice of model for each stage within a mode.
_Avoid_: Model settings, LLM config

**Prompt version**:
The `name@vN` id of a versioned prompt. It is recorded on every trace, analysis run, note and eval run.
_Avoid_: Prompt revision, template version

### Observability and evals

**Trace**:
The Langfuse record of one pipeline run, with one span per stage and per tool call.
_Avoid_: Log, run log

**Score**:
A quality signal attached to a trace, either from a doctor's review action or from an eval grader.
_Avoid_: Metric, rating

**Environment**:
The Langfuse label that separates traffic by source: development, eval, smoke or production.
_Avoid_: Stage (that word means a pipeline stage), deployment

**Case card**:
A synthetic consult scenario with known answers (diagnosis, ICD code, red flags, key facts) used as eval ground truth.
_Avoid_: Test case, fixture, sample

**Eval split**:
The fixed division of case cards into dev (for tuning) and test (for reported numbers). Dev is the tuning and golden case cards; test is the benchmark case cards.
_Avoid_: Fold, partition

**Hard case**:
A case card built to probe a likely failure, such as heavy slang, a minimized emergency, two problems, off-topic chatter or prompt injection.
_Avoid_: Edge case, adversarial case
