# Quease-o-meter product spec

Start here for what we want and why. [Decision history](decisions.md) records changes. [Measurement requirements](research/metrics.md) and [methodology limits](methodology-and-caveats.md) govern what the data supports.

**Accepted** means the owner chose the direction. **Shipped** means it exists in a named release. **Proposed** means it still needs a decision. A feature can be accepted and only partly shipped. Evidence quality is a separate question.

## Product direction

| Decision | Current intent | Delivery |
|---|---|---|
| [P01](decisions.md#p01) · Comfort first | Help people understand how a journey felt and compare how cars ride. Make motion sickness an optional deeper investigation. | Accepted. v100 offers optional motion focus under P07. |
| [P02](decisions.md#p02) · Vehicle selection | Keep aligned measured attributes as a subtle vehicle-selection cue. [P05](decisions.md#p05) supersedes the earlier game-led treatment. | Accepted. The Garage stat card shipped in v65. Anonymous vehicle PNG sharing shipped in v100. |
| [P03](decisions.md#p03) · Consistent scores | Everyone gets the same standard vehicle scores. Experimental mode is reserved for Longitudinal Smoothness. | Standard scoring shipped in v98. The longitudinal pilot remains offline. |

### Who this serves

- A family reviewing a school run wants to identify unsettled stretches. Passenger reports are optional. An unreported ride says nothing about symptoms.
- A buyer comparing two vehicles wants to see where each feels different and how much evidence supports the comparison.
- An owner testing a modification wants to compare the same car across configurations on comparable roads. A selected loadout alone does not establish which rides contributed to a pooled score.
- An enthusiast wants a card worth sharing without giving away a journey. Contributing data is a separate choice.

Keep three questions distinct. **Journey** describes motion recorded on one trip. **Vehicle** pools eligible recordings. **Passenger** describes what someone reported. Never substitute a pooled vehicle score for missing trip evidence or infer symptoms from a score.

## Foundation

[P05](decisions.md#p05) keeps queasiness questions central to product decisions. Can someone see what motion the phone recorded around the time they felt unwell and how that differs from another ride? Offer a clear path to that evidence without requiring symptom disclosure. Preserve ride comfort as the entry point. Distinguish measured motion, reported experience and uncertainty. Never infer a cause or a passenger outcome from a vehicle score.

## Vehicle stat card

**Design test for P02** — Put two cards side by side with the price and spec sheets hidden. Can someone point to the car that appeared more settled in bends, the one that transmitted less vibration, and which comparison needs more rides?

Lead with ride behaviour and the evidence behind it. Keep vehicle identity compact. Take only subtle cues from vehicle selection screens through aligned bars and consistent attribute order. Real-world measurements give people a reason to collect and compare these cards. Price, dimensions, power and equipment are readily available elsewhere. Keep relevant setup details secondary for interpreting a measurement.

| Card element | What to preserve in a redesign |
|---|---|
| Identity | Recognisable vehicle name and an optional local image with a polished fallback. Keep the same visual structure across cars. |
| Overall comfort | One prominent score with visible evidence status. A single test drive must look provisional even if all attributes have values. |
| Attributes | Align Body Composure, Cornering and Ride Refinement in a consistent order. Pair each numeric value with a common 0–100 bar. Higher means more composed, steadier through bends or less vibration respectively. |
| Evidence | Keep the eligible ride count and limitations visible. Distinguish missing from zero. Offer drill-down in Vehicles. Stationary measures stay separate. |
| Sharing | A shared vehicle card should stand alone. Preview it at chat size. Omit routes, timestamps, identifiers and passenger details. The local beta always omits photos and vehicle identity. |

**Proposed comparison** — Let someone switch between two cars while the attribute rows stay aligned. Highlight the largest supported trade-off with a short caption. For example, “More settled in bends, more vibration on rough roads.” Only compare like evidence. When confidence is low, explain what additional recording would help. No inferred winners, rarity tiers or points for driving harder.

**Where it lives today** — [Garage markup](../pwa/index.html) (`garStatCard`), [pooled scores](../pwa/analysis.js) (`computeVehicleStatCard`) and [rendering](../pwa/app.js) (`paintGarageStatCard`). The existing **Share Ride Card** action is for a journey. It does not export the pooled Garage card.

<a id="local-family-beta"></a>

## Shipped in v100

The historical tab name Rides became Vehicles in v102 under [P29](decisions.md#p29).

[P24](decisions.md#p24) covers the official GitHub Pages release at `5535475`, based on dev33. The [delivery register](implementation/work-packages.md) records the earlier trial milestones. Future releases need separate approval.

- Bulk export downloads one ZIP per selected journey. Browsers may ask to allow multiple downloads. Recording exports can contain sensitive data. Keep them separate from anonymous vehicle cards.

- Clean installs start in Casual with motion focus off. Returning installs start in Advanced with motion focus on. Both can change these choices in Settings independently of Experimental.
- Use Rides, Record, Journeys, Lab and Settings per [P09](decisions.md#p09). Start in Rides unless an explicit route or the optional last-tab setting applies. Segments is in Lab. The recording car remains unchanged when opening a read-only pooled card from a journey.
- [P11](decisions.md#p11) makes Rides a collection of illustrated vehicle profiles and expandable transit histories. Record owns setup and sensor choices. Generic artwork is illustrative. Local photos stay off the anonymous export.
- [P13](decisions.md#p13), [P14](decisions.md#p14), and [P15](decisions.md#p15) shipped in v100. Journey Review answers what happened on one trip, including a motion headline and verdict, 3-tile KPI strip, aligned trip attribute bars, and single-journey measurements. Rides summarizes a vehicle across trips. Lab opens directly to cross-journey tools (`Compare two journeys`, `Compare road segments`, `Passenger history`) and methodology with a contextual return to the originating journey. Settings → On-Device Storage offers an isolated Demo Mode (`queaseometer_demo_db`) with a persistent exit banner so sample exploration never touches real recordings. All binary options in Settings use the same pill-switch toggle UI as the Record tab.
- [P22](decisions.md#p22) brings the P16 highlights, replay intervals and optional passenger comparison to Journey Review. [P23](decisions.md#p23) adds local full-photo framing with two previews. Driver context, expanded vehicle research and the comprehension pilot remain open.
- [P21](decisions.md#p21) adds motion distribution context and eligible ride traits to the journey highlight. Major headings pair line icons with visible labels. P22 refines the lead and playback behaviour.
- [P20](decisions.md#p20) separates the ride summary, linked playback and whole-ride analysis. Vehicle and note are editable above the verdict. Rate this ride opens optional feedback. Calm jumps to its distribution. Route and 3D replay share the timeline, with [P19](decisions.md#p19) event links and header actions retained. Fullscreen is available in Options or by rotating a phone with the chart in view.
- [P17](decisions.md#p17) adds optional 3D motion replay to Journey Review. Open it to explore a recorded moment, orbit the wireframe and inspect the simulated passenger trail. Keep feedback blind until the user saves or skips. The marker defaults behind the driver with right-hand drive. Seat, camera, visual gain and frequency mix are display choices only.
- Show tips and explanations starts on and is independent of Casual, Advanced and motion focus. Optional hints can be hidden. The Lab methodology guide and score links stay available. Label genuine passenger feedback as reported. A Watch motion band never counts as feedback.
- Rides offers Car, Bus and MRT. Bus service is separate from brand, model, generation and optional fleet number. MRT line is separate from model and generation. Transit details are optional, editable per journey and local only. Review individual journeys without pooled car ratings.
- [P10](decisions.md#p10) prefills Bus and MRT independently from the latest completed local ride. Select an earlier entry or start blank. Check the suggested vehicle each time. Fleet numbers never carry forward.
- The Car view introduces the three measures and offers setup or Test Car. Returning users see the selected vehicle, recording shortcut, available evidence and recent journeys. Edit contains loadouts and profile details. Record offers a vehicle picker with a one-ride Test Car option that preserves the last saved car. Unnamed new car recordings default to Test Car and stay outside pooled profiles until assigned.
- Optional Brand and Model combine into a display name unless a nickname is supplied. Preserve existing labels. Link new named car recordings by local car ID. Match older labels only when unique.
- Ask for optional five-point comfort after recording. Store one local response and its reporter separately from symptom recall. A skip leaves comfort unknown. Show trip measurements after answering or skipping. For approximate discomfort timing, offer replay from up to two minutes before the earliest reported time.
- The Rides car preview renders a local anonymous PNG from scores, evidence status and eligible ride count. Sharing or downloading requires a second action. The single-ride sharing flow is separate.

## Next iteration — What stood out on this ride?

**Direction accepted under [P16](decisions.md#p16). The core highlights and linked replay from steps 1–2 shipped under [P22](decisions.md#p22). Steps 3–4 remain proposed.** The first screen should give a passenger something specific to tell the driver. A driver should be able to recognise the moment, judge its effect on the ride and explain what they were trying to do. A family shopping for a car should know which question a second drive could answer.

### The first ten seconds

Preserve the initial optional feedback prompt before showing the result. When reopening a saved ride, start at the result and offer a compact Edit feedback action. Keep the existing headline and verdict prominent. Replace repeated information within those elements before adding anything new.

1. **How was the ride overall?** Give one plain-language judgement about recorded motion, with one supporting number. Use “of readings” unless valid elapsed time is actually measured. Reserve Calm, Watch and Rough bands for individual Q readings. Keep a passenger’s own rating visible as a separate report.
2. **What made this trip distinctive?** Choose one supported contrast, exception or recurring pattern. Prefer moments someone can recognise. If the strongest two moments were brief, say so even on a mostly quiet journey. A quiet trip needs no manufactured drama.
3. **Show me.** One tap seeks to just before the relevant moment, highlights the interval on the existing timeline and synchronises the route when available. For repeated events, allow stepping through them. Returning restores the same journey and position. If only aggregate evidence exists, open the relevant measurement instead.
4. **What can I learn next?** Offer at most one relevant next step. For example, compare a repeated stretch in Lab, open eligible trips for this car in Vehicles or confirm the mount on the next trip. Omit a next step when none is useful.

### Example verdicts

Illustrative copy only. Time, count, rank and direction require matching evidence in the recording.

| Situation | First impression | Tap through |
|---|---|---|
| Two deliberately brisk accelerations, confirmed by the driver and supported by aligned data | **Mostly calm, with two strong bursts.** Both of the biggest changes in speed came during the acceleration tests you marked. | Replay both tests |
| Same motion without alignment or driver context | **Two moments broke up a calm ride.** The strongest changes in motion came near the start and on the return stretch. | Show both moments |
| Strong acceleration with a smooth release, if validated | **A strong start, a gentle finish.** Speed rose quickly, then acceleration eased off gradually. | Inspect the speed and acceleration traces |
| Smooth body movement alongside sharp bumps | **Composed through bends, bumpy in places.** The phone recorded little tilt during the measured bends and three sharp vertical impacts. | Review the impacts |
| Motion focus with a reported time | **The ride was mostly calm.** A cluster of motion occurred in the two minutes before the reported discomfort. | Replay that stretch |
| Quiet ride with sufficient coverage | **A consistently calm ride.** Motion stayed in the calm range for 94% of readings, with no pronounced peaks detected. | Inspect the distribution |
| Unreliable mount or sparse data | **Too little reliable motion data to judge this ride.** Explain the specific missing evidence and how to improve the next recording. | Check recording details |

### How to earn a verdict

- **Evidence first.** Generate findings locally from the selected recording. Each candidate carries the measurement, units, valid coverage, method, supporting intervals and limitations. Exclude gaps and known phone interference. Suppress unsupported direction, attribution or comparisons. Missing events from an unavailable detector are unknown. Use saved evidence for archived rides.
- **Choose one lead.** With motion focus and a reported time, prioritise the preceding stretch if usable. Otherwise prefer a well-supported exception to the overall pattern, then a repeated pattern, then a simple description. Rank like events within their type. Never rank Q, jerk and acceleration by their raw numbers. Do not claim “most” across types without a validated basis.
- **Strength and smoothness are different.** A strong acceleration may build and release progressively. Abruptness requires evidence about change over time. Require validated alignment for directional claims, appropriate speed evidence for speeding up or slowing down, and separate vertical and horizontal evidence for combined claims. Model buildup alone cannot establish sway, frequency, symptoms or cause.
- **Intent belongs to the person.** After stopping, allow optional local context on a selected interval, such as “Testing acceleration”, “Normal driving”, “Avoiding an obstacle” or “Unsure”. Identify who supplied it. Never infer driver intent, fault, skill or pedal action. Keep driver context separate from passenger comfort. A deliberate manoeuvre still counts in the recorded ride. Editing or clearing context must leave scores and raw readings unchanged.
- **Keep scope honest.** One journey describes one ride. Cross-trip conclusions require comparable evidence in Lab. Vehicles owns pooled vehicle characteristics. Keep standard scoring fixed. Longitudinal Smoothness remains experimental. No new annotations in shared cards or default exports.
- **One result for both audiences.** Casual and Advanced use the same finding. Advanced can show the calculations, competing explanations and coverage. Optional tips never hide uncertainty. Motion focus off keeps symptom prompts and interpretations out of the result.

### Delivery order

| Step | Work | Exit condition |
|---|---|---|
| 1 · Replay and copy | Audit the dev23 verdict rules against quiet, intense, mixed, interrupted and unsupported recordings. Include the M6 and Sealion 7 locally if available. Use the driver's account as context, never as sensor ground truth. | A short list of before and after examples with evidence and counterexamples for each rule. No change to scoring. |
| 2 · First screen | Implement the supported headline, takeaway and replay action. Compact saved feedback. Keep deeper analysis available below. | Pass the [verdict cases](implementation/acceptance-tests.md#journey-discovery) on mobile and offline. |
| 3 · Driver context | Trial optional post-trip interval labels and compare interpretation with and without the label. Defer strength versus smoothness copy until the underlying measurements pass replay checks. | The same physical motion has the same score in both cases. Users can tell observation from explanation. |
| 4 · Learning test | Ask five unfamiliar testers to read one result for ten seconds, describe what stood out, then locate the evidence without help. Include a calm ride and one with an exception. | Proposed usability target of four out of five finding the correct evidence. Revise any wording that leads users to infer blame, nausea prediction or a vehicle defect. Keep only voluntary notes locally. This checks comprehension, not scientific validity. |

## After v100

### v102 · Vehicles and Compare Setups

[P29](decisions.md#p29) names the five tabs **Vehicles, Record, Journeys, Lab and Settings**. Vehicles holds pooled profiles and transit histories. Journeys opens individual recordings. Existing routes, selected cars and local data stay intact.

**Lab → Compare Setups** compares two recorded tyre pressures for one car. A shortcut sits below the vehicle card. Record allows a pressure override for one journey. A blank value means unknown. Never fill historical gaps from current vehicle settings.

Choose a confirmed rigid placement and one steady speed band. For each pressure inspect up to 20 recent eligible journeys and list those with compatible 40 Hz fingerprints and complete band measurements. Show metric counts and differences from the selected baseline. Cornering uses qualifying bends across those journeys. Suppress the overall comparison unless both groups have all three metrics. Keep comparisons provisional until each metric has at least two contributing journeys on both sides. Different routes, loads and tyre conditions can affect the results.

- **Correct a saved mount · v102.** [P28](decisions.md#p28) lets the recorder correct one car journey’s placement and explicitly confirm or withdraw rigid mounting. Show the saved tyre pressure alongside the placement. Keep the recording’s calibration, vehicle defaults and other journeys intact.

- **Vehicle evidence · v102.** [P27](decisions.md#p27) shows the largest comparable group for each metric. Repeated evidence requires at least two journeys. The card can reach pooled status despite additional unmatched recordings. The local evidence panel also compares the current set with and without its newest eligible ride. Scores still use all eligible measurements.

- **Verification still open.** Test on physical phones, including the update from an installed PWA, photo framing, playback and multiple ZIP downloads. Run the comprehension pilot above before drawing conclusions about whether the highlights help families. A successful pilot cannot validate symptom prediction.
- **Automatic corrections · v101.** [P25](decisions.md#p25) applies the 3 Hz signed horizontal filter to eligible saved journeys on launch. Keep each recording’s sensitivity and calibration. Journeys reports successful updates. Review identifies retained earlier results. Archived or incomplete records keep their existing results. Experimental changes remain opt-in.
- **Record → Calibrate phone · v101.** [P26](decisions.md#p26) saves a successful 15-second stationary check locally for the selected car and mount. Test Car uses it for the next ride only. Calibration affects future journey motion readings. Vehicle scoring remains standard. Validate against genuine manoeuvres on physical phones.

## Next step after v102 · Compare the same road

**Proposed for v103.** Can a driver tell whether a difference between pressure groups persists on comparable roads? Start with the M6 pressure groups only when both have eligible data. Keep the comparison offline and opt-in from Compare Setups.

1. **Audit coverage.** Reuse Lab’s segment matching. Require the same vehicle, confirmed placement, travel direction and speed band. Exclude coarse GPS fixes and gaps. Show matched distance, speed overlap, distinct journeys per pressure and why excluded journeys did not qualify.
2. **Show one measured difference.** Start with Ride Refinement on shared stretches. Show a paired result alongside the whole-journey comparison, with contributing journeys and a replay link. Keep the standard vehicle card unchanged. If evidence is sparse, explain what another drive could add.
3. **Check reliability.** Replay same-pressure controls and deliberately mismatched routes. Reject reverse-direction matches, duplicate samples and incompatible mounts. Swap the groups and verify that the difference reverses sign. Leave one journey out to flag unstable results.

**Exit criteria.** No paired result without usable common stretches. Require two distinct journeys per side for repeated evidence. Verify the flow on a physical phone offline. In a five-person comprehension check, aim for four people to identify the comparison and its main limitation without help. Do not recommend tyre pressures or attribute causality from these observations.

## Open product choices

| Proposed | Question to resolve before implementation |
|---|---|
| Additional setup types and community contributions | What evidence is comparable across phones, routes, mounts and setups? Decide consent and export contents separately from image sharing. No automatic contribution. |

## Release references

- [Standard scores](research/metrics.md#standard-scoring-and-experimental-mode-v98) and [score interpretation](methodology-and-caveats.md#reading-the-scores). These are phone-derived proxies. The experimental Cornering measure is part of the standard product.
- [Motion sickness investigation](research/metrics.md#motion-sickness-requirements) and [longitudinal pilot](research/metrics.md#longitudinal-smoothness-pilot-working).
- [PWA trials](experiments/pwa-capture.md) and [native recordings](experiments/sensor-logger.md) document observations under specific conditions.
