// Carnet QA Excalidraw (UPSTREAM.md, fonctionnalité mcp-app-panel) : joue les cas (a) à (e) sur la
// prod avec le compte SnotraDev, par la session de l'outil qa-connexion, sous un ou plusieurs moteurs.
//
//   node scripts/snotra-qa-excalidraw.mjs <dossier de sortie> [firefox] [chromium] [webkit]
//
// Rend un verdict par cas et par moteur (vert, rouge, non joué) dans <dossier>/verdicts.json, avec
// une capture par cas. Une session expirée arrête tout : seule Yvonnick relance la connexion.
// Le cas (e) demande un lien de partage : il n'est joué qu'avec QA_EXCALIDRAW_SHARE=1.
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/** The folder of the qa-connexion tool (navigateur.mjs, session.mjs), read when the run starts. */
const QA_TOOL_VARIABLE = 'QA_CONNEXION_DIR';

/** The qa-connexion folder named by `QA_CONNEXION_DIR`; a clear error when it is not set. */
export function qaToolDirectory(env = process.env) {
  const directory = env[QA_TOOL_VARIABLE]?.trim();
  if (!directory) {
    throw new Error(
      `${QA_TOOL_VARIABLE} n'est pas posée : elle doit nommer le dossier de l'outil qa-connexion (navigateur.mjs, session.mjs), par exemple ${QA_TOOL_VARIABLE}=C:/chemin/vers/qa-connexion`,
    );
  }
  return directory.replace(/\\/g, '/').replace(/\/$/, '');
}
const PROMPT =
  'QA Excalidraw : dessine-moi un schéma Excalidraw simple, un navigateur, un serveur et une base de données reliés par des flèches.';
const CONVERSATION_TITLE = 'QA Excalidraw';
const REPLY_TIMEOUT_MS = 240_000;
const FRAME_TIMEOUT_MS = 90_000;
const PERSIST_WAIT_MS = 3_500;
const WIDTH_TOLERANCE_PX = 2;

/** Console lines that mean the defects of the 24/12, whatever the engine prints around them. */
export const FIREFOX_DEFECTS = [/MessageEvent constructor/i, /Failed to parse message/i];

export function consoleFaults(lines) {
  return lines
    .map((line) => line.replace(/\s+/g, ' ').slice(0, 240))
    .filter((line) => /TypeError/.test(line) || FIREFOX_DEFECTS.some((rule) => rule.test(line)));
}

/** The frame of the MCP App whose document matches `selector`, searched through nested frames. */
export async function findAppFrame(
  page,
  selector,
  { timeoutMs = FRAME_TIMEOUT_MS, except = [] } = {},
) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    for (const frame of page.frames()) {
      if (except.includes(frame) || frame === page.mainFrame()) continue;
      const found = await frame
        .evaluate((query) => document.querySelector(query) != null, selector)
        .catch(() => false);
      if (found) return frame;
    }
    await page.waitForTimeout(500);
  }
  return null;
}

/** Width of the thread block of the App against the column that holds it, in pixels. */
export async function measureThreadWidth(page) {
  return page.evaluate(() => {
    const frame = document.querySelector('[data-mcp-app-view] iframe[data-sandbox-url]');
    if (!frame) return null;
    const block = frame.parentElement.getBoundingClientRect().width;
    const column = frame.closest('[data-mcp-app-view]').getBoundingClientRect().width;
    return { block: Math.round(block), column: Math.round(column) };
  });
}

export function widthVerdict(measure) {
  if (measure == null) return { verdict: 'rouge', detail: "pas de bloc d'app dans le fil" };
  const gap = measure.column - measure.block;
  return {
    verdict: Math.abs(gap) <= WIDTH_TOLERANCE_PX ? 'vert' : 'rouge',
    detail: `bloc ${measure.block} px, colonne ${measure.column} px`,
  };
}

/** Elements the editor saved in the App's storage (`excalidraw:<id>`), deleted ones aside. */
export async function savedElementCount(frame) {
  return frame.evaluate(() => {
    let count = null;
    for (let index = 0; index < localStorage.length; index += 1) {
      const key = localStorage.key(index);
      if (!key || !key.startsWith('excalidraw:')) continue;
      try {
        const elements = JSON.parse(localStorage.getItem(key) ?? '[]');
        if (Array.isArray(elements))
          count = elements.filter((element) => !element.isDeleted).length;
      } catch {
        /* une valeur illisible ne compte pas */
      }
    }
    return count;
  });
}

async function launch(engine) {
  const require = createRequire('C:/Users/friny/Documents/Workspace/snotra/package.json');
  const playwright = require('playwright');
  if (engine === 'firefox')
    return playwright.firefox.launch({ channel: 'moz-firefox', headless: true });
  if (engine === 'webkit') return playwright.webkit.launch({ headless: true });
  const { launchBrowser } = await import(`file:///${qaToolDirectory()}/navigateur.mjs`);
  return launchBrowser();
}

