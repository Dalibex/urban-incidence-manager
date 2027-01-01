# 📐 Design Documents

What a design document is, how the team accepts it, and the index of the design documents of
UrbanPulse.

> [!NOTE]
> For the client (the lecturers), the team and agents. A design document proposes; the decisions it
> leads to are recorded in the [ADRs](../adr/), and what is built is in
> [Architecture](../architecture.md).

## 📑 Contents

- **[What a design document is](#-what-a-design-document-is)**: what it is for, and how it differs from an ADR.
- **[Status](#-status)**: the status of a design document and what moves it from one to the next.
- **[How a design is accepted](#-how-a-design-is-accepted)**: the team's decision, and the two reviewers who accept it.
- **[How to write one](#-how-to-write-one)**: the template, the number and the issue.
- **[Index](#-index)**: every design document and its status.

## 💡 What a design document is

The final delivery asks that every design proposal is written in a design document. Two reviewers
of the team accept it before it is built. A design document (DD) reasons about one change: the problem,
the requirements and drivers behind it, at least two alternatives compared, the proposed design,
its risks and how it will be verified.

It is not an ADR. The design document comes first: it compares and proposes, and the team
reviews it. Once it is accepted, each decision it takes is recorded in its own ADR in
[`docs/adr/`](../adr/). Each ADR names the design document it comes from, in its
*Design document* line. Which ADRs a design document leads to, or replaces, is not known while it
is written, so it links them (the *Links* row, section 8 and section 12) once they exist. A DD can
lead to several ADRs, or to none if it decides nothing costly to change.

## 🔄 Status

The status is the first row of the table at the top of each document; *Planned* only appears in
the [index](#-index).

| Status | Meaning | Moves on when |
| --- | --- | --- |
| Planned | It has its issue; the document is not written yet. | Its pull request adds the document: Draft. |
| Draft | Being written and discussed in the team; nothing in it is a decision. | The team agrees on the proposal and its pull request is merged: In review. |
| In review | Complete, waiting for the two reviewers. | They give their result: Accepted or Rejected, or Draft again if they ask for changes. |
| Accepted | Two reviewers of the team accepted it; its ADRs can be accepted and the change built. | A later DD replaces it: Superseded. |
| Superseded | Replaced by another DD, which it names. | Final. |
| Rejected | The team did not accept it; kept for its reasoning. | Final. |

## ✅ How a design is accepted

1. The team discusses the proposal and agrees on it. Who takes part is the team's choice.
2. Its pull request sets the status *In review*. Two reviewers of the team check that the document is
   complete, that its parts agree with each other, and that they accept the design.
3. Section 12, *Review and result*, records who reviewed it, the date and the result, in the same pull
   request:
   - Accepted or rejected: the status changes to *Accepted* or *Rejected*.
   - Changes asked: the status goes back to *Draft* until they are made.
4. Once it is built, section 12 also records what changed from the design and why.

The client (the lecturers) can be asked at any point. Its answers are recorded in section 11 or 12,
and a change to something agreed with the client says why.

Do not mark a document *Accepted*, nor build what it proposes, without the two reviewers.

## 📝 How to write one

1. Copy [`TEMPLATE.md`](TEMPLATE.md), the course's template, to `DD-NNN-short-title.md` with the
   next free number, and add its row to the [index](#-index).
2. Follow every section that applies to the change, but not every detail: what matters is the
   reasoning, the problems of each requirement and their possible solutions.
   - Write only what is expensive to get wrong. What can be fixed in a few hours stays out.
   - Write each decision once, whole, in section 6: options, choice and price. The other sections link
     to it.
   - Leave to the OpenAPI contract, the code and the ADRs what they already say.
3. Tell verified facts, with their source (code, ADR, measurement), apart from proposals and open
   questions.
4. Each document has its `[Docs]` issue, which the pull request of the document closes.

## 📚 Index

| DD | Title | Status | Issue |
| --- | --- | --- | --- |
| DD-001 | [From the modular monolith to the context and audit services](DD-001-context-and-audit-services.md) | Draft | #504 |

The pull request that adds a document links its title to the file and sets its status.
