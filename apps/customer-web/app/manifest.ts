import type { MetadataRoute } from 'next';
export default function manifest(): MetadataRoute.Manifest {
  return { name: 'AquaFlow', short_name: 'AquaFlow', description: 'Water delivered to your door, and care for your purifier.', start_url: '/', scope: '/', display: 'standalone', background_color: '#eef3f2', theme_color: '#123f47', lang: 'en-IN',
    icons: [{ src: '/icon-192.png', sizes: '192x192', type: 'image/png' }, { src: '/icon-512.png', sizes: '512x512', type: 'image/png' }, { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' }],
    shortcuts: [{ name: 'Order water', url: '/shop' }, { name: 'My orders', url: '/orders' }] };
}
