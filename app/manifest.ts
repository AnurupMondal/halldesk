import type { MetadataRoute } from 'next'

// Lets students add HallDesk to their phone's home screen; it opens without browser chrome.
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'HallDesk',
    short_name: 'HallDesk',
    description: 'Hall and mess management for colleges: rooms, meals, leave, complaints and dues.',
    start_url: '/',
    display: 'standalone',
    background_color: '#ffffff',
    theme_color: '#3d3df5',
    icons: [{ src: '/icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' }],
  }
}
