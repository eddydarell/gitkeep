export interface SoundAttribution {
  title: string;
  files: string[];
  /** Original attribution wording, e.g. "Sound Effect by X from Pixabay". */
  credit: string;
  author: string;
  authorUrl: string;
  sourceName: string;
  sourceUrl: string;
  licence: string;
  /** True when the original README did not record an author or source. */
  missing?: boolean;
}

export interface MusicAttribution {
  title: string;
  file: string;
  author: string;
  sourceName: string;
  sourceUrl: string;
  licence: string;
}

export interface ModelAttribution {
  title: string;
  file: string;
  sourceUrl: string;
  licence: string;
  licenceUrl: string;
  changes: string;
}

export const PIXABAY_SFX_URL = "https://pixabay.com/sound-effects/";
const PIXABAY_LICENCE = "Pixabay Content License";

const pixabay = (title: string, files: string[], author: string, authorUrl: string): SoundAttribution => ({
  title,
  files,
  credit: `Sound Effect by ${author} from Pixabay`,
  author,
  authorUrl,
  sourceName: "Pixabay",
  sourceUrl: PIXABAY_SFX_URL,
  licence: PIXABAY_LICENCE,
});

export const SOUND_ATTRIBUTIONS: SoundAttribution[] = [
  pixabay("Barking dog", ["barking_dog.mp3", "barking_dog_long.mp3"], "DRAGON-STUDIO", "https://pixabay.com/users/dragon-studio-38165424/"),
  pixabay("Jingle bells", ["jingle_bells_long.mp3"], "JonasBlakewood", "https://pixabay.com/users/jonasblakewood-48502311/"),
  pixabay("Ho ho ho", ["ho_ho_ho.mp3"], "Otto", "https://pixabay.com/users/voicebosch-30143949/"),
  pixabay("Girl chuckle", ["girl_chuckle.mp3"], "freesound_community", "https://pixabay.com/users/freesound_community-46691455/"),
  pixabay("Girl chuckle 2", ["git_chuckle_2.mp3"], "freesound_community", "https://pixabay.com/users/freesound_community-46691455/"),
  pixabay("Duck quack", ["duck_quack.mp3"], "Eduardo Rodrigues", "https://pixabay.com/users/iedurodrigues-27915902/"),
  pixabay("Duck quack 2", ["duck_quack2.mp3"], "freesound_community", "https://pixabay.com/users/freesound_community-46691455/"),
  pixabay("Frog", ["frog.mp3"], "DRAGON-STUDIO", "https://pixabay.com/users/dragon-studio-38165424/"),
  pixabay("Frog 2", ["frog_2.mp3"], "u_dtw7a5lpx2", "https://pixabay.com/users/u_dtw7a5lpx2-56732025/"),
  pixabay("Frog ambient", ["frog_ambient.mp3"], "김종만", "https://pixabay.com/users/jongmankim8596-43836666/"),
  pixabay("Fire crackling", ["fire_crackling.mp3"], "Jurij", "https://pixabay.com/users/soundreality-31074404/"),
  pixabay("Bird chirping", ["bird_chirping.mp3"], "freesound_community", "https://pixabay.com/users/freesound_community-46691455/"),
  pixabay("Bear growl", ["bear_growl.mp3"], "universfield", "https://pixabay.com/users/universfield-28281460/"),
  pixabay("Chicken clucking", ["wings_of_freedom-chicken-sound-402826.mp3"], "tran tran", "https://pixabay.com/users/wings_of_freedom-47109921/"),
  pixabay("Dragon roar", ["dragon_roar.mp3"], "DRAGON-STUDIO", "https://pixabay.com/users/dragon-studio-38165424/"),
  pixabay("Dragon flame", ["dragon_flame.mp3"], "DRAGON-STUDIO", "https://pixabay.com/users/dragon-studio-38165424/"),
  pixabay("Crystal dragon breath", ["crystal_dragon_breath.mp3"], "DRAGON-STUDIO", "https://pixabay.com/users/dragon-studio-38165424/"),
  pixabay("Wolf growl", ["wolf_growl.mp3"], "Alice_soundz", "https://pixabay.com/users/alice_soundz-44907632/"),
  pixabay("Wolf howl 2", ["wolf_howl_2.mp3"], "FreeEverythingxx", "https://pixabay.com/users/freeeverythingxx-47251115/"),
  pixabay("Thunderstorm (rain music)", ["thunderstorm.mp3"], "Margarita Master", "https://pixabay.com/users/masterandmargarita-52287985/"),
  pixabay("Arcane spell cast", ["spell_cast.mp3"], "David Dumais", "https://pixabay.com/users/daviddumaisaudio-41768500/"),
  pixabay("Frost spell cast", ["spell_cast_2.mp3"], "u_hyed0v3ux9", "https://pixabay.com/users/u_hyed0v3ux9-32054034/"),
  pixabay("Lightning spell cast", ["lightning_spell_cast.mp3"], "Rescopic Sound", "https://pixabay.com/users/rescopicsound-45188866/"),
  pixabay("Male and female screams", ["male_scream.mp3", "femal_scream.mp3"], "universfield", "https://pixabay.com/users/universfield-28281460/"),
  {
    title: "Cat meow - source and author not recorded",
    files: ["cat_meow.mp3"],
    credit: "",
    author: "",
    authorUrl: "",
    sourceName: "",
    sourceUrl: "",
    licence: "",
    missing: true,
  },
  ...[
    ["Mouse squeak", ["mouse-squeak.mp3"]],
    ["Owl tooting", ["owl_tooting.mp3"]],
    ["Wolf howl", ["wolf_howl.mp3"]],
    ["Crickets", ["crockets.mp3"]],
    ["Crow", ["crow.mp3"]],
    ["Pigeon wings", ["pigeon_flying.mp3"]],
    ["Soldier attack, grunt and scream voices", ["soldier_attack.mp3", "solider_attack_2.mp3", "warrior_scream.mp3", "phatphrogstudio-male-fighter-voice-2-heavy-attack-grunt-582547.mp3"]],
    ["Soldier hurt", ["soldier_hurt.mp3", "soldier_hurt_2.mp3"]],
    ["Sword swing and slash", ["sword_swing.mp3", "sword_slash.mp3"]],
    ["Arrow whoosh", ["arrow_woosh.mp3", "arrow_woosh_2.mp3"]],
    ["Army deploy", ["army_deploy.mp3"]],
  ].map(([title, files]): SoundAttribution => ({
    title: `${title as string} - source and author not recorded`,
    files: files as string[],
    credit: "",
    author: "",
    authorUrl: "",
    sourceName: "",
    sourceUrl: "",
    licence: "",
    missing: true,
  })),
];

