// Tests Playwright du contrat fragment (AGENT SPEC §3, tâche P5) :
//
//   (a) #example=<valide>   → chargé, bandeau de métadonnées, autorun
//   (b) #example=<inconnu>  → état d'erreur prescrit, éditeur vide
//   (c) #code= round-trip   → décodé, fragment retiré, hashchange re-charge
//   (d) #code= corrompu     → erreur amicale, jamais d'écran blanc
//
// Plus la propriété §2.3 (50 entrées variées, decode∘encode = identité), le
// bouton Share bout-en-bout, la limite 64 Kio et la compatibilité `?code=`.

import { test, expect, type Page } from '@playwright/test';
import { gzipSync } from 'node:zlib';

/** Monaco est chargé depuis un CDN par @monaco-editor/react : pas d'import statique. */
type MonacoLike = typeof import('monaco-editor');

type WindowWithMonaco = Window & { monaco?: MonacoLike };

const APP = '/typr-playground.github.io/';
/**
 * Version absolue pour les `page.goto` avec `#fragment` : avec une URL
 * relative, Playwright résout contre baseURL ET PERD le fragment en route
 * (le hash n'arrive jamais à la page — vécu). strictPort épingle le 5173.
 */
const APP_URL = 'http://localhost:5173/typr-playground.github.io/';
const EXAMPLES_BASE =
  'https://raw.githubusercontent.com/we-data-ch/typr.github.io/main/static/examples';

const MANIFEST = [
  {
    id: 'test-id',
    title: 'Test Example',
    description: 'Loaded from a mocked manifest',
    typr_version: '0.7.0',
  },
];
const EXAMPLE_CODE = 'print("hello from example")\n';

/** `base64url(gzip(utf8(x)))`, miroir Node du codec navigateur (§2.3). */
function gzipBase64Url(text: string): string {
  return gzipSync(Buffer.from(text, 'utf8'))
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

/** `base64url(utf8(x))` brut — le repli sans compression du codec (§2.3). */
function rawBase64Url(text: string): string {
  return Buffer.from(text, 'utf8')
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

/** Manifeste + sources interceptés (P2 acceptance : « intercepted fetch »). */
async function mockExamplesApi(page: Page): Promise<void> {
  await page.route(`${EXAMPLES_BASE}/manifest.json`, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(MANIFEST),
    }),
  );
  await page.route(`${EXAMPLES_BASE}/src/*`, (route) => {
    const id = new URL(route.request().url()).pathname.split('/').pop()!;
    if (id === 'test-id.typr') {
      return route.fulfill({ status: 200, contentType: 'text/plain', body: EXAMPLE_CODE });
    }
    return route.fulfill({ status: 404, body: 'not found' });
  });
}

/**
 * WebR télécharge ~40 Mo de binaires R (webr.r-wasm.org + repo.r-wasm.org) au
 * boot de CHAQUE page — 9 tests en parallèle se saturaient mutuellement et
 * Monaco (petit, jsdelivr) mourait de faim. Les tests qui n'exécutent pas le
 * code n'ont pas besoin de WebR : on coupe le téléchargement, `initWebR`
 * échoue proprement (status 'error') et le reste de l'app fonctionne.
 * NE PAS appeler dans les tests qui attendent un run réel.
 */
async function blockWebRDownloads(page: Page): Promise<void> {
  await page.route('**://webr.r-wasm.org/**', (route) => route.abort());
  await page.route('**://repo.r-wasm.org/**', (route) => route.abort());
}


/**
 * Monaco expose ses modèles globalement une fois monté. Lecture NON bloquante
 * (null tant que Monaco n'est pas là) : c'est le poll d'`editorToBe` qui attend,
 * pas un `waitForFunction` interne — un appel bloquant emboîté dans
 * `expect.poll` dépasse systématiquement le budget de l'assertion.
 */
function readEditor(page: Page): Promise<string | null> {
  return page.evaluate(() => {
    const monaco = (window as WindowWithMonaco).monaco;
    const models = monaco?.editor?.getModels?.();
    return models && models.length > 0 ? models[0]!.getValue() : null;
  });
}

