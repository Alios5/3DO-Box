// Requests written in advance: the user sends them to Claude, who does the work with the tools of the app.
import { lineOf, type Finding } from './check.ts';

export interface Subject {
  name: string;
  path: string;
  /** Whether the project holds a model made elsewhere. */
  model: boolean;
  /** Whether the script already takes it apart. */
  divided: boolean;
  bones: boolean;
}

/** Claude's link keeps about 14,000 characters: far more than a request with every finding. */
export const LONGEST_REQUEST = 12_000;
const MOST_FINDINGS = 20;

const opening = ({ name, path }: Subject) =>
  `Dans 3DO-Box, travaille sur le projet « ${name} » (outils MCP « 3do-box »). S’il n’est pas ouvert, ouvre-le avec open_project : ${path}`;

const KEEP = `À respecter
- Ne change ni les proportions, ni le visage, ni les cheveux, ni les couleurs visibles : habillé, le personnage doit rester identique à maintenant.
- Garde mes réglages manuels, que read_code te montre, et les noms des calques qui existent déjà.
- Écris les noms des nouveaux calques en français.`;

const PROOF = `Contrôle, à la fin et après chaque correction
1. Appelle check. Corrige tout ce qui est noté « Problème ». Regarde avec render chaque point « À regarder », à l’endroit et au moment indiqués, et corrige ceux qui se voient.
2. Regarde toi-même chaque articulation de près avec render, de face, de dos et de trois quarts : cou, naissance des cheveux, épaules, coudes, poignets, hanches, genoux, chevilles. Il ne doit y avoir ni trou, ni marche, ni trait de coupe, ni changement de couleur, ni morceau qui flotte.
3. Regarde le personnage habillé, puis sans la tenue avec l’option only, puis en mouvement : bras levés, coudes pliés, genou levé, et chaque animation du script. La peau ne doit pas traverser les habits, et les raccords ne doivent pas s’ouvrir.
4. Recommence jusqu’à ce que check ne trouve plus de problème et que les images soient propres.

Pour finir, dis-moi simplement ce que tu as fait, ce que tu as corrigé et ce qui reste imparfait.`;

const SPLIT = `Avant de commencer, lis read_code, regarde le personnage avec render et regarde les images du projet s’il y en a.

Le découpage
1. Repère chaque morceau du modèle et donne-lui un nom clair. Si tout est d’un seul bloc, sépare-le le long de ses plis (folds) ou avec des lignes tracées (cut).
2. Cheveux : sépare-les de la tête. Dessous, le crâne doit être fermé et bien rond, dans la suite du front, des tempes et de la nuque : fais donner à close une boule de la taille de la tête. Les cheveux doivent toucher la tête, sans vide ni peau visible à leur naissance.
3. Coupe le corps là où la tenue cache la coupe quand c’est possible : cou, poignets, chevilles, à l’endroit le plus fin. Ne sépare pas les doigts. Prends toujours les deux côtés d’une coupe et ferme-les.
4. Tenue : chaque habit et chaque chaussure est un calque à part. Enlève les couvercles qui bouchent ses ouvertures, puis donne-lui une épaisseur.
5. Bras et jambes : chaque membre est une seule forme, y compris la partie cachée par les habits. Efface avec repaint la couleur et l’ombre des habits peintes sur la peau, pour qu’aucune frontière n’apparaisse quand le membre se plie.
6. Corps sous la tenue : construis avec body un corps complet d’une seule peau (cou, épaules, torse, bassin), raccordé avec join à la tête, aux bras et aux jambes. Il a la couleur de la peau, des formes naturelles et lisses, et reste un peu plus petit que la tenue.
7. Chevilles : termine les chaussettes ou les pieds par un bout arrondi dans la chaussure, en donnant un nombre à close, pour qu’aucune coupe ne se voie quand la cheville se plie.
8. Tout le modèle doit être pris : rien ne reste dans « Reste du modèle », et rien n’est en double.
9. Garde quelques grands calques faciles à reconnaître (tête, corps, chaque habit, chaussure gauche, chaussure droite) et range les petits dessous avec parent : les mèches sous les cheveux, la poche sous le pull, les lacets sous leur chaussure.`;

const skeleton = ({ bones }: Subject) => (bones
  ? 'Squelette : garde celui du script, ses poses et ses animations. Les nouvelles formes doivent les suivre, comme celles qu’elles remplacent.'
  : 'Squelette : s’il n’y en a pas, ajoute-en un avec skeleton, avec quelques poses, pour vérifier les articulations en mouvement.');

const found = (findings: Finding[]) => {
  if (!findings.length) return '';
  const rows = findings.slice(0, MOST_FINDINGS).map((f) => `- ${f.sure ? 'Problème' : 'À regarder'} : ${lineOf(f)}`);
  const more = findings.length - rows.length;
  return `Le contrôle de l’app a trouvé ceci\n${rows.join('\n')}${more > 0 ? `\n- Et ${more} de plus, que check te donnera.` : ''}`;
};

export type RequestKind = 'split' | 'joints';
export const REQUESTS: Record<RequestKind, { title: string; about: string; write: (subject: Subject, findings: Finding[]) => string }> = {
  split: {
    title: 'Séparer la tenue du corps',
    about: 'Claude sépare les habits, les cheveux et les membres, construit un corps complet dessous, puis vérifie chaque articulation.',
    write: (subject, findings) => [
      opening(subject),
      `Sépare la tenue du corps${subject.divided ? '. Une partie est déjà séparée : pars du script actuel, garde ce qui est bon et termine ou corrige le reste' : ' et construis un corps complet dessous'}.`,
      SPLIT, skeleton(subject), found(findings), KEEP, PROOF,
    ].filter(Boolean).join('\n\n'),
  },
  joints: {
    title: 'Vérifier et corriger les raccords',
    about: 'Claude cherche les articulations mal reliées, les trous, les coupes visibles et les défauts de couleur, puis les corrige.',
    write: (subject, findings) => [
      opening(subject),
      'Vérifie que toutes les parties du personnage sont bien reliées entre elles (cheveux, tête, cou, bras, mains, jambes, chevilles, habits) et corrige ce qui ne va pas : trous, vides, coupes visibles, couleurs qui ne se suivent pas, peau qui traverse les habits. Ne refais pas ce qui est déjà bon.',
      'Commence par read_code, puis par check.',
      found(findings), KEEP, PROOF,
    ].filter(Boolean).join('\n\n'),
  },
};
