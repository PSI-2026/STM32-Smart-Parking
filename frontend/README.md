# Smart Parking — frontend HTTP

Dashboard React + TypeScript + Vite în limba română, destinat monitorizării.
Datele parcării se citesc din backend prin cereri HTTP `GET`.
Profilul hardware `hybrid-v1-readonly` afișează separat senzorul fizic P01,
cu actualizare periodică și expirare locală. P02–P04 și capacitatea rămân
necunoscute; accesul, plata și sesiunile sunt dezactivate. Configurarea plăcii
și limitele observației sunt în [LEGACY_READONLY.md](../backend/LEGACY_READONLY.md).

## Pornire

1. Instalați și porniți backend-ul conform [README](../backend/README.md).
2. Configurați un token pe backend conform [SECURITY](../backend/SECURITY.md).
3. Din `frontend`, cu Node.js 22.12+:

```sh
npm ci
npm run dev
```

Deschideți http://127.0.0.1:5173 și introduceți tokenul în „Token de acces”.
Tokenul rămâne numai în memorie, nu este salvat în browser storage și nu
se pune într-o variabilă VITE_* sau în surse. La reîncărcare se introduce
din nou. Un token cu rolul `viewer` este suficient pentru dashboard.

Proxy-ul Vite transmite /api către BACKEND_URL (implicit
http://127.0.0.1:8000). Exemplul .env.example configurează doar adresa.
Pe Windows se poate folosi npm.cmd dacă politica PowerShell blochează npm.

## Comportament

- Dashboard-ul reîncarcă snapshot-ul la fiecare 500 ms și validează
  răspunsurile după schema OpenAPI. La pornire sau când API-ul este
  indisponibil, afișează starea conexiunii.
- Locurile, barierele, capacitatea, stațiile, tariful și plățile reflectă
  răspunsurile API. Observațiile expirate apar ca necunoscute.
- Intrarea, plata, ieșirea și simularea se execută prin API-ul backend.
  Dashboard-ul afișează rezultatele primite la următoarea actualizare.
- Istoricul sesiunilor se încarcă paginat. Jurnalul se poate filtra, iar
  exportul JSON include evenimentele și comenzile recente din snapshot.

## Verificare

```sh
npm test
npm run build
```

Pentru E2E, instalați întâi backend/.venv și Chromium în cache-ul proiectului.
Din frontend, în PowerShell:

```powershell
$env:PLAYWRIGHT_BROWSERS_PATH = 'node_modules/.cache/ms-playwright'
npx playwright install chromium
npm run test:e2e
```

În shell POSIX:

```sh
PLAYWRIGHT_BROWSERS_PATH=node_modules/.cache/ms-playwright npx playwright install chromium
npm run test:e2e
```

Testele pornesc singure două API-uri FastAPI pe baze temporare și două
servere Vite (porturi 18000/18001 și 15173/15174). Nu reutilizează servere
existente și nu deschid adaptoare fizice. Un token aleator este creat doar
pentru procesele testului. Clientul de test trimite intrarea, plata și
ieșirea către simulatorul backend, iar browserul verifică rezultatele prin
`GET`. Testele acoperă și lipsa datelor în modul hardware sau la întreruperea API-ului.

Pe Windows, mediul de execuție trebuie să permită Playwright să oprească
procesele temporare pe care le pornește. CI rulează E2E pe Ubuntu.

## Proveniență

Dashboard-ul de bază provine din feature/frontend-dashboard,
revizia 5972a3e4beeeaaf52c062f684cc55d5074d20165. Matricea integrării inițiale este în
[frontend-compatibility.md](../backend/contracts/frontend-compatibility.md).
