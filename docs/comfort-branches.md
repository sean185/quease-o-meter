# Car Comfort Improvement Branches

Condensed map of levers for improving passenger ride comfort and reducing motion sickness, organized by physical mechanism and intervention cost. Each branch can be evaluated against repeatable road segments using Quease-o-meter before/after measurements.

## 1. Driving Inputs & Vehicle Settings *(Zero Cost · Highest Impact on `0.1–0.5 Hz`)*

- **Target:** Low-frequency longitudinal surge and lateral sway (`0.1–0.5 Hz`, peaking near `~0.2 Hz`), which are the primary vestibular triggers for motion sickness.
- **Levers:**
  - **Regenerative braking mode:** Compare Lower/Standard vs. High regen to reduce lift-off pitch jerk.
  - **Braking profile:** Aim for steady `~0.1–0.2 g` deceleration with a slight pedal release right before zero speed to eliminate the final stop lurch.
  - **Cornering & lane changes:** Smooth steering transitions to limit lateral jerk and body roll buildup.

## 2. Tyres & Tyre Pressure *(Low–Medium Cost · Targets `10–45 Hz` & Cabin Noise)*

- **Target:** Source road noise, sharp expansion joints, small surface texture (`10–20 Hz` wheel-hop / `20–45 Hz` coarse texture).
- **Levers:**
  - **Cold pressure tuning:** Test within manufacturer door-jamb spec (even `+10 kPa` can measurably shift `10–20 Hz` vertical harshness).
  - **Comfort touring tyres (XL load-rated for heavy EVs/MPVs):** More compliant sidewalls and noise-breaking tread blocks soften sharp road inputs and reduce airborne road roar (typically `1–3 dB` cabin reduction, varies by road/car).
  - **Limitations:** Tyres do not stop low-frequency body float or braking pitch (`0.2–2 Hz`); dampers do that work.

## 3. Suspension & Damping *(Medium–High Cost · Targets `0.2–2 Hz` Float, Roll & Pitch)*

- **Target:** Body roll, braking nose-dive, and secondary floaty rebound over dips/humps.
- **Levers:**
  - **Adjustable comfort dampers / coilovers:** Monotube designs offer faster response and heat dissipation for crisp rebound control; twin-tube designs often feel softer on initial small-bump compliance.
  - **Sequencing:** If upgrading both suspension and tyres, install suspension first, allow springs to settle (~500–1,000 km), then fit new tyres with a full 4-wheel alignment.
  - **Trade-offs:** Over-damping or overly stiff springs calm body float but make sharp bumps, worn tarmac, and speed humps harsher. Check local regulatory compliance before modifying ride height or suspension.

## 4. Cabin Acoustics & Soundproofing *(Medium Cost · Targets Airborne Road & Wind Noise)*

- **Target:** Road roar, tyre boom, panel resonance, and wind rush.
- **Levers:**
  - **Targeted damping:** Wheel arches and boot floor (highest impact on tyre/road roar) and doors (side traffic, wind rush, panel rattles) using butyl damping mats + closed-cell acoustic foam or mass-loaded vinyl.
  - **Trade-offs:** Full-cabin kits add ~25–60 kg; verify flame-retardant material compliance (`FMVSS 302` / `UL 94`).

## 5. Cabin Environment & Seating Mechanics *(Low Cost · Symptom Multipliers)*

- **Target:** Factors that lower a passenger's nausea threshold even when kinematics are unchanged.
- **Levers:**
  - **Airflow & $\text{CO}_2$:** Switch periodically from full recirculation to fresh-air intake on slow/stop-and-go drives to prevent cabin $\text{CO}_2$ buildup; keep cool, gentle airflow toward passengers.
  - **Child seat rigidity:** Verify ISOFIX / seatbelt tension and support-leg seating so the child seat does not add secondary `0.1–2 Hz` wobble relative to the chassis.

## 6. Sensory Cues & Instrumentation *(Exploratory)*

- **Peripheral visual cues:** Screen-edge or low-brightness peripheral motion cues synced to vehicle acceleration (`a_lon` / `a_lat`) to reduce vestibular–visual sensory conflict when outside views are obstructed.
- **External BLE IMU (optional validation):** A lightweight rigid-mounted BLE IMU enables floor-vs.-seat/head-height transfer checks (on an *unoccupied* seat for safety) and decouples measurement from phone-mount wobble without requiring lab-grade hardware.