const OGA = "OpenGameArt.org";
const CC0 = "CC0 1.0";

export const MUSIC_ATTRIBUTIONS: MusicAttribution[] = [
  { title: "Medieval: The Bard's Tale", file: "The_Bards_Tale.mp3", author: "RandomMind", sourceName: OGA, sourceUrl: "https://opengameart.org/content/medieval-the-bards-tale", licence: CC0 },
  { title: "Medieval: The Old Tower Inn", file: "The_Old_Tower_Inn.mp3", author: "RandomMind", sourceName: OGA, sourceUrl: "https://opengameart.org/content/medieval-the-old-tower-inn", licence: CC0 },
  { title: "Medieval: Minstrel Dance", file: "Minstrel_Dance.mp3", author: "RandomMind", sourceName: OGA, sourceUrl: "https://opengameart.org/content/medieval-minstrel-dance", licence: CC0 },
  { title: "Medieval: Rejoicing", file: "Rejoicing.mp3", author: "RandomMind", sourceName: OGA, sourceUrl: "https://opengameart.org/content/medieval-rejoicing", licence: CC0 },
  { title: "Battle Theme A", file: "battleThemeA.mp3", author: "cynicmusic", sourceName: OGA, sourceUrl: "https://opengameart.org/content/battle-theme-a", licence: CC0 },
  { title: "Epic Fight Theme/Boss Battle", file: "epc.mp3", author: "Tarush Singhal", sourceName: OGA, sourceUrl: "https://opengameart.org/content/epic-fight-themeboss-battle", licence: CC0 },
];

export const MODEL_ATTRIBUTIONS: ModelAttribution[] = [
  {
    title: "Starkeeper, the Star-Touched Astronomer",
    file: "public/models/starkeeper-6c3760.glb",
    sourceUrl: "https://polyfork.dev/asset/starkeeper-6c3760",
    licence: "CC BY 4.0",
    licenceUrl: "https://creativecommons.org/licenses/by/4.0/",
    changes: "Optimized for runtime with deduplication, pruning and Meshopt compression.",
  },
];

export const MODELS_NOTE = "More source and optimization details are in assets/ASSET_MANIFEST.md; other bundled models still need a license review.";
