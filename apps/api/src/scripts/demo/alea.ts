/** Générateur pseudo-aléatoire à graine fixe (mulberry32) : le jeu de démonstration est reproductible. */
export class Alea {
  private etat: number;

  constructor(graine: number) {
    this.etat = graine >>> 0;
  }

  /** Réel dans [0, 1). */
  suivant(): number {
    this.etat = (this.etat + 0x6d2b79f5) >>> 0;
    let t = this.etat;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  /** Entier dans [min, max]. */
  entier(min: number, max: number): number {
    return min + Math.floor(this.suivant() * (max - min + 1));
  }

  /** Vrai avec la probabilité `p`. */
  chance(p: number): boolean {
    return this.suivant() < p;
  }

  choix<T>(liste: readonly T[]): T {
    return liste[Math.floor(this.suivant() * liste.length)]!;
  }
}

/** Date `AAAA-MM-JJ` (UTC, GMT en Côte d'Ivoire). */
export const jour = (d: Date) => d.toISOString().slice(0, 10);

export function ajouterJours(d: Date, n: number): Date {
  return new Date(d.getTime() + n * 86_400_000);
}

/** Premier jour du mois, `n` mois avant celui de `d` (UTC). */
export function debutMois(d: Date, moinsMois = 0): Date {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - moinsMois, 1));
}