/** L'ingestion est asynchrone : on poll plutôt que de lire une valeur médiane. */
function editorToBe(page: Page, expected: string) {
  return expect
    .poll(() => readEditor(page), {
      message: `editor should contain ${JSON.stringify(expected)}`,
      // Monaco vient de jsdelivr (~4 Mo) : marge pour la contention parallèle.
      timeout: 30_000,
    })
    .toBe(expected);
}

test.describe('Fragments (AGENT SPEC §2)', () => {
  test('(a) #example=<valid> loads, shows the metadata banner, autoruns', async ({ page }) => {
    // Boot WebR complet → on s'accorde large.
    test.setTimeout(300_000);

    const consoleLogs: string[] = [];
    page.on('console', (msg) => consoleLogs.push(msg.text()));

    await mockExamplesApi(page);
    await page.goto(`${APP_URL}#example=test-id`);

    // P2 : code chargé + bandeau titre/description.
    await editorToBe(page, EXAMPLE_CODE);
    await expect(page.locator('.example-banner-title')).toHaveText('Test Example');
    await expect(page.locator('.example-banner-description')).toHaveText(
      'Loaded from a mocked manifest',
    );

    // P1 : le fragment est retiré de la barre d'adresse.
    expect(page.url()).not.toContain('#example=');

    // P4 : autorun — checked + executed sans aucun clic.
    await expect(page.locator('.output-result')).toContainText('hello from example', {
      timeout: 240_000,
    });

    // P4 : temps total jusqu'au premier affichage, mesuré et loggé.
    expect(
      consoleLogs.some((line) => line.includes('[typr-playground] time to first output')),
    ).toBe(true);
  });

  test('(a2) P1 acceptance: Back after a #example= load stays on a hash-less playground', async ({
    page,
  }) => {
    await blockWebRDownloads(page);
    await mockExamplesApi(page);
    // On part du playground nu pour avoir une entrée d'historique interne.
    await page.goto(APP);
    await page.evaluate(() => {
      window.location.hash = '#example=test-id+noautorun';
    });
    await editorToBe(page, EXAMPLE_CODE);
    expect(page.url()).not.toContain('#example=');

    await page.goBack();
    expect(page.url()).not.toContain('#example=');
    expect(page.url()).toContain(APP);
  });

  test('(b) #example=<unknown> shows the contract error with an empty editor', async ({ page }) => {
    await blockWebRDownloads(page);
    await mockExamplesApi(page);
    await page.goto(`${APP_URL}#example=not-an-example`);
    await expect(page.locator('.output-error')).toContainText('Unknown example not-an-example');
    await editorToBe(page, '');
    expect(page.url()).not.toContain('#');
  });

  test('(b2) #example=<valid id, network failure> shows the network/CORS error', async ({
    page,
  }) => {
    await blockWebRDownloads(page);
    await page.route(`${EXAMPLES_BASE}/**`, (route) => route.abort());
    await page.goto(`${APP_URL}#example=test-id`);
    await expect(page.locator('.output-error')).toContainText(
      'Could not load example (network/CORS)',
    );
    await editorToBe(page, '');
  });

  test("(c) #code= decodes, strips the fragment, and hashchange re-triggers loading", async ({
    page,
  }) => {
    const code = 'let x: int <- 42;\nprint(x)\n# comment with #hash and emoji 🎉';
    await blockWebRDownloads(page);
    await page.goto(`${APP_URL}#code=${gzipBase64Url(code)}+noautorun`);

    await editorToBe(page, code);
    expect(page.url()).not.toContain('#code=');

    // Édition du hash « à la main » dans la page ouverte → nouveau chargement.
    const second = 'print("second load")';
    await page.evaluate((payload) => {
      window.location.hash = `code=${payload}+noautorun`;
    }, gzipBase64Url(second));
    await editorToBe(page, second);
  });

  test('(d) corrupt #code= payload shows a friendly error, never a blank screen', async ({
    page,
  }) => {
    await blockWebRDownloads(page);
    await page.goto(`${APP_URL}#code=%%%corrupt%%%+noautorun`);
    await expect(page.locator('.output-error')).toContainText('corrupted or truncated');
    await editorToBe(page, '');
    // L'app reste vivante : le header répond toujours.
    await expect(page.getByTitle('Share code')).toBeVisible();
  });

  test('(d2) > 64 KB decoded payload is rejected with a friendly error', async ({ page }) => {
    const big = rawBase64Url('a'.repeat(70 * 1024));
    await blockWebRDownloads(page);
    await page.goto(`${APP_URL}#code=${big}+noautorun`);
    await expect(page.locator('.output-error')).toContainText('too large');
    await editorToBe(page, '');
  });

  test('P3 property: decode(encode(x)) === x for 50 varied inputs', async ({ page }) => {
    await blockWebRDownloads(page);
    await page.goto(APP);
    const failures = await page.evaluate(async () => {
      // Servi par le dev server Vite ; le `vite-ignore` évite toute résolution
      // statique (le chemin n'existe qu'à l'exécution, côté navigateur).
      const codecUrl = '/typr-playground.github.io/src/lib/codec.ts';
      const { encodePayload, decodePayload } = (await import(/* @vite-ignore */ codecUrl)) as {
        encodePayload: (code: string) => Promise<string>;
        decodePayload: (payload: string) => Promise<string>;
      };

      // Générateur déterministe (mulberry-like) pour des entrées reproductibles.
      let seed = 42;
      const rand = () => ((seed = (seed * 1664525 + 1013904223) | 0) >>> 0) / 2 ** 32;

      const pieces = [
        'let x: int <- 42;',
        '# comment',
        '#',
        '+',
        '=',
        '&',
        '?',
        '%',
        '"double"',
        "'single'",
        '\n',
        '\t',
        'éèêà',
        '🎉🚀💡',
        '日本語テキスト',
        '   ',
        '\\',
        'type Option<T> <- .Some(T) | .None;',
      ];

      const inputs: string[] = ['', 'a', '#', '🎉'];
      while (inputs.length < 50) {
        // Index 10 : le gros morceau unicode de ~10 Kio prescrit par la spec.
        const target = inputs.length === 10 ? 10 * 1024 : Math.floor(rand() * 500);
        let s = '';
        while (s.length < target) s += pieces[Math.floor(rand() * pieces.length)];
        inputs.push(s);
      }

      const bad: number[] = [];
      for (let i = 0; i < inputs.length; i++) {
        if ((await decodePayload(await encodePayload(inputs[i]!))) !== inputs[i]) bad.push(i);
      }
      return bad;
    });
    expect(failures).toEqual([]);
  });

  test('P3: Share button copies a #code= URL that restores the editor verbatim', async ({
    page,
    context,
  }) => {
    await blockWebRDownloads(page);
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.goto(APP);

    const code = 'print("share me 🎉")\n# with #hash + plus & equals=';
    await page.waitForFunction(() => {
      const monaco = (window as WindowWithMonaco).monaco;
      return (monaco?.editor?.getModels()?.length ?? 0) > 0;
    });
    await page.evaluate((value) => {
      (window as unknown as Window & { monaco: MonacoLike }).monaco.editor
        .getModels()[0]!
        .setValue(value);
    }, code);

    await page.getByTitle('Share code').click();
    // Feedback visuel (tooltip « copied »).
    await expect(page.getByTitle('Link copied to clipboard!')).toBeVisible();

    const url = await page.evaluate(() => navigator.clipboard.readText());
    expect(url).toContain(`${APP}#code=`);

    // Ouverture dans un contexte frais : contenu restauré à l'identique.
    // `+noautorun` évite d'attendre WebR — le décodage est ce qui est testé.
    const fresh = await context.newPage();
    await fresh.goto(`${url}+noautorun`);
    await editorToBe(fresh, code);
    await fresh.close();
  });

  test('compat: legacy ?code= (query, uncompressed) links still decode', async ({ page }) => {
    await blockWebRDownloads(page);
    const legacy = rawBase64Url('print("legacy link")');
    // `?code=` sans `?run=1` : protocole historique, pas d'autorun.
    await page.goto(`${APP}?code=${legacy}`);
    await editorToBe(page, 'print("legacy link")');
  });
});
