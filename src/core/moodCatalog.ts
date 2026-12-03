export interface MoodCollectionDefinition {
  id: string;
  label: string;
  subtitle: string;
  searchQuery: string;
  keywords: string[];
  gradientFrom: string;
  gradientTo: string;
  accentHex: string;
}

export const MOOD_AND_MOMENTS: MoodCollectionDefinition[] = [
  {
    id: 'chill',
    label: 'Chill',
    subtitle: 'Laid-back beats & warm acoustic grooves',
    searchQuery: 'chill lo-fi indie acoustic',
    keywords: ['chill', 'lofi', 'lo-fi', 'ambient', 'downtempo', 'acoustic', 'indie', 'mellow'],
    gradientFrom: '#1f4e5f',
    gradientTo: '#132736',
    accentHex: '#56b4d3',
  },
  {
    id: 'commute',
    label: 'Commute',
    subtitle: 'Smooth momentum for the road ahead',
    searchQuery: 'road trip driving synthwave pop',
    keywords: ['drive', 'road', 'synthwave', 'pop', 'indie', 'electronic', 'alternative'],
    gradientFrom: '#5d3b2c',
    gradientTo: '#291a14',
    accentHex: '#e0915a',
  },
  {
    id: 'energize',
    label: 'Energize',
    subtitle: 'High-voltage anthems & upbeat drops',
    searchQuery: 'upbeat dance pop edm energy hits',
    keywords: ['dance', 'edm', 'electronic', 'house', 'pop', 'hip-hop', 'energy'],
    gradientFrom: '#7c2d12',
    gradientTo: '#31120a',
    accentHex: '#f97316',
  },
  {
    id: 'feel-good',
    label: 'Feel Good',
    subtitle: 'Sunlit choruses & timeless classics',
    searchQuery: 'feel good happy pop soul funk',
    keywords: ['pop', 'soul', 'funk', 'disco', 'happy', 'classic', 'r&b'],
    gradientFrom: '#714b12',
    gradientTo: '#2e1f08',
    accentHex: '#f5b942',
  },
  {
    id: 'focus',
    label: 'Focus',
    subtitle: 'Deep concentration & instrumental flow',
    searchQuery: 'deep focus instrumental piano ambient study',
    keywords: ['focus', 'study', 'instrumental', 'classical', 'piano', 'ambient', 'soundtrack'],
    gradientFrom: '#1e3a5f',
    gradientTo: '#0f1c30',
    accentHex: '#60a5fa',
  },
  {
    id: 'gaming',
    label: 'Gaming',
    subtitle: 'Adrenaline synths, phonk & boss-stage bass',
    searchQuery: 'gaming electronic bass phonk cyberpunk',
    keywords: ['gaming', 'phonk', 'dubstep', 'drum', 'bass', 'cyberpunk', 'electronic', 'synth'],
    gradientFrom: '#4c1d95',
    gradientTo: '#1f0d40',
    accentHex: '#a78bfa',
  },
  {
    id: 'party',
    label: 'Party',
    subtitle: 'Club bangers & late-night floor fillers',
    searchQuery: 'party club hits dance hip hop',
    keywords: ['party', 'club', 'hip-hop', 'rap', 'dance', 'reggaeton', 'house'],
    gradientFrom: '#831843',
    gradientTo: '#360a1e',
    accentHex: '#f472b6',
  },
  {
    id: 'romance',
    label: 'Romance',
    subtitle: 'Velvet R&B, slow jams & candlelight',
    searchQuery: 'romantic r&b slow jams love songs',
    keywords: ['romance', 'love', 'r&b', 'soul', 'ballad', 'slow', 'acoustic'],
    gradientFrom: '#7f1d1d',
    gradientTo: '#330c0e',
    accentHex: '#fb7185',
  },
  {
    id: 'sad',
    label: 'Sad',
    subtitle: 'Rainy-window ballads & honest lyrics',
    searchQuery: 'sad acoustic indie heartbreak piano ballads',
    keywords: ['sad', 'ballad', 'melancholy', 'indie', 'acoustic', 'piano', 'blues'],
    gradientFrom: '#334155',
    gradientTo: '#141c26',
    accentHex: '#94a3b8',
  },
  {
    id: 'sleep',
    label: 'Sleep',
    subtitle: 'Soft soundscapes & nocturnal hush',
    searchQuery: 'sleep ambient calm piano rain peaceful',
    keywords: ['sleep', 'calm', 'peaceful', 'ambient', 'nocturne', 'lullaby', 'soft'],
    gradientFrom: '#1e1b4b',
    gradientTo: '#0c0b21',
    accentHex: '#818cf8',
  },
  {
    id: 'workout',
    label: 'Workout',
    subtitle: 'Heavy tempo for lifts, sprints & PRs',
    searchQuery: 'workout gym motivation hip hop rock trap',
    keywords: ['workout', 'gym', 'rock', 'metal', 'trap', 'rap', 'hard', 'pump'],
    gradientFrom: '#14532d',
    gradientTo: '#092414',
    accentHex: '#4ade80',
  },
];

export function getMoodById(id: string): MoodCollectionDefinition | undefined {
  return MOOD_AND_MOMENTS.find((m) => m.id === id);
}
