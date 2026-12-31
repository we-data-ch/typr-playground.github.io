import { test, expect } from '@playwright/test';

/**
 * Mode IDE (« Agent Spec — IDE Mode.md ») : bascule et buffer partagé, session
 * persistante et resets, panneaux Files/Environment/Terminal, cycle de vie projets
 * (gabarits, liens `#project=`, exemples galerie multi-fichiers T12).
 */

test.describe('IDE mode (AGENT SPEC §6)', () => {
  test('T1: toggle Playground ⇄ IDE preserves the editor content', async ({ page }) => {
    await page.goto('./');

    // Marqueur unique tapé dans l'éditeur du playground.
    const marker = 'let zz_marker_4951 <- 1;';
    await page.locator('.editor-panel .monaco-editor').click();
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.type(marker);

    // Bascule vers l'IDE : le contenu doit suivre (D7 : buffer partagé).
    await page.getByRole('tab', { name: 'IDE' }).click();
    await expect(page.locator('.ide-view')).toBeVisible();
    await expect(page.locator('.ide-toolbar')).toBeVisible();
    await expect(page.locator('.ide-view .view-lines')).toContainText(marker);

    // Console en lecture seule (D1) : état vide, aucune invite de saisie.
    await expect(page.locator('.ide-console-empty')).toBeVisible();

    // Retour au playground : contenu et onglet Output réapparaissent.
    await page.getByRole('tab', { name: 'Playground' }).click();
    await expect(page.locator('.editor-panel .view-lines')).toContainText(marker);
    await expect(page.getByRole('button', { name: 'Output' })).toBeVisible();
  });

  test('T1: Run/Examples buttons stay Playground-scoped; Reset is IDE-only', async ({ page }) => {
    await page.goto('./');
    await page.getByRole('tab', { name: 'IDE' }).click();
    // Le header ne montre plus le Run du playground…
    await expect(page.getByRole('button', { name: 'Examples' })).toBeHidden();
    // …mais la barre d'outils de l'IDE montre les deux actions de session (D8).
    await expect(page.locator('.ide-toolbar').getByRole('button', { name: 'Reset' })).toBeVisible();
    await expect(page.locator('.ide-toolbar').getByRole('button', { name: 'Run' })).toBeVisible();
  });

  test('T4: side panel shows Files / Environment tabs and collapses', async ({ page }) => {
    await page.goto('./');
    await page.getByRole('tab', { name: 'IDE' }).click();

    // Onglet Files par défaut ; avant le boot de webR, une note d'attente s'affiche.
    await expect(page.locator('.ide-side .ide-side-tab.active')).toHaveText('Files');
    await expect(page.locator('.ide-pane-note').first()).toContainText(/loading|Empty/i, { timeout: 30000 });

    // Bascule sur Environment : note d'attente ou table des objets.
    await page.locator('.ide-side .ide-side-tab', { hasText: 'Environment' }).click();
    await expect(page.locator('.ide-pane-note').first()).toContainText(/loading|No objects/i, { timeout: 30000 });

    // Repli du panneau latéral (D5) : bouton de réouverture dans la barre d'outils.
    await page.getByRole('button', { name: 'Collapse side panel' }).click();
    await expect(page.locator('.ide-side')).toBeHidden();
    await page.locator('.ide-toolbar').getByRole('button', { name: 'Panels' }).click();
    await expect(page.locator('.ide-side')).toBeVisible();
  });

  test('T7.4: package project populates only the Files pane; files open on click', async ({ page }) => {
    await page.goto('./');
    await page.getByRole('tab', { name: 'IDE' }).click();

    // Buffer script repérable, il doit survivre à l'aller-retour projet.
    const marker = 'let zz_project_guard <- 2;';
    await page.locator('.ide-view .monaco-editor').click();
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.type(marker);

    // Création d'un package via le vrai gabarit `typr new`.
    await page.getByRole('button', { name: 'New project' }).click();
    await page.getByLabel('Package name').fill('demopkg');
    await page.getByRole('button', { name: 'Create', exact: true }).click();

    // T10 : le fichier principal s'ouvre automatiquement à la création.
    await expect(page.locator('.ide-tab.active .ide-tab-name')).toHaveText('main.ty');
    await expect(page.locator('.ide-view .view-lines')).toContainText('Hello world');
    await expect(page.locator('.ide-project-label')).toHaveText('/demopkg/');
    await expect(page.locator('.ide-pane-body').first()).toContainText('demopkg', { timeout: 30000 });

    // Clic sur un autre fichier du panneau Files → ouverture en onglet (T7.3).
    await page.getByRole('button', { name: 'README.md', exact: true }).click();
    await expect(page.locator('.ide-tab.active .ide-tab-name')).toHaveText('README.md');

    // Ajout d'un fichier (bouton « + » toujours visible, T7.5) : module pré-rempli.
    await page.getByRole('button', { name: 'Create a new file' }).click();
    await page.getByLabel('New file path').fill('echo.ty');
    await page.keyboard.press('Enter');
    await expect(page.locator('.ide-tab.active .ide-tab-name')).toHaveText('echo.ty');
    await expect(page.locator('.ide-view .view-lines')).toContainText('module echo');

    // Fermeture → le script reste fermé (T9) mais son buffer survit : on le rouvre.
    await page.getByRole('button', { name: 'Close', exact: true }).click();
    await page.getByRole('button', { name: 'Open script.ty' }).click();
    await expect(page.locator('.ide-tab.active .ide-tab-name')).toHaveText('script.ty');
    await expect(page.locator('.ide-view .view-lines')).toContainText(marker);
  });

  test('T5: end-to-end project run — auto-reset, VFS sync, concat compile, Hello world', async ({ page }) => {
    test.setTimeout(120_000); // boot webR complet, comme le test d'autorun existant
    await page.goto('./');
    await page.getByRole('tab', { name: 'IDE' }).click();

    await page.getByRole('button', { name: 'New project' }).click();
    await page.getByLabel('Package name').fill('demopkg');
    await page.getByRole('button', { name: 'Create', exact: true }).click();

    // Le Run projet attend que webR soit prêt (bouton désactivé sinon).
    await page.locator('.ide-toolbar').getByRole('button', { name: 'Run project' }).click();

    // Trace de la séquence D8 : reset auto + synchro VFS…
    await expect(page.locator('.ide-console')).toContainText('session auto-reset, files synced to VFS', { timeout: 90_000 });
    // …puis l'exécution réelle du scaffold `typr new`.
    await expect(page.locator('.ide-console')).toContainText('Hello world', { timeout: 60_000 });

    // Le projet a été synchronisé : le panneau Files voit le dossier /demopkg/.
    await expect(page.locator('.ide-pane-body').first()).toContainText('demopkg', { timeout: 30_000 });
  });

  test('T7.1: Environment shows run variables and hides the TypR prelude', async ({ page }) => {
    test.setTimeout(150_000);
    await page.goto('./');
    await page.getByRole('tab', { name: 'IDE' }).click();
    await page.locator('.ide-view .monaco-editor').click();
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.type('let zz_env_check: int <- 41;\nprint(zz_env_check);');
    await expect(page.locator('.ide-chip-ready')).toBeVisible({ timeout: 90_000 });
    await page.locator('.ide-toolbar').getByRole('button', { name: 'Run file' }).click();
    await expect(page.locator('.ide-console')).toContainText('41', { timeout: 60_000 });

    // La variable de session apparaît — et le prélude (~200 fonctions) est filtré.
    await page.locator('.ide-side-tab', { hasText: 'Environment' }).click();
    await expect(page.locator('.ide-env-name', { hasText: 'zz_env_check' })).toBeVisible({ timeout: 30_000 });
    await expect(page.locator('.ide-env-name', { hasText: 'typr_' })).toHaveCount(0);
  });

  test('T7.5+T7.6: Run file keeps the session, Run project resets it; Reset wipes everything', async ({ page }) => {
    test.setTimeout(180_000);
    await page.goto('./');
    await page.getByRole('tab', { name: 'IDE' }).click();
    await expect(page.locator('.ide-chip-ready')).toBeVisible({ timeout: 90_000 });

    // Variable de session posée par un Run file…
    await page.locator('.ide-view .monaco-editor').click();
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.type('let zz_keep: int <- 7;\nprint(zz_keep);');
    await page.locator('.ide-toolbar').getByRole('button', { name: 'Run file' }).click();
    await expect(page.locator('.ide-console')).toContainText('Running script.ty', { timeout: 60_000 });
    await expect(page.locator('.ide-console')).not.toContainText('session auto-reset');

    // Projet ouvert → les DEUX boutons existent ; Run project reset automatiquement.
    await page.getByRole('button', { name: 'New project' }).click();
    await page.getByLabel('Package name').fill('demopkg');
    await page.getByRole('button', { name: 'Create', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Run file' })).toBeVisible();
    await page.getByRole('button', { name: 'Run project' }).click();
    await expect(page.locator('.ide-console')).toContainText('session auto-reset', { timeout: 90_000 });

    // zz_keep a disparu avec le reset auto : l'env ne le montre plus.
    await page.locator('.ide-side-tab', { hasText: 'Environment' }).click();
    await expect(page.locator('.ide-env-name', { hasText: 'zz_keep' })).toHaveCount(0);

    // Reset « tout » (T7.6) : VFS vidé, onglets fermés, projet fermé.
    await page.getByRole('button', { name: 'Reset' }).click();
    await expect(page.locator('.ide-console')).toContainText('Reset everything', { timeout: 30_000 });
    await page.locator('.ide-side-tab', { hasText: 'Files' }).click();
    await expect(page.locator('.ide-pane-body').first()).toContainText('Empty directory', { timeout: 30_000 });
    await expect(page.locator('.ide-tab', { hasText: 'main.ty' })).toHaveCount(0);
  });

  test('T7.7: terminal — R eval persists in session, builtins manage files, typr check', async ({ page }) => {
    test.setTimeout(180_000);
    await page.goto('./');
    await page.getByRole('tab', { name: 'IDE' }).click();
    await expect(page.locator('.ide-chip-ready')).toBeVisible({ timeout: 90_000 });

    await page.getByRole('tab', { name: 'Terminal' }).click();
    const input = page.locator('.ide-terminal-input');

    // Éval R avec autoprint façon console…
    await input.fill('print(6*7)');
    await input.press('Enter');
    await expect(page.locator('.ide-terminal-body')).toContainText('42', { timeout: 30_000 });
    // …et persistance dans la session (visible côté Environment / prochaine commande).
    await input.fill('zz_term <- 5');
    await input.press('Enter');
    await input.fill('print(zz_term + 1)');
    await input.press('Enter');
    await expect(page.locator('.ide-terminal-body')).toContainText('6', { timeout: 30_000 });

    // Builtins fichiers : touch puis ls, reflété dans le panneau Files.
    await input.fill('mkdir termdir');
    await input.press('Enter');
    await input.fill('touch termdir/hello.txt');
    await input.press('Enter');
    await input.fill('ls termdir');
    await input.press('Enter');
    await expect(page.locator('.ide-terminal-body')).toContainText('hello.txt', { timeout: 15_000 });
    await page.locator('.ide-side-tab', { hasText: 'Files' }).click();
    await expect(page.locator('.ide-pane-body').first()).toContainText('termdir', { timeout: 15_000 });

    // typr check sur un fichier créé via le strip « + » (module syntaxiquement OK).
    await page.getByRole('button', { name: 'Create a new file' }).click();
    await page.getByLabel('New file path').fill('echo.ty');
    await page.keyboard.press('Enter');
    await page.getByRole('tab', { name: 'Terminal' }).click();
    await input.fill('typr check echo.ty');
    await input.press('Enter');
    await expect(page.locator('.ide-terminal-body')).toContainText('no diagnostics', { timeout: 30_000 });
  });

  test('T8a: after Reset, Run file creates env vars again; runs focus the Console', async ({ page }) => {
    test.setTimeout(180_000);
    await page.goto('./');
    await page.getByRole('tab', { name: 'IDE' }).click();
    await expect(page.locator('.ide-chip-ready')).toBeVisible({ timeout: 90_000 });

    // Reset, puis run : la session doit recréer la variable (bug de la review).
    await page.getByRole('button', { name: 'Reset' }).click();
    await expect(page.locator('.ide-console')).toContainText('Reset everything', { timeout: 30_000 });
    await page.locator('.ide-view .monaco-editor').click();
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.type('let zz_after_reset: int <- 3;');

    // T8 : un run ramène le focus sur la Console même depuis l'onglet Terminal.
    await page.getByRole('tab', { name: 'Terminal', exact: true }).click();
    await page.getByRole('button', { name: 'Run file' }).click();
    await expect(page.locator('.ide-bottom .ide-side-tab.active')).toHaveText('Console', { timeout: 30_000 });

    await page.locator('.ide-side .ide-side-tab', { hasText: 'Environment' }).click();
    await expect(page.locator('.ide-env-name', { hasText: 'zz_after_reset' })).toBeVisible({ timeout: 30_000 });
  });

  test('T8b: script.ty lives in the Files pane; deleting it closes the tab', async ({ page }) => {
    test.setTimeout(120_000);
    await page.goto('./');
    await page.getByRole('tab', { name: 'IDE' }).click();
    await expect(page.locator('.ide-chip-ready')).toBeVisible({ timeout: 90_000 });

    // Le script est matérialisé sur disque : visible sans aucun run (T8).
    await expect(page.locator('.ide-pane-body').first()).toContainText('script.ty', { timeout: 30_000 });

    // Suppression depuis le panneau Files : l'onglet script se ferme, l'état vide propose de le rouvrir.
    await page.getByRole('button', { name: 'Delete script.ty' }).click();
    await expect(page.locator('.ide-editor-empty')).toBeVisible({ timeout: 15_000 });
    await page.getByRole('button', { name: 'Open script.ty' }).click();
    await expect(page.locator('.ide-tab.active .ide-tab-name')).toHaveText('script.ty');
  });

  test('T8c: package name is validated; New project wipes leftover files; Close deletes the folder', async ({ page }) => {
    test.setTimeout(180_000);
    await page.goto('./');
    await page.getByRole('tab', { name: 'IDE' }).click();
    await expect(page.locator('.ide-chip-ready')).toBeVisible({ timeout: 90_000 });

    // Nom invalide (tiret) : message + bouton désactivé, aucun projet créé.
    await page.getByRole('button', { name: 'New project' }).click();
    await page.getByLabel('Package name').fill('my-pkg');
    await expect(page.locator('.ide-popover-error')).toContainText('only letters, digits and dots');
    await expect(page.getByRole('button', { name: 'Create', exact: true })).toBeDisabled();
    await page.getByLabel('Package name').fill('valid.pkg');
    await page.getByRole('button', { name: 'Create', exact: true }).click();
    await expect(page.locator('.ide-project-label')).toHaveText('/valid.pkg/');
    // T9 : New project ferme aussi l'onglet script (table rase complète) ;
    // T10 : mais le main.ty du gabarit est ouvert automatiquement.
    await expect(page.locator('.ide-tab', { hasText: 'script.ty' })).toHaveCount(0);
    await expect(page.locator('.ide-tab.active .ide-tab-name')).toHaveText('main.ty');

    // Fichier résiduel créé hors projet, puis New project : tout doit disparaître.
    await page.getByRole('button', { name: 'Create a new file' }).click();
    await page.getByLabel('New file path').fill('leftover.ty');
    await page.keyboard.press('Enter');
    await page.getByRole('button', { name: 'New project' }).click();
    await page.getByLabel('Package name').fill('second.pkg');
    await page.getByRole('button', { name: 'Create', exact: true }).click();
    await expect(page.locator('.ide-pane-body').first()).toContainText('second.pkg', { timeout: 30_000 });
    // Synchros d'arrière-plan : un rafraîchissement explicite avant les assertions
    // négatives — sinon l'ordre de la suite peut montrer un état transitoire (flake).
    await page.getByRole('button', { name: 'Refresh files' }).click();
    await expect(page.locator('.ide-pane-body').first()).not.toContainText('leftover.ty');
    await expect(page.locator('.ide-pane-body').first()).not.toContainText('valid.pkg');

    // Close project : le dossier est supprimé du disque (T8).
    await page.getByRole('button', { name: 'Close', exact: true }).click();
    await page.getByRole('button', { name: 'Refresh files' }).click();
    await expect(page.locator('.ide-pane-body').first()).not.toContainText('second.pkg', { timeout: 30_000 });
  });

  test('T9: create files/folders inside folders', async ({ page }) => {
    test.setTimeout(120_000);
    await page.goto('./');
    await page.getByRole('tab', { name: 'IDE' }).click();
    await expect(page.locator('.ide-chip-ready')).toBeVisible({ timeout: 90_000 });

    // Dossier parent via les actions du panneau, puis création à l'intérieur.
    await page.getByRole('button', { name: 'New folder', exact: true }).click();
    await page.getByLabel('New folder name').fill('parent');
    await page.getByRole('button', { name: 'Create', exact: true }).click();
    await expect(page.locator('.ide-pane-body').first()).toContainText('parent', { timeout: 15_000 });

    await page.getByRole('button', { name: 'New file inside parent' }).click();
    await expect(page.locator('.ide-vfs-new-prefix')).toHaveText('~/parent/');
    await page.getByLabel('New file name').fill('child.ty');
    await page.getByRole('button', { name: 'Create', exact: true }).click();
    await expect(page.locator('.ide-pane-body').first()).toContainText('child.ty', { timeout: 15_000 });

    // Sous-dossier dans le dossier.
    await page.getByRole('button', { name: 'New folder inside parent' }).click();
    await page.getByLabel('New folder name').fill('sub');
    await page.getByRole('button', { name: 'Create', exact: true }).click();
    await expect(page.locator('.ide-pane-body').first()).toContainText('sub', { timeout: 15_000 });
  });

  test('T8d: rename retargets the open tab; non-TypR run is refused; ZIP downloads', async ({ page }) => {
    test.setTimeout(150_000);
    await page.goto('./');
    await page.getByRole('tab', { name: 'IDE' }).click();
    await expect(page.locator('.ide-chip-ready')).toBeVisible({ timeout: 90_000 });

    // Fichier non-TypR : Run file refuse poliment (T8).
    await page.getByRole('button', { name: 'Create a new file' }).click();
    await page.getByLabel('New file path').fill('notes.md');
    await page.keyboard.press('Enter');
    await page.getByRole('button', { name: 'Run file' }).click();
    await expect(page.locator('.ide-console')).toContainText('is not a TypR file', { timeout: 15_000 });

    // Renommage depuis le panneau : l'onglet ouvert suit le nouveau nom (T8).
    await page.getByRole('button', { name: 'Rename notes.md' }).click();
    await page.getByLabel('Rename to').fill('guide.md');
    await page.getByRole('button', { name: 'Confirm rename' }).click();
    await expect(page.locator('.ide-tab.active .ide-tab-name')).toHaveText('guide.md', { timeout: 15_000 });
    await expect(page.locator('.ide-pane-body').first()).toContainText('guide.md');

    // Export ZIP du VFS complet (T8).
    const downloadPromise = page.waitForEvent('download', { timeout: 30_000 });
    await page.getByRole('button', { name: 'Download ZIP of all files' }).click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toBe('typr-vfs.zip');
  });

  test('T9b: tab-strip create opens the tab instantly; invalid names show an error', async ({ page }) => {
    test.setTimeout(120_000);
    await page.goto('./');
    await page.getByRole('tab', { name: 'IDE' }).click();
    await expect(page.locator('.ide-chip-ready')).toBeVisible({ timeout: 90_000 });

    // Nom invalide : message visible, rien ne se crée (T9 sécurité + feedback).
    await page.getByRole('button', { name: 'Create a new file' }).click();
    await page.getByLabel('New file path').fill('../outside.ty');
    await page.keyboard.press('Enter');
    await expect(page.locator('.ide-add-file-error')).toContainText('invalid name');
    await page.keyboard.press('Escape');

    // Le formulaire reste DANS la fenêtre (bug T10 : il partait hors écran à x<0).
    await page.getByRole('button', { name: 'Create a new file' }).click();
    const popBox = await page.locator('.ide-add-file input').boundingBox();
    expect(popBox).not.toBeNull();
    expect(popBox!.x).toBeGreaterThanOrEqual(0);

    // Clic ailleurs : le formulaire se referme tout seul (T10).
    await page.locator('.ide-console').click({ position: { x: 20, y: 20 } });
    await expect(page.locator('.ide-add-file')).toBeHidden();
    await page.getByRole('button', { name: 'Create a new file' }).click();
    await expect(page.locator('.ide-add-file input')).toBeFocused();

    // Nom valide : l'onglet s'ouvre immédiatement, l'éditeur montre le squelette module.
    await page.getByLabel('New file path').fill('insta.ty');
    await page.keyboard.press('Enter');
    await expect(page.locator('.ide-tab.active .ide-tab-name')).toHaveText('insta.ty');
    await expect(page.locator('.ide-view .view-lines')).toContainText('module insta');
    // …et le disque rattrape : le panneau Files le liste une fois la synchro faite.
    await expect(page.locator('.ide-pane-body').first()).toContainText('insta.ty', { timeout: 30_000 });

    // Gabarit Empty : le fichier s'appelle main.ty (T9).
    await page.getByRole('button', { name: 'New project' }).click();
    await page.getByRole('button', { name: /Empty/ }).click();
    await expect(page.locator('.ide-pane-body').first()).toContainText('main.ty', { timeout: 30_000 });
    await expect(page.locator('.ide-pane-body').first()).not.toContainText('main.typr');
  });

  test('T11: #project= link opens the IDE with files, main open, autorun by default', async ({ page }) => {
    test.setTimeout(150_000);
    await page.goto('./');
    const hash = await page.evaluate(async () => {
      const payload = {
        name: 'gallery.demo',
        files: [
          { path: 'main.ty', content: 'print("project link ran");' },
          { path: 'notes/readme.md', content: '# hi' },
        ],
      };
      const bytes = new TextEncoder().encode(JSON.stringify(payload));
      const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream('gzip'));
      const gz = new Uint8Array(await new Response(stream).arrayBuffer());
      let bin = '';
      for (const b of gz) bin += String.fromCharCode(b);
      return '#project=' + btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    });

    await page.goto('./' + hash);
    // L'IDE s'ouvre directement, projet chargé, main actif (T11).
    await expect(page.locator('.ide-view')).toBeVisible({ timeout: 30_000 });
    await expect(page.locator('.ide-project-label')).toHaveText('/gallery.demo/');
    await expect(page.locator('.ide-tab.active .ide-tab-name')).toHaveText('main.ty');
    await expect(page.locator('.ide-console')).toContainText('Loaded project link gallery.demo/', { timeout: 30_000 });

    // Autorun par défaut : le projet tourne tout seul une fois webR prêt.
    await expect(page.locator('.ide-console')).toContainText('project link ran', { timeout: 90_000 });
    // Synchro VFS : le dossier du projet apparaît dans le panneau Files.
    await expect(page.locator('.ide-pane-body').first()).toContainText('gallery.demo', { timeout: 30_000 });
  });

  test('T11: #project= ...+noautorun loads without running', async ({ page }) => {
    test.setTimeout(90_000);
    await page.goto('./');
    const hash = await page.evaluate(async () => {
      const payload = { files: [{ path: 'main.ty', content: 'print("should not run");' }] };
      const bytes = new TextEncoder().encode(JSON.stringify(payload));
      const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream('gzip'));
      const gz = new Uint8Array(await new Response(stream).arrayBuffer());
      let bin = '';
      for (const b of gz) bin += String.fromCharCode(b);
      return '#project=' + btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '') + '+noautorun';
    });

    await page.goto('./' + hash);
    await expect(page.locator('.ide-view')).toBeVisible({ timeout: 30_000 });
    // Nom absent → fallback « linked.project ».
    await expect(page.locator('.ide-project-label')).toHaveText('/linked.project/');
    await expect(page.locator('.ide-console')).toContainText('Loaded project link linked.project/', { timeout: 30_000 });
    await expect(page.locator('.ide-console')).not.toContainText('should not run');
  });

  test('T11: corrupt and malformed #project= payloads show friendly errors', async ({ page }) => {
    await page.goto('./#project=!!!not-base64!!!');
    await expect(page.locator('.output-error, .ide-console')).toContainText(/corrupted|truncated|not valid JSON/i, { timeout: 30_000 });

    await page.goto('./');
    const badHash = await page.evaluate(async () => {
      const bytes = new TextEncoder().encode(JSON.stringify({ nope: true }));
      const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream('gzip'));
      const gz = new Uint8Array(await new Response(stream).arrayBuffer());
      let bin = '';
      for (const b of gz) bin += String.fromCharCode(b);
      return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    });
    await page.goto('./#project=' + badHash);
    await expect(page.locator('.output-error, .ide-console')).toContainText(/no files/i, { timeout: 30_000 });
  });

  test('T12: #example=<project-id> loads the tree into the IDE (mocked gallery)', async ({ page }) => {
    await page.route('**/manifest.json', (route) =>
      route.fulfill({
        json: [{
          id: 'multi.demo', title: 'Multi-file demo', description: 'a project from the gallery',
          typr_version: '0.7.2', type: 'project', open: undefined,
          files: ['main.ty', 'mod/util.ty', 'data/values.txt'],
        }],
      }),
    );
    await page.route('**/src/multi.demo/**', (route) => {
      const url = route.request().url();
      const path = url.split('/src/multi.demo/')[1];
      const bodies: Record<string, string> = {
        'main.ty': 'print("gallery project loaded");',
        'mod/util.ty': 'module util { @pub let id <- fn(x: num): num { x }; };',
        'data/values.txt': '1,2,3',
      };
      const body = bodies[path];
      if (body === undefined) return route.fulfill({ status: 404, body: 'nope' });
      return route.fulfill({ status: 200, body });
    });
    await page.goto('./#example=multi.demo+noautorun');

    // L'IDE s'ouvre : projet importé, main actif, note de chargement avec le titre.
    await expect(page.locator('.ide-view')).toBeVisible({ timeout: 30_000 });
    await expect(page.locator('.ide-project-label')).toHaveText('/multi.demo/');
    await expect(page.locator('.ide-tab.active .ide-tab-name')).toHaveText('main.ty');
    await expect(page.locator('.ide-console')).toContainText('Loaded example "Multi-file demo"', { timeout: 30_000 });

    // L'arbre complet est synchronisé : dossiers mod/ et data/ visibles côté Files.
    await expect(page.locator('.ide-pane-body').first()).toContainText('multi.demo', { timeout: 30_000 });
    await expect(page.locator('.ide-pane-body').first()).toContainText('mod');
    await expect(page.locator('.ide-pane-body').first()).toContainText('data');

    // Le contenu du main est bien celui de la « galerie ».
    await expect(page.locator('.ide-view .view-lines')).toContainText('gallery project loaded');
  });

  test('T12: gallery project with a missing file shows a friendly error', async ({ page }) => {
    // Un fichier listé n'existe pas côté site.
    await page.route('**/manifest.json', (route) =>
      route.fulfill({
        json: [{
          id: 'broken.demo', title: 'Broken', description: 'x', typr_version: '0.7.2',
          type: 'project', files: ['main.ty', 'missing.txt'],
        }],
      }),
    );
    await page.route('**/src/broken.demo/**', (route) => {
      const path = route.request().url().split('/src/broken.demo/')[1];
      if (path === 'missing.txt') return route.fulfill({ status: 404, body: 'nope' });
      return route.fulfill({ status: 200, body: 'print(1);' });
    });
    await page.goto('./#example=broken.demo');
    await expect(page.locator('.output-error')).toContainText('Missing file missing.txt in example broken.demo', { timeout: 30_000 });
  });

  test('T12: gallery project with a bad manifest shows a friendly error', async ({ page }) => {
    // Page FRAÎCHE par cas : le cache de manifeste est module-côté et survit à un
    // goto « même URL + hash différent » (le document n'y est pas rechargé).
    await page.route('**/manifest.json', (route) =>
      route.fulfill({
        json: [{ id: 'busted', title: 'Busted', description: 'x', typr_version: '0.7.2', type: 'project', files: 'nope' }],
      }),
    );
    await page.goto('./#example=busted');
    await expect(page.locator('.output-error')).toContainText('Malformed project example busted', { timeout: 30_000 });
  });

  test('T12: gallery project autoruns through real webR', async ({ page }) => {
    test.setTimeout(150_000);
    await page.route('**/manifest.json', (route) =>
      route.fulfill({
        json: [{
          id: 'run.demo', title: 'Runnable', description: 'x', typr_version: '0.7.2',
          type: 'project', files: ['main.ty'],
        }],
      }),
    );
    await page.route('**/src/run.demo/main.ty', (route) =>
      route.fulfill({ status: 200, body: 'print("remote project ran");' }),
    );

    await page.goto('./#example=run.demo'); // autorun par défaut
    await expect(page.locator('.ide-view')).toBeVisible({ timeout: 30_000 });
    await expect(page.locator('.ide-console')).toContainText('session auto-reset', { timeout: 90_000 });
    await expect(page.locator('.ide-console')).toContainText('remote project ran', { timeout: 90_000 });
  });
});


