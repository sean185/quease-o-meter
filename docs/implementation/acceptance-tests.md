# v100 acceptance cases

[Package register](work-packages.md) · [Design gates](roadmap.md)

See [local results](#local-results) for partial verification. Use synthetic fixtures. Record revision, platform, expected versus actual, result and remaining uncertainty per case. A passing mockup check does not count as an app pass.

| ID | Exercise | Expected outcome |
|---|---|---|
| T01 | Fresh storage, real v99-shaped preferences with no trips, sample-only install, existing journeys, damaged preference value. Upgrade and reload twice. | Apply approved defaults once. Preserve vehicle, settings, raw history, archives, false toggles and existing experimental choice. No duplicate records. |
| T02 | Start unconfigured, skip naming, explicitly enter M6, change car, import unnamed ride, use train, deny GPS and decline mount confirmation. | No implicit M6 outside samples. Real M6 survives. Explain missing evidence. No fabricated GPS, rigid eligibility or microphone consent. |
| T03 | Replay one fixture across all eight combinations of detail, motion focus and experimental switch. | Same permitted raw streams, live parameters and numeric scores. Only approved presentation changes. No hidden data loss. |
| T04 | Skip, rate, edit and clear. Try good comfort with queasiness and poor comfort without symptoms. Reopen and delete. | No scores before first answer or skip. Missing stays unknown. Fields remain independent, persisted locally and removed on deletion. No driver interaction required while moving. |
| T05 | Review full, no-bend, loose, missing GPS, archived legacy, interrupted and bus rides. Open two trips rapidly. | Each value traces to that trip and eligible data. Gaps are explained. No previous result flashes, pooled fallback, false zero, driver blame or symptom prediction. Event jump seeks the correct time. Approximate symptom onset links to preceding motion with uncertainty and gaps visible. No symptoms are assumed when skipped. |
| T06 | Open a second car via Journey Review and return. Follow old Segments link, restore saved view, try browser Back and keyboard. | Correct pooled car, original playhead and recording vehicle preserved. Exactly one navigation surface. Old tools remain reachable. |
| T07 | Compare complete, partial, pending, incompatible and one-ride cards with long names. Switch rapidly. Check 320/390 px and desktop, light/dark. | Labels and aligned bars fit. No false class, stale identity or winner. One ride stays provisional. Approved synthetic complete example 68/65/60 yields 65. Existing missing-score renormalisation passes. |
| T08 | Seed canary names, registration-like text, EXIF, timestamps, route, local notes and nested unknown fields. Inspect preview, filename, PNG pixels, metadata and network. Cancel and retry offline. | Only reviewed fields leave via explicit share or download. No inferred upload. Photo omitted by default. No location or passenger information. |
| T09 | Upgrade from cached v99 during a simulated recording, then finish, update, reload offline, test clean install and rollback. | No mid-ride reload. Consistent assets, worker and cache. Old records readable. Version dialog, review, Garage and sharing work offline. |

## Journey Review and Lab migration

Local trial checks for [P13](../decisions.md#p13), [P14](../decisions.md#p14), and [P15](../decisions.md#p15) in `v100-dev23`.

- [x] Stop a recording or reopen it from Journeys. Inspect its highlights, timeline and detailed measurements without selecting the journey again.
- [x] Make the distribution, vibration bands, spectrogram, noise by speed and optional sensitivity replay available in Review. Remove duplicate single-journey panels from Lab once coverage is verified.
- [x] Open Lab directly to cross-journey tools. Check matched road segments and passenger history with motion focus enabled. Explain missing comparable evidence when there are too few suitable journeys.
- [x] Keep reported symptoms distinct from measured motion. Treat unrated trips as unknown and avoid causal claims from comparisons.
- [x] Open methodology from a score and return to the same journey. Verify mobile chart legibility, offline access and existing segment links.

## Local results

Lab checks cover missing Q readings, band boundaries, keyboard inspection of the sample distribution in Review, opening the vibration explorer in place, contextual methodology return, and navigating to Compare and road segments from Lab. Check phone-width layouts in both themes and confirm the reference curve stays under How it works.

**v100-dev23 · Windows desktop Chrome 159 · synthetic data**. Run `python -B tests/browser_upgrade.py` and `python -B tests/browser_beta.py` from the repository root with Chrome and Playwright installed. Both use disposable browser profiles and loopback. The upgrade test requires v99 commit `c0c108f`. The dev23 serial Node rerun passed 49 tests, including the timing check that missed its budget on earlier runs. Python discovery passed 11. The table below records earlier browser checks. Repeat both browser suites before release.

| Cases | Verified locally | Still open |
|---|---|---|
| T01, T09 | Clean, sample-only and settings-only defaults, stored false values, archive and raw chunk retention, blocked update during a simulated ride, two offline reloads and fresh-cache v99 rollback passed. | Installed mobile PWAs and rollback with newly edited beta records. |
| T02, T03 | Persistent tips switch, Lab topic links and sample feedback correction. Neutral empty Garage, multiword model, duplicate labels, stable links, unchecked mount and mic, eight visibility combinations in pure tests. | Actual permissions, interrupted capture and matched raw sensor replay across modes. |
| T04, T05 | Blind simulator feedback, independent comfort and symptom readback, clearing comfort, export omission, archived ride evidence, replay before recalled timing, missing windows and loose mount cases. | Rapid review changes, physical motion and timing validation. |
| T06, T07 | Rides lineup and expandable transit histories, bus details and post-ride editing, separate Bus and MRT defaults after reload, earlier models and blank start, quick add, picker, Test Car isolation, remembered tab and vehicle, car-specific recent journeys, Segments under Lab, linked second car, preserved recording car and playhead, provisional one-ride card. No horizontal page overflow at 320, 390 and 1280 px. | Full keyboard and contrast audit, very long names, device navigation and rapid car changes. |
| T08 | Allowlist, malicious nested text, preview cancellation and offline PNG download with generic filename passed. | Mobile native share and independent image inspection. No external send attempted. |

### Measurement and migration audit

- **WP03** — Removed M6 fallbacks in initial labels, Garage normalization, setup, review selector, recording save, profile save and import. Samples stay separate. Existing labels remain intact because the former default cannot be distinguished from a chosen M6. Imports discard foreign car IDs. Same-name ambiguity requires explicit selection. Local IDs survive renames. Legacy unlinked labels can need retagging after a rename.
- **WP08** — Review uses the native or resampled trip fingerprint from the worker or main-thread fallback. A saved compatible trip fingerprint takes precedence over its 40 Hz archive alternative. Garage recomputes at 40 Hz or uses compatible archives for up to 20 matched rides. Small differences between the two surfaces are possible. Both use version 2 and the existing formulas. Candidate bends and sample counts differ. Missing moving bands never borrow pooled values.
- **Limits** — Legacy mount flags can have been preselected. New recordings require explicit confirmation for vehicle eligibility. Handheld, unconfirmed, interrupted and simulator recordings cannot qualify for the new vehicle card. Handling trims events separately from spectral buzz exclusion. Phone movement can still affect estimates. No symptom prediction or new clinical validation.

## Motion replay

P17 · v100-dev25 local checks. Run the Node replay tests and the family and upgrade browser suites.

- Use the bundled sample to check default rear marker, seat and driver side, camera presets, quarter and half speed, shared time, event jumps, nine-second looping, channel isolation and Z mixer. Check archived rides retain the ordinary timeline.
- Check gyro ordering by source, gravity and gyro gaps, filtered speed fixes, independent heading estimates and reconstruction of the full vertical signal. Exercise offline playback and the worker fallback.
- Pending physical checks include real iOS and Android phone orientations, long-ride memory and animation performance. A simulated marker never establishes a passenger's actual movement or symptoms.

## Journey discovery

Checks for [P16](../decisions.md#p16). See local P22 evidence below. Unchecked rows still have outstanding requirements.

- [x] Compare two synthetic rides with the same 80% calm share. Give one a mild remainder and the other two pronounced peaks. Only the latter highlights the peaks. Replay lands before each event and works without GPS.
- [ ] Replay the same manoeuvre with and without confirmed alignment and driver context. Without alignment, omit direction. Without a driver label, omit intent. Clear the label, reload offline and verify unchanged scores and no context in default exports.
- [ ] Test a calm Q distribution with high vertical vibration, model buildup without frequency evidence, missing readings, archived data, a loose phone and unavailable event detection. Reject unsupported claims of steady axes, sway, causes or absent events.
- [ ] With motion focus on, test a reported time, uncertain interval and insufficient preceding coverage. Show the report separately and never infer causation. Turn focus off and check no symptom interpretation remains.
- [ ] Confirm blind feedback on completion, compact editing on revisit, the same finding in Casual and Advanced, accessible evidence with tips off and correct return from replay.
- [ ] Record comprehension outcomes against the proposed five-person test in the PRD. Keep device and measurement validation separate.

## Release evidence

Run `node --test tests/*.mjs`, Python discovery and the repository pre-commit gate from [AGENTS.md](../../AGENTS.md). Check keyboard focus, 44 px touch targets and WCAG AA contrast. Exercise Chrome on Android and Safari on iPhone where available. Mark untested devices explicitly. Confirm actual phone mount and sensor behaviour separately. Neither fixture parity nor a small pilot establishes symptom prediction.


### Review navigation

P18 · v100-dev26 local trial. Select an event and verify the same time in landscape and 3D replay. Rotate back to restore the inline timeline. Confirm manual expansion remains available, Analysis exposes the charts, archived trips retain event navigation and feedback-first hides all three controls.

P19 · v100-dev27 local trial. Confirm dotted lines follow visible cards during swipes and landscape expansion. Check that changing between Route, 3D replay and Analysis leaves the timeline visible. Verify the header menu groups share, export, archive and delete and closing it clears pending delete confirmation.

P20 · v100-dev28 local trial. Verify editable identity above the verdict, optional rating dialog, blind post-recording prompt and independent feedback clearing. On the sample, jump from the horizontal change to playback and from Calm to the focused distribution. Confirm Options opens fullscreen, Route and 3D replay share the same timeline, and the whole-ride charts remain accessible in either view.

P21 · v100-dev31 local trial. Check the sample’s tentative body-float description, the six analysis icons and the replay jump. Test missing ratios, insufficient coverage, unconfirmed mounts, archive selection and fallback labels. Distinguishing Q readings in these tests does not validate detection of separate motion episodes.


P22–23 · v100-dev33 local checks. Node fixtures cover matched calm shares, evidence exclusions, time comparisons, passenger intervals, missing readings, sharing independence and crop geometry. Chrome exercises an offline synthetic two-peak journey without GPS, three-second lead-in, stepping and summary return. Photo checks cover both preview outputs, saved framing after reload, reset and cancel. The recording icon remains beside the dynamic label. See the [audit](../experiments/pwa-capture.md#p16-journey-discovery-replay). Actual phone interaction, driver context and comprehension remain unverified.
