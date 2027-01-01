# v100 family beta

[Product intent](../product.md) · [Package register](work-packages.md) · [Acceptance cases](acceptance-tests.md)

**Baseline** — v99 (`c0c108f`), product register `3188fe1`. Work on local `develop`. Only a reviewed integration goes to `main`, which deploys [GitHub Pages](../../.github/workflows/pages.yml). Keep all branches local. No push, remote PR, main merge or deployment until the owner reviews the candidate and explicitly approves publication. See [P06](../decisions.md#p06). This plan adds no live functionality.

## Decisions and review

[P04](../decisions.md#p04) authorises staged development and review. Use these as working defaults for estimates and prototypes. Confirm user-facing choices before wiring them into the release.

| Review | Proposed behaviour | Blocks |
|---|---|---|
| A · Experience | Casual for a clean install. Preserve full detail and current sickness visibility on existing installs. Motion sickness is independently selectable, initially off for new users. Experimental mode remains independent. | 01, 02, 04, 05 |
| B · Navigation | Record, Journeys, Garage, Lab, Settings. Move Segments into Lab with its old links working. Retain the Garage shortcut on Record. | 09 |
| C · Feedback | Optional five-point comfort response, distinct from symptom recall. One reporter per journey for this release. | 06 |
| D · Vehicle | Review a restrained revision of the initial game-inspired concept, evidence treatment and safe sharing preview below. | 10, 11 |
| E · Journey | Approve the summary, missing evidence states and link to the pooled card below. | 07 |

Approval of a screen does not approve a new scoring formula. Record choices in the [product spec](../product.md) and [decision register](../decisions.md) before closing gates. Keep v99 navigation rules in force until B is settled.

## Screen contracts for review

### Garage and vehicle card

1. Keep imagery secondary to the measurements. Switch vehicles by display name. Update identity, illustration or local photo, eligible count, evidence label and scores together. Never show the previous vehicle while loading. Keep the layout stable across cars.
2. Show the pooled Overall score with qualification in the same view. Align three equal-length 0–100 tracks. Tap an attribute for what it feels like, how measured and sample coverage. Keep stationary measures in details. Suppress comparisons across incompatible evidence.
3. Preview the same attributes as a chat-sized portrait. Use an illustration by default. Omit the active loadout when scores pool multiple configurations. The share preview needs a separate confirm action. No competitive ranking from preliminary evidence.

**Review fixtures** — The [recorded replay](../experiments/pwa-capture.md) gives M6 65 (68/65/60, eight rides) and Sealion 7 69 (70/76/59, one ride). Demonstrate the trade-off and evidence difference without claiming a model winner. Also show a partial card.

### Journey Review

1. Offer blind comfort feedback and optional symptom recall before showing results. Allow skip. For an existing rated journey open the review directly.
2. Lead with duration and a plain observation based on recorded events. When symptom timing is available, offer an immediate jump to the preceding stretch, mark approximate timing and disclose missing samples. Keep the general review useful when feedback is skipped. Tap a timestamp to jump to the existing playback. Keep another passenger's symptoms and driver judgements out of generated copy.
3. Show the three attributes for this trip only. For each, disclose evidence or a reason data is absent. Advanced exposes physical units, processing and gaps. Keep the same underlying recording in both views.
4. A separate action opens the correct car's pooled profile. Return to the same ride and playback position. Hide this action for public transport. A new overall trip score is out of scope.

## Work order

- **Start now** — WP03 audit, WP08 measurement feasibility, WP12 privacy contract and WP13 baseline fixtures can proceed independently. Review A–E alongside them.
- **Foundation** — WP01 → WP02. WP04, WP05 and WP06 consume the preferences contract. WP09 can build its route mapping separately.
- **Screen integration** — WP10 → WP11 with WP12. WP07 follows WP08 and experience controls. WP13 runs throughout. Integrate the two screens with WP09.
- **Release** — WP14 reviews both paths and the upgrade before a single v100 release. Keep longitudinal analysis, community uploads, public leaderboards and modification attribution outside v100.

## Delegation rules

Assign one branch per package from the same reviewed develop revision. Use isolated worktrees for concurrent writers. The coordinator owns the register, merges, shared wiring in `pwa/app.js`, `index.html`, `styles.css`, `sw.js`, worker URLs and shared tests. Package authors return integration instructions and scoped modules/tests. Serialize changes to shared files. Follow the service-worker bump rule on each PWA change, using unique development suffixes before final v100. Include new offline assets in the core cache.

**Handoff template** — Implement WP__ at revision __. Read its dependencies, decision gates and cases. Edit only assigned paths. Return changed files, integration points, test commands and outcomes, evidence gaps and unresolved decisions. No deployment or unapproved formula changes. When blocked, deliver independent tests or audit results and flag the exact missing decision.

Use a smaller model for bounded work and a reviewer for ambiguous UX, scoring and release decisions. Move one register row through Ready → In progress → Review → Done with an evidence link or commit. Waiting rows first need their listed dependencies and gates. Never infer approval from elapsed time.
