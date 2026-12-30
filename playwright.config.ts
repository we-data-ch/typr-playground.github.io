import { defineConfig, devices } from '@playwright/test';

/** Chemin de base du déploiement GitHub Pages (cf. `vite.config.ts`). */
const BASE_PATH = '/typr-playground.github.io/';

export default defineConfig({
  testDir: './tests',
  // Les tests P1/P3/P2 purs sont rapides ; le test d'autorun complet (P4) paie
  // le boot WebR (~30–90 s, voire plus) — il se ménage sa propre limite.
  timeout: 60_000,
  expect: { timeout: 15_000 },
  // Série, pas parallèle : chaque page fraîche télécharge Monaco (~4 Mo,
  // jsdelivr) au boot ; à 8–9 pages simultanées les téléchargements CDN se
  // saturaient mutuellement et des pages mouraient de faim (> 30 s) — flaky
  // par construction. En série, chaque page charge seule (~2–5 s) et la suite
  // est déterministe.
  workers: 1,
  forbidOnly: !!process.env.CI,
  // Suite lourde (boots réels webR + Monaco par contexte frais, ~24 tests) : une
  // assertion rate aléatoirement son timeout quand la machine est chargée — la
  // panne saute d'un test à l'autre (jamais deux fois au même endroit). Une
  // reprise rend les flakes transparentes; un vrai bug échoue les deux fois.
  retries: process.env.CI ? 2 : 1,
  reporter: process.env.CI ? 'github' : 'list',
  use: {
    baseURL: `http://localhost:5173${BASE_PATH}`,
    trace: 'retain-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    command: 'npm run dev -- --port 5173 --strictPort',
    url: `http://localhost:5173${BASE_PATH}`,
    reuseExistingServer: !process.env.CI,
    timeout: 60_000,
  },
});
