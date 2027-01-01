# Quease-o-meter product spec

Start here for what we want and why. [Decision history](decisions.md) records changes. [Measurement requirements](research/metrics.md) and [methodology limits](methodology-and-caveats.md) govern what the data supports.

**Accepted** means the owner chose the direction. **Shipped** means it exists in a named release. **Proposed** means it still needs a decision. A feature can be accepted and only partly shipped. Evidence quality is a separate question.

## Product direction

| Decision | Current intent | Delivery |
|---|---|---|
| [P01](decisions.md#p01) · Comfort first | Help people understand how a journey felt and compare how cars ride. Make motion sickness an optional deeper investigation. | Accepted. v99 still prominently features the live meter. Onboarding and optional presentation remain open. |
| [P02](decisions.md#p02) · Vehicle selection | Keep aligned measured attributes as a subtle vehicle-selection cue. [P05](decisions.md#p05) supersedes the earlier game-led treatment. | Accepted. The Garage stat card shipped in v65. A polished vehicle export is pending. |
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
| Evidence | Keep the eligible ride count and limitations visible. Distinguish missing from zero. Offer drill-down in Garage. Stationary measures stay separate. |
| Sharing | A shared vehicle card should stand alone. Preview it at chat size. Omit routes, timestamps, identifiers and passenger details. Let the owner check the photo for faces or plates and omit it. |

**Proposed comparison** — Let someone switch between two cars while the attribute rows stay aligned. Highlight the largest supported trade-off with a short caption. For example, “More settled in bends, more vibration on rough roads.” Only compare like evidence. When confidence is low, explain what additional recording would help. No inferred winners, rarity tiers or points for driving harder.

**Where it lives today** — [Garage markup](../pwa/index.html) (`garStatCard`), [pooled scores](../pwa/analysis.js) (`computeVehicleStatCard`) and [rendering](../pwa/app.js) (`paintGarageStatCard`). The existing **Share Ride Card** action is for a journey. It does not export the pooled Garage card.

## Beta planning

[P04](decisions.md#p04) establishes phased implementation. [P06](decisions.md#p06) keeps v100 local until explicit release approval. The [roadmap](implementation/roadmap.md) specifies review gates for the proposals below. Track assignment and delivery in the [work packages](implementation/work-packages.md).

## Open product choices

| Proposed | Question to resolve before implementation |
|---|---|
| Separate brand and model | Offer Brand and Model with optional variant or nickname. Preserve existing names as entered until confirmed. Use a stable local vehicle ID to avoid merging two cars with the same name. |
| Casual and Advanced views, independently selected interests | Can casual users understand a first ride while retaining the same permitted measurements for later analysis? Keep display preferences separate from Experimental mode. |
| Journey → vehicle navigation | Can testers get from a trip to the pooled card and explain the difference? Keep the existing navigation until a replacement is chosen. |
| Configuration comparisons and community contributions | What evidence is comparable across phones, routes, mounts and setups? Decide consent and export contents separately from image sharing. No automatic contribution. |

## Release references

- [Standard scores](research/metrics.md#standard-scoring-and-experimental-mode-v98) and [score interpretation](methodology-and-caveats.md#reading-the-scores). These are phone-derived proxies. The experimental Cornering measure is part of the standard product.
- [Motion sickness investigation](research/metrics.md#motion-sickness-requirements) and [longitudinal pilot](research/metrics.md#longitudinal-smoothness-pilot-working).
- [PWA trials](experiments/pwa-capture.md) and [native recordings](experiments/sensor-logger.md) document observations under specific conditions.
