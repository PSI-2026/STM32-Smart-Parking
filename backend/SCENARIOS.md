# Scenarii critice și dovezi

Scenariile de mai jos sunt verificări software. Testele hardware reale sunt
predate separat lui Mert. Comenzile se rulează conform [HANDOFF.md](HANDOFF.md).

| Scenariu | Criteriu | Dovadă automată |
| --- | --- | --- |
| Autentificare și rol | Fără token: 401; viewer nu scrie: 403; ID-ul nu este rezervat. | test_security.py; verify_handoff.py: authentication-before-admission. |
| Intrare/plată/ieșire | Sesiunea și ocuparea se schimbă numai după dovadă; la ieșire senzorul revine liber. | test_simulator.py: test_timed_entry_payment_exit_and_persistent_physical_state; verify_handoff.py: entry-payment-exit-and-replay; frontend/e2e/parking.spec.ts. |
| Parcare plină | Ultima capacitate nu se dublează; a cincea intrare este refuzată. | test_simulator.py: test_full_parking_rejects_fifth_vehicle_and_replay_never_adds_a_car; verify_handoff.py: full-parking. |
| Intrări simultane | Verificarea capacității și claim-ul sunt atomice, fără suprarezervare. | test_parking.py: test_concurrent_admission_processing_and_payment verifică exact ultima capacitate; verify_handoff.py: simultaneous-entries-final-space verifică două cereri HTTP concurente pentru ultimul loc, cu o singură sesiune și un singur claim. |
| Plată repetată | Replay și o altă cerere de plată nu taxează din nou sesiunea. | test_parking.py: test_duplicate_plate_and_parallel_payments; verify_handoff.py: entry-payment-exit-and-replay. |
| Ieșire neplătită | PAYMENT_REQUIRED persistent; plata ulterioară nu transformă replay-ul refuzului în autorizare. | test_parking.py: test_unpaid_exit_cannot_be_revived_by_replay_after_payment; verify_handoff.py: entry-payment-exit-and-replay. |
| Restart cu o comandă în așteptare | Comanda rămâne cu același ID, trece din executing în unknown, fără retrimitere sau confirmare de trecere. Claim-ul rămâne rezervat și capacitatea disponibilă rămâne necunoscută până la reconciliere. | verify_handoff.py: pending-command-restart-without-resend, cu trecerea automată dezactivată. |
| Răspuns pierdut | Clientul HTTP își regăsește comanda prin citire, iar adaptorul MODBUS reconciliază FC16 fără retrimitere. | Playwright simulează separat pierderea răspunsului POST. test_modbus.py verifică pierderea răspunsului MODBUS (TCP și ADU RTU), fără UART fizic. |
| Nod sau gateway indisponibil | Date null/UNKNOWN, capacitate necunoscută, fără locuri libere inventate. | test_modbus_history.py; test_simulator.py: test_node_loss_and_gateway_loss_publish_unknown_until_reconnected; verify_handoff.py: unavailable-node-and-gateway. |
| Restart | Păstrează plata, sesiunea și idempotenta; sent incert nu este retrimis; prepared netrimis se recuperează separat. | test_parking.py, test_simulator.py; verify_handoff.py: restart-preserves-session-payment-and-replay și pending-command-restart-without-resend. |
| Prospețime/boot/wrap | Cache-ul nu redevine valid dintr-un boot depășit sau candidat expirat. | test_modbus_history.py, inclusiv invalidarea imediată a cache-ului și persistarea primului cadru din boot nou. |
| Contract HTTP și erori | Aliasuri stricte, erori uniforme, 202 nou/200 replay/409 conflict; UTF-8 invalid 422 și 405 păstrează Allow. | test_api.py, test_contracts.py, export_contracts.py --check. |

În scenariul HTTP pentru ultimul loc, simulatorul pornește cu trei locuri
ocupate. Cele două cereri sunt admise concurent prin HTTP, apoi procesate
în același ciclu, înaintea trecerii. Prima obține claim-ul, iar a doua
primește `INTERLOCK_ACTIVE` deoarece banda are o comandă nerezolvată.
Scenariul separat cu patru locuri ocupate și bariera închisă verifică
`PARKING_FULL`. Testul dedicat din `test_parking.py` verifică atomitatea
direct la nivelul serviciului.

Scenariile de restart rulează pe simulatorul backend. Diagnosticul
`hybrid-v1-readonly` din main are teste separate pentru PARK1, FC03, Unit ID 1
și izolarea comenzilor de business. Profilul distribuit v2.1 are altă
hartă și topologie. Testele software nu validează comunicația fizică.

[validation/step8.json](validation/step8.json) păstrează raportul istoric din
23 noiembrie. Pentru o rulare nouă salvați separat raportul cu `--report`.
