import { publicList } from '@aquaflow/ui/server';
import type { MetadataRoute } from 'next';
export const revalidate = 3600;
const site = process.env.NEXT_PUBLIC_SITE_URL ?? 'http://localhost:3000';
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const [products, sellers, services] = await Promise.all([publicList<{ slug: string }>('/search?pageSize=100', 3600), publicList<{ slug: string }>('/vendors?pageSize=100', 3600), publicList<{ slug: string }>('/service-catalog?pageSize=100', 3600)]);
  return [...['', '/shop', '/services', '/sellers'].map((p) => ({ url: site + p, changeFrequency: 'daily' as const })), ...products.data.map((x) => ({ url: `${site}/products/${x.slug}` })), ...sellers.data.map((x) => ({ url: `${site}/sellers/${x.slug}` })), ...services.data.map((x) => ({ url: `${site}/services/${x.slug}` }))];
}
