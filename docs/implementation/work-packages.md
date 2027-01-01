# v100 work packages

[Order, gates and handoff](roadmap.md) · [Acceptance cases](acceptance-tests.md)

**Ready** covers only the stated scope. **Waiting** lists prerequisites. Paths below are proposed under `pwa/` unless qualified. Each implementer owns a separate `tests/test_wpNN.mjs` if needed. Do not edit shared files concurrently. A named existing function is an integration point, not permission to rewrite the module.

| ID | Owner | State | Requires | Deliverable | Cases |
|---|---|---|---|---|---|
| WP01 | Smaller | Waiting | A | `experience.js` · preferences | T01 |
| WP02 | Smaller | Waiting | A, 01, 03 | `setup-view.js` · first run | T02 |
| WP03 | Smaller | Ready | — | Audit vehicle fallbacks and produce migration fixtures | T02 |
| WP04 | Smaller | Waiting | A, 01 | `visibility.js` · detail rules | T03 |
| WP05 | Smaller | Waiting | A, 01 | `motion-view.js` · optional investigation | T03, T04 |
| WP06 | Smaller | Waiting | C, 01 | `comfort-feedback.js` · voluntary rating | T04 |
| WP07 | Reviewer | Waiting | E, 04–06, 08, 09 | `journey-summary.js` · journey experience | T04–T06 |
| WP08 | Reviewer | Ready | — | Trip evidence audit and pure adapter tests | T05 |
| WP09 | Smaller | Waiting | B | `routes.js` · navigation mapping | T06 |
| WP10 | Reviewer | Waiting | D | `vehicle-card.js` · Garage composition | T07 |
| WP11 | Smaller | Waiting | 10, 12 | `vehicle-png.js` · local export | T07, T08 |
| WP12 | Smaller | Ready | — | `share-fields.js` · allowlist and adversarial tests | T08 |
| WP13 | Smaller | Ready | — | Synthetic upgrade fixtures and browser scenarios | T01–T09 |
| WP14 | Reviewer | Waiting | 01–13 | Integrate, audit and release | T01–T09 |

## Package boundaries

- **WP01** — Reuse `getPref/savePref` in storage.js. Resolve a versioned `{detail, motionFocus, onboardingComplete}` without destructive writes. Detect existing settings, Garage changes or journeys before sample/default creation. Handle corrupt values and preserve explicit false. Keep the existing experimental key separate.
- **WP02** — Collect a vehicle label or allow skip, placement, explicit mount confirmation and sensor consent. Preserve bus/train entry and microphone off. Return to setup after denial with clear remaining capabilities. Never trigger sensors on page load.
- **WP03** — Inventory all M6 fallbacks including initial rendering, Garage normalisation, review, save, imports and samples. Return a patch plan distinguishing sample from real cars and unknown from manually named M6. Evaluate separate brand/model fields and stable local car_id links. Today pooling uses vehicle_name. Keep legacy labels intact, never guess word boundaries and require confirmation for ambiguous matches. Test multiword names, same-model cars, renames and imports. Field changes await approval. After review the coordinator wires a neutral fallback without rewriting existing records.
- **WP04** — Return section visibility from detail, motion focus and transport. Preserve score explanations and confidence in Casual. Advanced reveals technical views. Do not fork capture or move records.
- **WP05** — Scope optional UI to motion exposure, subjective HUD tags, recall and relevant Lab views. Honour existing skip, saved responses and sensor safety controls. Never reset prior tags or change LiveMeter.
- **WP06** — Store a nullable ordinal response with reporter separately from symptom fields. Define version, edit and clear semantics and local readback. Keep new fields out of all exports unless explicitly authorised. Coordinate deletion with the existing journey lifecycle.
- **WP07** — Consume WP08 in `openReview`. Reuse existing timeline seek and map. Generate summaries from observable events only. Keep ratings blind, prevent stale async results and provide an unavailable state.
- **WP08** — Trace journey versus Garage fingerprint inputs, sample rates, handling, version and mount gates. Build `trip-evidence.js` only for supported measures using existing code. Return per attribute `{id, score|null, reason, coverage, units, source}`. Never fill gaps from pooled cards or invent thresholds. Escalate any proposed estimator change.
- **WP09** — Map old view IDs, persisted view and browser back stack to approved routes. Expose vehicle-specific Garage entry without mutating the active recording car. Keep one navigation model on desktop and mobile.
- **WP10** — Consume `computeVehicleStatCard` output by stat ID in `paintGarageStatCard`. Keep partial status, detail actions and coverage. Return a common display model for screen and preview. Never derive a new score in the renderer.
- **WP11** — Accept only WP12's projection. Render a portrait PNG locally from safe text and illustration. Preview before share, handle cancellation and offer download if unsupported. Keep single-ride sharing separate.
- **WP12** — Construct a new object from permitted fields. Exclude nested unknown fields. Treat free text, filenames and photos as sensitive. Default to a generic name and illustration. Design an explicit review step for optional identity fields. No network calls.
- **WP13** — Prepare reusable synthetic clean, returning, partial, previous-version and offline cases under `tests/`. Baseline v99 behaviour first. Distinguish automated assertions from manual browser checks. No dumps or identifiers.
- **WP14** — Merge in dependency order, wire shared surfaces, refresh caches and verify offline assets. Record case results and launch blockers. Reconcile documentation, score parity and privacy before publishing. Keep a rollback build with a fresh cache version and compatible stored data.