/** Renames the open conversation: its sidebar row carries the id of the page address. */
export async function renameConversation(page) {
  const id = new URL(page.url()).pathname.split('/c/')[1];
  if (!id || id === 'new') return 'pas de conversation ouverte';
  const row = page.locator(`[data-testid="convo-item"][data-conversation-id="${id}"]`);
  if ((await row.count()) === 0) return `ligne ${id} introuvable dans la barre latérale`;
  await row.hover();
  await row.getByRole('button', { name: /conversation menu options|options du menu/i }).click();
  await page.getByRole('menuitem', { name: /renommer|rename/i }).click();
  const input = row.locator('input').first();
  await input.fill(CONVERSATION_TITLE);
  await input.press('Enter');
  await page.waitForTimeout(1_500);
  const title = await row.innerText().catch(() => '');
  return title.includes(CONVERSATION_TITLE)
    ? `renommée « ${CONVERSATION_TITLE} »`
    : `renommage non constaté (titre lu : ${title.trim().slice(0, 60)})`;
}

async function shot(page, directory, engine, name) {
  const path = join(directory, `${engine}-${name}.png`);
  await page.screenshot({ path, fullPage: false }).catch(() => undefined);
  return path;
}

export async function runEngine(
  engine,
  directory,
  { withSession, sessionPath, prodUrl, watchConnectedUser },
) {
  const results = {};
  const record = (name, verdict, detail, capture) => {
    results[name] = { verdict, detail, capture };
    console.log(`${engine} ${name} : ${verdict} — ${detail}`);
  };
  let browser;
  try {
    browser = await launch(engine);
  } catch (error) {
    for (const name of ['a', 'b', 'c', 'd', 'e'])
      record(name, 'non joué', `moteur indisponible : ${String(error.message).split('\n')[0]}`);
    return results;
  }
  try {
    await withSession(browser, sessionPath, async ({ page }) => {
      try {
        await page.setViewportSize({ width: 1440, height: 900 });
        const lines = [];
        page.on('console', (message) => lines.push(`${message.type()}: ${message.text()}`));
        page.on('pageerror', (error) => lines.push(`pageerror: ${error.name}: ${error.message}`));
        const connected = watchConnectedUser(page);
        await page.goto(`${prodUrl}/c/new`, { waitUntil: 'domcontentloaded' });
        const username = await connected.waitForUsername();
        if (username.toLowerCase() !== 'snotradev')
          throw new Error(`compte inattendu : ${username}`);

        const input = page.locator('[data-testid="text-input"]');
        await input.fill(PROMPT);
        await input.press('Enter');
        const view = page.locator('[data-mcp-app-view]').first();
        const shown = await view
          .waitFor({ timeout: REPLY_TIMEOUT_MS })
          .then(() => true)
          .catch(() => false);
        if (!shown) {
          await shot(page, directory, engine, 'sans-app');
          throw new Error(
            "aucune app Excalidraw dans la réponse : l'agent n'a pas appelé le serveur",
          );
        }
        const open = view.getByRole('button', { name: /ouvrir l.application|open app/i });
        if (await open.count()) await open.click();
        results.conversation = new URL(page.url()).pathname;

        // (a) L'app s'affiche et la console ne montre aucun des deux défauts.
        const app = await findAppFrame(page, 'main.main svg');
        const capA = await shot(page, directory, engine, 'a-affichage');
        const faults = consoleFaults(lines);
        record(
          'a',
          app && faults.length === 0 ? 'vert' : 'rouge',
          app
            ? faults.length
              ? faults.slice(0, 3).join(' | ')
              : 'dessin visible, console propre'
            : `dessin absent${faults.length ? ` ; ${faults.slice(0, 3).join(' | ')}` : ''}`,
          capA,
        );

        // (d) Le bloc du fil prend la largeur de la colonne.
        const width = widthVerdict(await measureThreadWidth(page));
        // Sans app démarrée, aucune largeur n'est annoncée : le bloc large ne prouve rien.
        record(
          'd',
          app ? width.verdict : 'non joué',
          app ? width.detail : `app non démarrée (${width.detail})`,
          await shot(page, directory, engine, 'd-largeur'),
        );

        if (!app) {
          record('b', 'rouge', "pas d'app à éditer");
          record('c', 'rouge', "pas d'app à éditer");
        } else {
          // (b) « Edit » ouvre l'éditeur dans le panneau ; une forme ajoutée y reste.
          await app.getByRole('button', { name: /edit/i }).click();
          const editor = await findAppFrame(
            page,
            '.excalidraw .excalidraw__canvas, .excalidraw canvas',
            { timeoutMs: 30_000 },
          );
          const inPane = await page
            .getByText(/shown in the panel|affichée dans le panneau/i)
            .first()
            .isVisible()
            .catch(() => false);
          if (!editor) {
            record(
              'b',
              'rouge',
              `aucun éditeur après « Edit »${inPane ? ' (carte du panneau vue)' : ', rien ne bouge'}`,
              await shot(page, directory, engine, 'b-edit'),
            );
            record('c', 'rouge', 'pas d’éditeur à quitter');
          } else {
            await editor.locator('[data-testid="toolbar-rectangle"]').click();
            const canvas = editor.locator('canvas.interactive, .excalidraw canvas').last();
            const box = await canvas.boundingBox();
            await page.mouse.move(box.x + box.width * 0.7, box.y + box.height * 0.7);
            await page.mouse.down();
            await page.mouse.move(box.x + box.width * 0.85, box.y + box.height * 0.85, {
              steps: 8,
            });
            await page.mouse.up();
            await page.waitForTimeout(PERSIST_WAIT_MS);
            const drawn = await savedElementCount(editor);
            await page.keyboard.press('Control+z');
            await page.waitForTimeout(PERSIST_WAIT_MS);
            const undone = await savedElementCount(editor);
            await page.keyboard.press('Control+Shift+z');
            await page.waitForTimeout(PERSIST_WAIT_MS);
            const redone = await savedElementCount(editor);
            const added = drawn != null && undone === drawn - 1 && redone === drawn;
            record(
              'b',
              inPane && added ? 'vert' : 'rouge',
              `panneau ${inPane ? 'ouvert' : 'non vu'} ; éléments enregistrés ${drawn} → ${undone} après annulation → ${redone} après rétablissement`,
              await shot(page, directory, engine, 'b-edit'),
            );

            // (c) Échap ramène l'app, ouverte, dans le fil.
            await page.keyboard.press('Escape');
            await page.waitForTimeout(500);
            await page.keyboard.press('Escape');
            const back = await page
              .locator('[data-mcp-app-view] iframe[data-sandbox-url]')
              .first()
              .waitFor({ timeout: 30_000 })
              .then(() => true)
              .catch(() => false);
            const frames = await page.locator('iframe[data-sandbox-url]').count();
            record(
              'c',
              back && frames === 1 ? 'vert' : 'rouge',
              `app dans le fil : ${back ? 'oui' : 'non'} ; cadres d'app dans la page : ${frames}`,
              await shot(page, directory, engine, 'c-echap'),
            );
          }
        }

        // (e) Conversation partagée : demande un lien de partage, accord requis.
        if (process.env.QA_EXCALIDRAW_SHARE !== '1') {
          record('e', 'non joué', 'lien de partage en attente d’accord');
        } else {
          record('e', 'non joué', 'création du lien de partage à écrire après accord');
        }
        results.renamed = await renameConversation(page).catch(
          (error) => `renommage en échec : ${error.message}`,
        );
        writeFileSync(join(directory, `${engine}-console.txt`), lines.join('\n'));
      } catch (error) {
        await shot(page, directory, engine, 'arret');
        results.renamed = await renameConversation(page).catch(() => 'renommage en échec');
        throw error;
      }
    });
  } catch (error) {
    for (const name of ['a', 'b', 'c', 'd', 'e']) {
      if (!results[name]) record(name, 'non joué', `arrêt : ${error.message}`);
    }
  } finally {
    await browser.close().catch(() => undefined);
  }
  return results;
}

