# Unsupported ICD suggestions are flagged, not removed

The evidence verifier removes every unsupported claim from the draft, except ICD suggestions. An unsupported ICD suggestion stays in the draft with the verifier's reason, so the doctor sees the doubt and decides in review. We made this exception because the verifier judges a code's diagnostic specificity, not only its grounding: it rejected A91 (dengue haemorrhagic fever) because a teleconsult can't confirm it without lab results. When the coder had proposed only that code, the doctor got no ICD suggestions at all (#38). A wrong code is caught at review, since every ICD suggestion needs a review action before sign-off. An empty list is not caught, and it looks like Rekam found nothing.

To make a single doubtful code less likely, the ICD coder also returns ranked alternatives when more than one candidate fits, for example A91 and A90 for the same dengue picture.

## Considered options

- **Keep removing, and make the verifier check only grounding for ICD claims** (a prompt change). Rejected as the only fix: it depends on model behaviour, so an empty list would still be possible.
- **Exclude ICD suggestions from verification.** Rejected: the doctor would lose the verifier's reason, which is useful at review.

## Consequences

- A draft can contain ICD suggestions marked unsupported. The ICD panel must show that mark and its reason.
- The eval graders count a flagged ICD suggestion as a hit for top-1 and top-3, because the doctor sees it.
