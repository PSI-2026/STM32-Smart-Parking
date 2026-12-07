#include "modbus_slave.h"
#include "parking_demo.h"

#include <assert.h>
#include <stdio.h>

int main(void)
{
    HybridParking parking;
    SharedGate gate;
    ParkingDemo demo;
    ModbusSlave modbus;
    const uint32_t start = UINT32_MAX - 1000U;
    const uint8_t expected_masks[] = {3U, 7U, 15U, 13U, 9U, 1U, 3U};
    bool rejected = false;
    bool timed_out = false;
    bool recovered = false;
    uint16_t completions = 0U;

    HybridParking_Init(&parking, true);
    HybridParking_SetPhysical(&parking, true);
    SharedGate_Init(&gate, GATE_SIMULATION);
    ParkingDemo_Init(&demo, start);
    ModbusSlave_Init(&modbus, 1U, &parking, &gate);
    modbus.local_demo = true;

    uint8_t write[] = {1U, 6U, 1U, 4U, 0U, 1U, 0U, 0U};
    uint16_t crc = ModbusSlave_Crc(write, 6U);
    write[6] = (uint8_t)crc;
    write[7] = (uint8_t)(crc >> 8U);
    uint8_t response[8];
    assert(ModbusSlave_Process(&modbus, write, sizeof write,
                              response, sizeof response, start) == 5U);
    assert(response[1] == 0x86U && response[2] == 2U);
    assert(!modbus.simulated_passage);

    for (uint32_t elapsed = 0; elapsed < 60000U; elapsed += 25U) {
        uint32_t now = start + elapsed;
        ModbusSlave_Tick(&modbus, now);
        ParkingDemo_Tick(&demo, &parking, &gate, now);
        uint8_t occupied = HybridParking_OccupiedMask(&parking);
        assert(HybridParking_KnownMask(&parking) == 15U);
        assert((occupied & 1U) != 0U);
        if (gate.event == EVENT_ENTRY_REJECTED) {
            assert(occupied == 15U && gate.completed_sequence == 3U);
            rejected = true;
        }
        if (gate.state == GATE_FAULT) {
            assert(gate.event == EVENT_TIMEOUT_FAULT);
            assert(occupied == 13U && gate.completed_sequence == 4U);
            timed_out = true;
        }
        if (timed_out && gate.state == GATE_CLOSED) recovered = true;
        if (gate.completed_sequence != completions) {
            assert(occupied == expected_masks[completions]);
            assert(gate.completed_sequence == completions + 1U);
            if (++completions == sizeof expected_masks) break;
        } else {
            assert(occupied == (completions == 0U ? 1U : expected_masks[completions - 1U]));
        }
    }
    assert(completions == sizeof expected_masks && rejected && timed_out && recovered);
    assert(!modbus.connected);
    puts("PASS autonomous parking sequence, full rejection, timeout, RTU ownership, disconnect and tick wraparound");
}
