# Otonom otopark firmware’i — Renode doğrulama raporu

6 Aralık 2026 · STM32F429 demo derlemesi · Renode 1.17.0 · MODBUS RTU, 115200 8N1

**Sonuç: Firmware demo kabul testi geçti.** STM32, PARK2–PARK4 doluluğunu ve ortak bariyerin giriş/çıkış döngülerini kendi yürüttü. Test istemcisi PARK1’in PE2 girişini Renode üzerinden değiştirdi ve telemetriyi FC03 ile okudu. Sanal bariyere gönderilen FC06 deneme yazısı reddedildi.

## Gözlenen geçişler

PARK1 dolu başlatıldı. Doluluk maskesinin bit 0–3 değerleri sırasıyla PARK1–PARK4’ü temsil eder.

| Sıra | Renode üzerinden gözlenen olay | Doluluk maskesi | Boş yer |
|---|---|---|---:|
| 1 | PARK2 girişi tamamlandı | `0x3` | 2 |
| 2 | PARK3 girişi tamamlandı | `0x7` | 1 |
| 3 | PARK4 girişi tamamlandı | `0xF` | 0 |
| 4 | Dolu otoparka giriş reddedildi | `0xF` | 0 |
| 5 | PARK2 çıkışı tamamlandı | `0xD` | 1 |
| 6 | Geçiş zaman aşımı, doluluk ve tamamlanma sayacı korundu | `0xD` | 1 |
| 7 | Hata sıfırlandı ve PARK3 çıkışı tamamlandı | `0x9` | 2 |
| 8 | PARK4 çıkışı tamamlandı | `0x1` | 3 |
| 9 | Yeni döngü başladı ve PARK2 girişi tamamlandı | `0x3` | 2 |

Yedi tamamlanmış geçişin her biri için bariyerin kapandığı ve MODBUS olay halkasında açılma, geçiş, kapanma ve tamamlanma kayıtlarının yer aldığı doğrulandı. Altı saniyelik sorgu aralığında sanal yerler geçerliliğini korudu. PARK1 boş konuma alındığında maske `0xD → 0xC` değişti ve PARK2–PARK4 korundu.

## Derleme ve tekrar

Demo ve harici MODBUS modları ARM GCC ile derlendi. `make -C firmware/tests check` sekiz yerel test paketini, ASan/UBSan ve clang-tidy kontrollerini geçti. Yerel test ayrıca sayaç taşması sırasında senaryonun ilerlediğini ve MODBUS zaman aşımının sanal yerleri silmediğini doğruladı.

Demo derlemesi `PARKING_DEMO_MODE=1` ile etkinleşir. Normal derleme harici MODBUS moduyla başlar. İlk Renode denemesinde sanal UART okuma zaman aşımı görüldü. Salt okunur sorgular için sınırlı tekrar eklendikten sonra temiz bir Renode örneğinde test sıfır çıkış koduyla tamamlandı.

Bu rapor firmware ve MODBUS telemetrisi doğrulamasını kapsar. Yeni backend ekranı ve fiziksel kart üzerinde tam demo bu çalışmanın kapsamı dışında kaldı.

[Derleme ve Renode çalıştırma adımları](../../simulation/renode/README.md)