async function main() {
  const [directory, ...engines] = process.argv.slice(2);
  if (!directory) {
    console.error(
      'Usage : node scripts/snotra-qa-excalidraw.mjs <dossier de sortie> [firefox] [chromium] [webkit]',
    );
    return 2;
  }
  let qaTool;
  try {
    qaTool = qaToolDirectory();
  } catch (error) {
    console.error(error.message);
    return 2;
  }
  mkdirSync(directory, { recursive: true });
  const { PROD_URL } = await import(`file:///${qaTool}/navigateur.mjs`);
  const { sessionPathFor, withSession, watchConnectedUser } = await import(
    `file:///${qaTool}/session.mjs`
  );
  const verdicts = {};
  for (const engine of engines.length ? engines : ['firefox', 'webkit', 'chromium']) {
    verdicts[engine] = await runEngine(engine, directory, {
      withSession,
      sessionPath: sessionPathFor('SnotraDev'),
      prodUrl: PROD_URL,
      watchConnectedUser,
    });
    if (
      Object.values(verdicts[engine]).some((result) =>
        /session invalide ou expirée/.test(result?.detail ?? ''),
      )
    )
      break;
  }
  writeFileSync(join(directory, 'verdicts.json'), JSON.stringify(verdicts, null, 2));
  return 0;
}

if (import.meta.url === `file:///${process.argv[1]?.replaceAll('\\', '/')}`) {
  process.exitCode = await main();
}
