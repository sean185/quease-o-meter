# v100 acceptance cases

[Package register](work-packages.md) · [Design gates](roadmap.md)

All cases start **untested for v100**. Use synthetic fixtures. Record revision, platform, expected versus actual, result and remaining uncertainty per case. A passing mockup check does not count as an app pass.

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

## Release evidence

Run `node --test tests/*.mjs`, Python discovery and the repository pre-commit gate from [AGENTS.md](../../AGENTS.md). Check keyboard focus, 44 px touch targets and WCAG AA contrast. Exercise Chrome on Android and Safari on iPhone where available. Mark untested devices explicitly. Confirm actual phone mount and sensor behaviour separately. Neither fixture parity nor a small pilot establishes symptom prediction.
