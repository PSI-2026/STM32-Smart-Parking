#!/bin/sh
set -eu

if [ "$#" -ne 2 ]; then
    echo "Usage: $0 demo|external /absolute/path/to/output.elf" >&2
    exit 2
fi
case "$1" in
    demo) demo=1 ;;
    external) demo=0 ;;
    *) exit 2 ;;
esac
case "$2" in
    /*) output=$2 ;;
    *) echo "Use an absolute output path" >&2; exit 2 ;;
esac

cd "$(dirname "$0")/../../firmware/STM32_SmartParking"
arm-none-eabi-gcc -mcpu=cortex-m4 -mthumb -mfpu=fpv4-sp-d16 -mfloat-abi=hard \
    -std=c11 -O1 -g -ffunction-sections -fdata-sections \
    -DUSE_HAL_DRIVER -DSTM32F429xx -DPARKING_DEMO_MODE="$demo" \
    -IApp/Inc -ICore/Inc -IDrivers/STM32F4xx_HAL_Driver/Inc \
    -IDrivers/CMSIS/Device/ST/STM32F4xx/Include -IDrivers/CMSIS/Include \
    Core/Startup/*.s Core/Src/*.c App/Src/*.c Drivers/STM32F4xx_HAL_Driver/Src/*.c \
    -TSTM32F429ZITX_FLASH.ld --specs=nano.specs --specs=nosys.specs \
    -Wl,--gc-sections -o "$output"
arm-none-eabi-size "$output"
