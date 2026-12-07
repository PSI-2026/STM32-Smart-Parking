# STM32 firmware simulator and backend telemetry

## Primary goal

A single STM32 board demonstrates a complete parking cycle. PARK1 reports the physical Tracking sensor and drives the HW-477 indicator. The STM32 simulates PARK2–PARK4 and the shared entrance/exit, and the backend displays the resulting telemetry over USB/Modbus RTU.

## Phase 0 — Confirm interfaces

The register map already represents occupancy, validity, capacity, the shared barrier and its event history. The firmware currently accepts simulation inputs from a Modbus master. The backend's `hybrid-v1-readonly` profile polls only the six legacy registers for PARK1.

- Use `HybridParking_SetPhysical` for PARK1 and the occupancy/capacity functions in `hybrid_parking.h`.
- Use `SharedGate_Request` and `SharedGate_Update` for gate transitions and `SharedGate_GetEvent` for events. Follow `docs/firmware/MODBUS_REGISTER_MAP.md` for the existing wire format.
- Use `backend/app/legacy.py` on PR #14 as the reference for the authenticated, read-only USB polling and stale-data handling.

## Phase 1 — Run a local simulation in firmware

The STM32 owns the simulated vehicle lifecycle so the demo can run without a backend sending inputs.

- Add an explicit firmware demo mode and advance a deterministic scenario from the main loop with a nonblocking tick. Keep PARK1 on PE2 and use its actual occupancy in capacity calculations.
- Reserve an available PARK2–PARK4 slot before simulating entry. Trigger a simulated passage and clearance through the shared gate. Commit occupancy after the completed entry event.
- On departure, select an occupied simulated slot, simulate exit and clear that slot after the completed exit event. Exercise full occupancy and a denied entry. Keep occupancy unchanged when a gate cycle aborts.
- Give the local scenario exclusive control of simulated inputs in demo mode. Preserve the existing Modbus injection path in its original mode. Define local simulation freshness independently of USB availability.

## Phase 2 — Publish a read-only backend view

The backend displays STM32 state and distinguishes physical sensor values from simulated values.

- Keep the existing PARK1-only profile compatible. Add an explicit telemetry profile for the firmware demo and document how the host verifies the selected mode.
- Read holding registers `0x0000–0x0010` for status and `0x0020–0x002F` for event history using FC03. Publish each slot's quality and source, total free places when all bits are valid, and the virtual barrier's state and direction.
- Track event sequence and ring-buffer overruns. Report missing history across reconnects or restarts when continuity cannot be established. Keep simulated events out of durable parking sessions and payments.

## Phase 3 — Verify on hardware

Verify that the display follows firmware events and continues to reflect the actual PARK1 sensor.

- Exercise entry, occupancy change, departure, full-lot rejection, and aborted passage with portable firmware tests. Verify that local state cannot overwrite PARK1 and that timer overflow is handled.
- Verify Modbus/API decoding, unavailable telemetry on disconnect, and recovery after reconnect.
- Run the complete scenario on the STM32F429 and compare the barrier and slot transitions reported by the backend. Toggle the physical Tracking sensor during the run and verify both HW-477 colors.
