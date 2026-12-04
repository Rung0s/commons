import type { MetadataRoute } from 'next';
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'COMMONS · Dormitory shared spaces', short_name: 'COMMONS', start_url: '/', display: 'standalone',
    background_color: '#141416', theme_color: '#141416', description: 'Reserve and check into shared dormitory spaces.',
    icons: [
      { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
      { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
      { src: '/icons/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  };
}
