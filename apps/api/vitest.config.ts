import swc from 'unplugin-swc';
import { defineConfig } from 'vitest/config';

// SWC émet les métadonnées de décorateurs dont l'injection NestJS a besoin.
export default defineConfig({
  plugins: [swc.vite({ module: { type: 'es6' } })],
  // Les `beforeAll` d'intégration démarrent l'application et hachent des mots de passe (argon2id, 64 Mo) :
  // sous turbo, en parallèle des tests de la console, ils dépassent le délai par défaut de 10 s.
  test: { include: ['test/**/*.test.ts'], environment: 'node', testTimeout: 20000, hookTimeout: 60000 },
});
