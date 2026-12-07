#include "parking_demo.h"

#define VIRTUAL_SLOTS 0x0eU
#define STEP_PAUSE_MS 1500U
#define PASSAGE_START_MS 400U
#define PASSAGE_END_MS 900U

typedef struct {
    GateDirection direction;
    uint8_t slot;
    bool abandon;
} DemoStep;

/* A slot is reserved by the current step until its gate cycle completes. */
static const DemoStep scenario[] = {
    {DIR_ENTRY, 0x02U, false},
    {DIR_ENTRY, 0x04U, false},
    {DIR_ENTRY, 0x08U, false},
    {DIR_ENTRY, 0U, false}, /* Try another entry only if PARK1 is also full. */
    {DIR_EXIT,  0x02U, false},
    {DIR_ENTRY, 0x02U, true},
    {DIR_EXIT,  0x04U, false},
    {DIR_EXIT,  0x08U, false},
};

void ParkingDemo_Init(ParkingDemo *demo, uint32_t now)
{
    *demo = (ParkingDemo){.step_started_ms = now};
}

static void advance(ParkingDemo *demo, uint32_t now)
{
    demo->step = (uint8_t)((demo->step + 1U) %
                           (sizeof scenario / sizeof scenario[0]));
    demo->moving = false;
    demo->step_started_ms = now;
}

void ParkingDemo_Tick(ParkingDemo *demo, HybridParking *parking,
                      SharedGate *gate, uint32_t now)
{
    const DemoStep *step = &scenario[demo->step];
    uint32_t elapsed = now - demo->step_started_ms;
    (void)HybridParking_SetSimulation(parking, demo->occupied, VIRTUAL_SLOTS, now);

    if (gate->state == GATE_FAULT) {
        if (elapsed >= STEP_PAUSE_MS && SharedGate_ResetFault(gate, true, true))
            advance(demo, now);
        return;
    }
    if (demo->moving) {
        bool passage = !step->abandon &&
                       elapsed >= PASSAGE_START_MS && elapsed < PASSAGE_END_MS;
        SharedGate_Update(gate, passage, true, true, now);
        if (gate->state == GATE_FAULT) {
            demo->step_started_ms = now;
        } else if (gate->completed_sequence != demo->previous_completion) {
            if (step->direction == DIR_ENTRY) demo->occupied |= step->slot;
            else demo->occupied &= (uint8_t)~step->slot;
            (void)HybridParking_SetSimulation(parking, demo->occupied, VIRTUAL_SLOTS, now);
            advance(demo, now);
        }
        return;
    }
    if (elapsed < STEP_PAUSE_MS) return;

    uint8_t free_count = HybridParking_FreeCount(parking);
    if (step->slot == 0U && free_count != 0U) {
        advance(demo, now);
        return;
    }

    if (++demo->command_sequence == 0U) ++demo->command_sequence;
    if (SharedGate_Request(gate, step->direction, demo->command_sequence,
                           HybridParking_CapacityKnown(parking), free_count,
                           now) == REQUEST_ACCEPTED) {
        demo->previous_completion = gate->completed_sequence;
        demo->step_started_ms = now;
        demo->moving = true;
    } else if (step->slot == 0U) {
        advance(demo, now);
    } else {
        /* Retry a rejected reserved-slot operation without skipping the slot. */
        demo->step_started_ms = now;
    }
}
