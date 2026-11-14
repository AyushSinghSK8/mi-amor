// ─── mi-amor · colour palette & design tokens ───────────────────────────────
// Inspired by the Python particle lily reference:
// Deep cosmic darks, electric magenta/pink gradients, bright glowing petal edges,
// vivid emerald/mint foliage, warm golden throat, and bright orange pollen anthers.

export const COLORS = {
  // Background — deep atmospheric cosmic void
  bg: '#05020c',
  bgDeep: '#030108',
  bgGradientFrom: '#0a0318',
  bgGradientTo: '#04010a',

  // Petal spectrum — rich purple throat into electric magenta with glowing white-pink tips
  petalDeepViolet: '#4a0e4e',
  petalPurple: '#701a75',
  petalMagenta: '#c026d3',
  petalHotPink: '#ec4899',
  petalRose: '#f472b6',
  petalPastelPink: '#fbcfe8',
  petalHighlight: '#fff1f2',
  petalTipWhite: '#ffffff',

  // Flower throat & glowing centre
  throatGreen: '#65a30d',
  throatYellow: '#facc15',
  centreGold: '#fbbf24',
  centreAmber: '#f59e0b',
  centreWarm: '#fef08a',

  // Stamens & anthers (pollen tips)
  stamenFilament: '#bef264',
  antherOrange: '#ea580c',
  antherAmber: '#f97316',
  antherGold: '#facc15',

  // Stems & leaves — luminous emerald & mint
  stemCore: '#a7f3d0',
  stemGreen: '#10b981',
  stemDark: '#064e3b',
  leafMint: '#6ee7b7',
  leafEmerald: '#059669',
  leafHighlight: '#d1fae5',
  leafDark: '#022c22',

  // Sacred geometry / celestial orbit rings
  ringCelestial: '#e9d5ff',
  ringHarmonic: '#fbcfe8',
  ringGold: '#fde68a',

  // Floating embers & ambient particles
  emberOrange: '#fb923c',
  emberGold: '#fde047',
  emberPink: '#f472b6',
  particleSoft: '#e2e8f0',

  // UI text & accents
  textPrimary: '#fef08a',
  textSecondary: '#e2e8f0',
  textMuted: '#94a3b8',
  accentGold: '#facc15',
  accentRose: '#ec4899',
} as const;

export const PETAL_COLOR_PRESETS = [
  // Preset 0: The iconic reference lily (Electric Magenta / Hot Pink with Violet Throat)
  {
    name: 'classic-lily',
    throat: COLORS.petalDeepViolet,
    base: COLORS.petalPurple,
    mid: COLORS.petalMagenta,
    highlight: COLORS.petalHotPink,
    tip: COLORS.petalHighlight,
  },
  // Preset 1: Orchid Violet (Deeper amethyst tone)
  {
    name: 'orchid-violet',
    throat: '#3b0764',
    base: '#6b21a8',
    mid: '#a855f7',
    highlight: '#d8b4fe',
    tip: '#faf5ff',
  },
  // Preset 2: Sunset Coral-Pink
  {
    name: 'sunset-rose',
    throat: '#581c87',
    base: '#9d174d',
    mid: '#e11d48',
    highlight: '#fb7185',
    tip: '#fff1f2',
  },
] as const;
