# Quease-o-meter product spec

Start here for what we want and why. [Decision history](decisions.md) records changes. [Measurement requirements](research/metrics.md) and [methodology limits](methodology-and-caveats.md) govern what the data supports.

**Accepted** means the owner chose the direction. **Shipped** means it exists in a named release. **Proposed** means it still needs a decision. A feature can be accepted and only partly shipped. Evidence quality is a separate question.

## Product direction

| Decision | Current intent | Delivery |
|---|---|---|
| [P01](decisions.md#p01) · Comfort first | Help people understand how a journey felt and compare how cars ride. Make motion sickness an optional deeper investigation. | Accepted. v99 still prominently features the live meter. The local beta trials optional presentation under P07. |
| [P02](decisions.md#p02) · Vehicle selection | Keep aligned measured attributes as a subtle vehicle-selection cue. [P05](decisions.md#p05) supersedes the earlier game-led treatment. | Accepted. The Garage stat card shipped in v65. The anonymous vehicle export is in local review. |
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
| Evidence | Keep the eligible ride count and limitations visible. Distinguish missing from zero. Offer drill-down in Rides. Stationary measures stay separate. |
| Sharing | A shared vehicle card should stand alone. Preview it at chat size. Omit routes, timestamps, identifiers and passenger details. The local beta always omits photos and vehicle identity. |

**Proposed comparison** — Let someone switch between two cars while the attribute rows stay aligned. Highlight the largest supported trade-off with a short caption. For example, “More settled in bends, more vibration on rough roads.” Only compare like evidence. When confidence is low, explain what additional recording would help. No inferred winners, rarity tiers or points for driving harder.

**Where it lives today** — [Garage markup](../pwa/index.html) (`garStatCard`), [pooled scores](../pwa/analysis.js) (`computeVehicleStatCard`) and [rendering](../pwa/app.js) (`paintGarageStatCard`). The existing **Share Ride Card** action is for a journey. It does not export the pooled Garage card.

## Local family beta

[P07](decisions.md#p07) approves [A–E](implementation/roadmap.md) for local review. [P06](decisions.md#p06) requires separate approval to publish. See the [delivery register](implementation/work-packages.md).

- Clean installs start in Casual with motion focus off. Returning installs start in Advanced with motion focus on. Both can change these choices in Settings independently of Experimental.
- Use Rides, Record, Journeys, Lab and Settings per [P09](decisions.md#p09). Start in Rides unless an explicit route or the optional last-tab setting applies. Segments is in Lab. The recording car remains unchanged when opening a read-only pooled card from a journey.
- [P11](decisions.md#p11) makes Rides a collection of illustrated vehicle profiles and expandable transit histories. Record owns setup and sensor choices. Generic artwork is illustrative. Local photos stay off the anonymous export.
- [P13](decisions.md#p13), [P14](decisions.md#p14), and [P15](decisions.md#p15) are in local trial (`v100-dev23`). Journey Review answers what happened on one trip, including a flat, zero-duplication verdict hero banner, 3-tile KPI strip, aligned trip attribute bars, and all single-journey measurement accordions (collapsed by default in Casual, key charts expanded in Advanced). Rides summarizes a vehicle across trips. Lab opens directly to cross-journey tools (`Compare two journeys`, `Compare road segments`, `Passenger history`) and methodology with a contextual return to the originating journey. Settings → On-Device Storage offers an isolated Demo Mode (`queaseometer_demo_db`) with a persistent exit banner so sample exploration never touches real recordings. All binary options in Settings use the same pill-switch toggle UI as the Record tab.
- Show tips and explanations starts on and is independent of Casual, Advanced and motion focus. Optional hints can be hidden. The Lab methodology guide and score links stay available. Label genuine passenger feedback as reported. A Watch motion band never counts as feedback.
- Rides offers Car, Bus and MRT. Bus service is separate from brand, model, generation and optional fleet number. MRT line is separate from model and generation. Transit details are optional, editable per journey and local only. Review individual journeys without pooled car ratings.
- [P10](decisions.md#p10) prefills Bus and MRT independently from the latest completed local ride. Select an earlier entry or start blank. Check the suggested vehicle each time. Fleet numbers never carry forward.
- The Car view introduces the three measures and offers setup or Test Car. Returning users see the selected vehicle, recording shortcut, available evidence and recent journeys. Edit contains loadouts and profile details. Record offers a vehicle picker with a one-ride Test Car option that preserves the last saved car. Unnamed new car recordings default to Test Car and stay outside pooled profiles until assigned.
- Optional Brand and Model combine into a display name unless a nickname is supplied. Preserve existing labels. Link new named car recordings by local car ID. Match older labels only when unique.
- Ask for optional five-point comfort after recording. Store one local response and its reporter separately from symptom recall. A skip leaves comfort unknown. Show trip measurements after answering or skipping. For approximate discomfort timing, offer replay from up to two minutes before the earliest reported time.
- The Rides car preview renders a local anonymous PNG from scores, evidence status and eligible ride count. Sharing or downloading requires a second action. The single-ride sharing flow is separate.

## Open product choices

| Proposed | Question to resolve before implementation |
|---|---|
| Configuration comparisons and community contributions | What evidence is comparable across phones, routes, mounts and setups? Decide consent and export contents separately from image sharing. No automatic contribution. |

## Release references

- [Standard scores](research/metrics.md#standard-scoring-and-experimental-mode-v98) and [score interpretation](methodology-and-caveats.md#reading-the-scores). These are phone-derived proxies. The experimental Cornering measure is part of the standard product.
- [Motion sickness investigation](research/metrics.md#motion-sickness-requirements) and [longitudinal pilot](research/metrics.md#longitudinal-smoothness-pilot-working).
- [PWA trials](experiments/pwa-capture.md) and [native recordings](experiments/sensor-logger.md) document observations under specific conditions.
