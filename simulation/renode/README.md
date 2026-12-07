# Parking firmware verification

## Autonomous firmware demo

Build the STM32F429 demo ELF with GNU Arm Embedded GCC.

```sh
sh simulation/renode/build_firmware.sh demo /tmp/parking-demo.elf
```

Load that ELF using the Renode monitor setup below. In another terminal, run:

```sh
python3 simulation/renode/test_parking_rtu.py /tmp/parking-renode-uart --demo
```

PARK1 uses the active-low PE2 input. The test drives only that GPIO and reads the demo telemetry through Modbus RTU. It also checks that the demo rejects an external passage write. The firmware fills PARK2–PARK4, tries another entry when PARK1 makes the lot full, exits from PARK2, deliberately abandons a passage, and empties the remaining spaces. It repeats after resetting the simulated gate fault. The abandoned passage uses the 30-second gate timeout. The test reads the slot masks, free capacity, completion count and event ring, and checks that the virtual state stays valid across a pause in polling.

The demo is an explicit build option. To build it in STM32CubeIDE, define `PARKING_DEMO_MODE=1` for node 1. The default firmware build retains external MODBUS simulation.

## Renode setup

Start a fresh Renode instance for either mode. The firmware uses the active-low PARK1 Tracking input on PE2.

On macOS or Linux, open the Renode monitor on port 43109. Run these commands in the monitor, substituting the path to the ELF you built:

```text
mach create "parking-isolated"
machine LoadPlatformDescription @platforms/cpus/stm32f4.repl
machine LoadPlatformDescriptionFromString "dwt: Miscellaneous.DWT @ sysbus 0xE0001000 { frequency: 16000000 }"
sysbus LoadELF @/tmp/smart-parking-v1.elf
emulation CreateUartPtyTerminal "parkingPty" "/tmp/parking-renode-uart"
connector Connect sysbus.usart1 parkingPty
sysbus.gpioPortE OnGPIO 2 true
start
```

Start Renode headlessly with `renode --disable-gui --plain --port 43109` and send the commands through a local monitor session. For the demo, substitute `@/tmp/parking-demo.elf` and keep PARK1 occupied long enough for the full-lot test. The demo test sets PE2 low itself.

## Externally driven firmware regression

Build with `sh simulation/renode/build_firmware.sh external /tmp/smart-parking-v1.elf` and load that ELF in Renode. The test drives the simulated gate sensor and virtual parking slots through MODBUS RTU write registers.

```sh
python3 simulation/renode/test_parking_rtu.py /tmp/parking-renode-uart --passage-timeout
```

Keep the backend disconnected from this PTY while either test runs. The test process is the RTU master. Restart the simulated machine before repeating the test. Omit `--passage-timeout` to skip waiting for the 30-second gate timeout in the externally driven mode.

The suite verifies entry and exit, movement through the gate, completion and event history, duplicate protection, full-lot rejection, separate PARK1 and virtual occupancy, and expiry of virtual occupancy. The optional timeout case confirms that an abandoned passage does not complete an entry and that the virtual gate can reset.

For a backend smoke test, stop the test process and point PR #14's `hybrid-v1-readonly` profile at the same PTY. Its diagnostics API reports PARK1. Extended slot and gate telemetry is available in the RTU registers exercised by this test and requires a backend reader for those registers.
