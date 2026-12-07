import '@testing-library/jest-dom/vitest';
import { cleanup, configure } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, beforeEach } from 'vitest';
import { oublierEtags } from './api/client';
import { definirJeton } from './api/jeton';
import { reinitialiserEtatSession } from './auth/etat';
import { reinitialiserServeur, serveur } from './test/serveur';

// jsdom n'implémente pas matchMedia, utilisé par Mantine.
Object.defineProperty(window, 'matchMedia', {
  writable: true,
  value: (query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => false,
  }),
});
class ResizeObserverFactice {
  observe() {}
  unobserve() {}
  disconnect() {}
}
window.ResizeObserver = ResizeObserverFactice as unknown as typeof ResizeObserver;
// jsdom : scrollIntoView absent (utilisé par les listes Mantine).
Element.prototype.scrollIntoView = () => {};
window.scrollTo = (() => {}) as typeof window.scrollTo;

// Envois multipart (import, photo) : jsdom fournit ses propres FormData/File/Blob, que le `fetch` de Node (intercepté
// par MSW) ne sait pas sérialiser. On rétablit les classes de Node : FormData lue depuis une Response de Node.
{
  const { Blob: BlobNode, File: FileNode } = await import('node:buffer');
  const FormDataNode = (await new Response(new URLSearchParams('a=1')).formData())
    .constructor as typeof FormData;
  const FormDataJsdom = globalThis.FormData;
  /**
   * Le FormData de Node refuse un élément <form>. React en construit un (`new FormData(form, submitter)`) quand un
   * formulaire est soumis pendant une transition, ce qui arrive sur une machine lente : erreur non gérée en CI.
   * On recopie alors les champs texte lus par jsdom (React ne s'en sert que pour son état « en attente »).
   */
  class FormDataTests extends FormDataNode {
    constructor(formulaire?: HTMLFormElement, emetteur?: HTMLElement | null) {
      super();
      if (!formulaire) return;
      for (const [cle, valeur] of new FormDataJsdom(formulaire, emetteur)) {
        if (typeof valeur === 'string') this.append(cle, valeur);
      }
    }
  }
  Object.assign(globalThis, { FormData: FormDataTests, File: FileNode, Blob: BlobNode });
}

// Écrans chargés à la demande (import dynamique) : le premier rendu d'un fichier de test peut dépasser
// 1 s quand la CI construit et teste en parallèle.
// Marge pour les machines chargées (CI, fichiers jsdom en parallèle) : les échecs aléatoires observés étaient
// des dépassements de délai, pas des assertions fausses.
configure({ asyncUtilTimeout: 30_000 });

beforeAll(() => serveur.listen({ onUnhandledFrame: 'error' }));
beforeEach(() => reinitialiserServeur());
afterEach(() => {
  cleanup();
  serveur.resetHandlers();
  definirJeton(undefined);
  oublierEtags();
  reinitialiserEtatSession();
});
afterAll(() => serveur.close());
