# Predare pentru validarea hardware

Responsabil pentru verificarea pe placă și pe portul serial: Mert.
Acceptanța fizică a integrării backend–STM32 rămâne în așteptare.

## Profilurile de lucru

| Profil | Scop și limită |
| --- | --- |
| Simulatorul backend | Rulează local fără placă, cu noduri și treceri simulate. Verifică API-ul, sesiunile, plata simulată și restartul SQLite. |
| `hybrid-v1-readonly` | Disponibil în `main`. Citește PARK1 (P01) de la STM32 prin ST-LINK VCP, RTU v1.0, **Unit ID 1, 115200 baud, 8N1**. Folosește FC03, offset 0, șase registre. Nu comandă poarta, nu trimite scrieri MODBUS și refuză comenzile de business înainte de admitere. |
| `distributed-v2.1` | Profil separat, schema `0x0201`, cu gateway G și stațiile S1–S5, observație atomică FC04 de 37 de registre și comandă FC16 de nouă cuvinte. Firmware-ul STM32 v1.0 are altă hartă și o poartă logică partajată, deci nu poate fi folosit direct cu acest adaptor. |

Configurați profilul de diagnostic conform [LEGACY_READONLY.md din main](https://github.com/PSI-2026/STM32-Smart-Parking/blob/main/backend/LEGACY_READONLY.md).
Folosiți o bază SQLite separată pentru fiecare profil și păstrați un singur
proces cu acces la portul serial. Prospețimea raportată de profilul v1.0
se referă la comunicație. PARK2–PARK4, capacitatea și barierele distribuite
rămân necunoscute. Profilul autonom se dezvoltă pe o ramură separată.

## Verificări fizice pentru diagnosticul v1.0

1. Notați commit-urile, revizia plăcii, portul și configurația serială.
   Respectați [lista de acceptanță fizică](../docs/firmware/VALIDARE_HARDWARE.md)
   din main.
2. Observați PARK1 liber → ocupat → liber. Comparați valorile brute FC03
   cu indicația fizică și documentați starea cunoscută raportată.
3. Deconectați USB și verificați starea necunoscută. Reconectați și verificați
   revenirea raportării. Confirmați că traficul conține numai citiri FC03.
4. Păstrați cererile și răspunsurile brute, valorile decodate și verdictul.
   Testele RTU pe un flux TCP local și captura istorică a registrelor nu
   înlocuiesc acceptanța acestei versiuni pe placa fizică.

## Verificări condiționate pentru profilul distribuit

Folosiți acest profil cu firmware și topologie compatibile conform
[manifestului](contracts/modbus-parking.v2.json) și
[matricei de compatibilitate](../docs/firmware/COMPATIBILITATE_BACKEND.md).
Verificați întâi identitatea, boot-ul, secvența, prospețimea și măștile
FC04 pe toate nodurile. Verificați pierderea unei stații, pierderea
gateway-ului și invalidarea datelor vechi la reconectare.

Pe echipamentul țintă compatibil, verificați separat activarea FC06 HR4
la S3/S4, blocul FC16 de la HR0x0100, interblocările și expirarea lease-ului.
La pierderea răspunsului, verificați reconcilierea cu blocul original
fără retrimitere automată. Starea `done` a actuatorului nu dovedește
trecerea. Fără dovadă, sesiunea rămâne incertă, iar rezervarea nu se
eliberează automat. Aceste verificări nu fac parte din acceptanța de
diagnostic v1.0.
