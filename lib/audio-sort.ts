export type AudioSortOrder = 'az' | 'za' | 'date';

export function nextAudioSortOrder(current: AudioSortOrder): AudioSortOrder {
  switch (current) {
    case 'az':
      return 'za';
    case 'za':
      return 'date';
    case 'date':
      return 'az';
  }
}

export function audioSortLabel(order: AudioSortOrder): string {
  switch (order) {
    case 'az':
      return 'A-Z';
    case 'za':
      return 'Z-A';
    case 'date':
      return 'Date';
  }
}
