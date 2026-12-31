// A stand-in for Electron's BrowserWindow over a headless Chromium (Playwright), so the app's own printing and PDF reading (desktop/lib/cv-windows.js, cv-look.js probeWindow) run on our servers unchanged.
// It offers only what those two use. A page may open files of this computer and nothing from the network. Guard: test/integration/prepare-side-by-side.test.js.
import {pathToFileURL} from 'node:url';

/** What a Chromium needs to run the app's PDF reader, a module script loaded from a file. */
export const BROWSER_ARGS = ['--allow-file-access-from-files'];
const LOCAL = /^(file|data|blob):/;

/** browser: a Playwright browser launched with BROWSER_ARGS. -> {BrowserWindow, close}: the class to hand createCvWindows, and the end of its context. */
export async function headlessWindows(browser) {
  const context = await browser.newContext();
  await context.route(url => !LOCAL.test(url.protocol), route => route.abort());
  class BrowserWindow {
    #page = null;
    webContents = {
      executeJavaScript: code => this.#page.evaluate(code),
      printToPDF: ({printBackground = false, preferCSSPageSize = false} = {}) => this.#page.pdf({format: 'A4', printBackground, preferCSSPageSize}),
    };
    async loadFile(file) {
      this.#page ||= await context.newPage();
      await this.#page.goto(pathToFileURL(file).href);
    }
    destroy() { this.#page?.close().catch(() => {}); this.#page = null; }
  }
  return {BrowserWindow, close: () => context.close()};
}
