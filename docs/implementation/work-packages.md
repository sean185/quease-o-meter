# v100 work packages

[Order, gates and handoff](roadmap.md) · [Acceptance cases](acceptance-tests.md)

Local v100 uses a single coordinated integration on develop. P07 approves A–E locally. **Review** means the code is available to try. It does not certify a passing device test. See [results](acceptance-tests.md#local-results). The original package boundaries below describe intent. Small helpers were combined to avoid extra modules.

| ID | Owner | State | Requires | Deliverable | Cases |
|---|---|---|---|---|---|
| WP01 | Smaller | Review | A | `experience.js` · preferences | T01 |
| WP02 | Smaller | Review | A, 01, 03 | `app.js` · first run | T02 |
| WP03 | Smaller | Review | — | `vehicle-match.js` · identity and migration fixtures | T02 |
| WP04 | Smaller | Review | A, 01 | `experience.js` · detail rules | T03 |
| WP05 | Smaller | Review | A, 01 | `app.js` · optional investigation | T03, T04 |
| WP06 | Smaller | Review | C, 01 | `experience.js` · voluntary rating | T04 |
| WP07 | Reviewer | Review | E, 04–06, 08, 09 | `journey-summary.js` · journey experience | T04–T06 |
| WP08 | Reviewer | Review | — | `trip-evidence.js` · per-journey measures | T05 |
| WP09 | Smaller | Review | B | `app.js` · navigation mapping | T06 |
| WP10 | Reviewer | Review | D | `app.js` · Garage composition | T07 |
| WP11 | Smaller | Review | 10, 12 | `vehicle-png.js` · local export | T07, T08 |
| WP12 | Smaller | Review | — | `share-fields.js` · allowlist and adversarial tests | T08 |
| WP13 | Smaller | Review | — | Synthetic upgrade fixtures and browser scenarios | T01–T09 |
| WP14 | Reviewer | In progress | 01–13 | Integrate, audit and release | T01–T09 |

## Journey discovery packages

| ID | State | Scope | Evidence |
|---|---|---|---|
| WP15 | Review | Replay and verdict audit | [15 recordings](../experiments/pwa-capture.md#p16-journey-discovery-replay) |
| WP16 | Review | Selection and suppression | discovery.js, test_discovery.mjs |
| WP17 | Review | Runs, sustained motion and outer thirds | discovery.js |
| WP18 | Review | Highlight and neutral shared copy | journey-summary.js |
| WP19 | Review | Linked replay and interval navigation | app.js, browser_beta.py |
| WP20 | Review | Pre-report comparison and coverage | discovery.js, test_discovery.mjs |
| WP21–23 | Proposed | Driver context, vehicle research and learning pilot | [P16](../decisions.md#p16) |

## Package boundaries

- **WP01** — Reuse `getPref/savePref` in storage.js. Resolve a versioned `{detail, motionFocus, onboardingComplete}` without destructive writes. Detect existing settings, Garage changes or journeys before sample/default creation. Handle corrupt values and preserve explicit false. Keep the existing experimental key separate.
- **WP02** — Collect a vehicle label or allow skip, placement, explicit mount confirmation and sensor consent. Preserve bus/train entry and microphone off. Return to setup after denial with clear remaining capabilities. Never trigger sensors on page load.
- **WP03** — Inventory all M6 fallbacks including initial rendering, Garage normalisation, review, save, imports and samples. Return a patch plan distinguishing sample from real cars and unknown from manually named M6. Evaluate separate brand/model fields and stable local car_id links. v99 pooled by vehicle_name. Keep legacy labels intact, never guess word boundaries and require confirmation for ambiguous matches. Test multiword names, same-model cars, renames and imports. P07 approves optional fields. Use a neutral fallback without rewriting existing records.
- **WP04** — Return section visibility from detail, motion focus and transport. Preserve score explanations and confidence in Casual. Advanced reveals technical views. Do not fork capture or move records.
- **WP05** — Scope optional UI to motion exposure, subjective HUD tags, recall and relevant Lab views. Honour existing skip, saved responses and sensor safety controls. Never reset prior tags or change LiveMeter.
- **WP06** — Store a nullable ordinal response with reporter separately from symptom fields. Define version, edit and clear semantics and local readback. Keep new fields out of all exports unless explicitly authorised. Coordinate deletion with the existing journey lifecycle.
- **WP07** — Consume WP08 in `openReview`. Reuse existing timeline seek and map. Generate summaries from observable events only. Keep ratings blind, prevent stale async results and provide an unavailable state.
- **WP08** — Trace journey versus Garage fingerprint inputs, sample rates, handling, version and mount gates. Build `trip-evidence.js` only for supported measures using existing code. Return per attribute `{id, score|null, reason, coverage, units, source}`. Never fill gaps from pooled cards or invent thresholds. Escalate any proposed estimator change.
- **WP09** — Map old view IDs, persisted view and browser back stack to approved routes. Expose vehicle-specific Garage entry without mutating the active recording car. Keep one navigation model on desktop and mobile.
- **WP10** — Consume `computeVehicleStatCard` output by stat ID in `paintGarageStatCard`. Keep partial status, detail actions and coverage. Return a common display model for screen and preview. Never derive a new score in the renderer.
- **WP11** — Accept only WP12's projection. Render a portrait PNG locally from safe text and illustration. Preview before share, handle cancellation and offer download if unsupported. Keep single-ride sharing separate.
- **WP12** — Construct a new object from permitted fields. Exclude nested unknown fields. Treat free text, filenames and photos as sensitive. Default to a generic name and illustration. Omit all optional identity fields in this local beta. No network calls.
- **WP13** — Prepare reusable synthetic clean, returning, partial, previous-version and offline cases under `tests/`. Baseline v99 behaviour first. Distinguish automated assertions from manual browser checks. No dumps or identifiers.
- **WP14** — Merge in dependency order, wire shared surfaces, refresh caches and verify offline assets. Record case results and launch blockers. Reconcile documentation, score parity and privacy before publishing. Keep a rollback build with a fresh cache version and compatible stored data.
