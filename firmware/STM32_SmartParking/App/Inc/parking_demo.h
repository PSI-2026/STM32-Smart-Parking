#ifndef PARKING_DEMO_H
#define PARKING_DEMO_H

#include "hybrid_parking.h"
#include "shared_gate.h"

typedef struct {
    uint32_t step_started_ms;
    uint16_t command_sequence;
    uint16_t previous_completion;
    uint8_t step;
    uint8_t occupied;
    bool moving;
} ParkingDemo;

void ParkingDemo_Init(ParkingDemo *demo, uint32_t now);
void ParkingDemo_Tick(ParkingDemo *demo, HybridParking *parking,
                      SharedGate *gate, uint32_t now);

#endif
