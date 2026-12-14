import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';
import type { SkuImagenSummary } from '@japonparts/shared';

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

/**
 * URL base de la API para usar desde el navegador.
 * Siempre es una ruta relativa del mismo dominio (por defecto `/api`), que el
 * proxy de Next.js reenvía al backend interno. Así se evitan peticiones
 * cross-origin (CORS / preflight) y URLs absolutas incorrectas en el build.
 */
export function getPublicApiBaseUrl(): string {
  const envUrl = process.env.NEXT_PUBLIC_API_URL;
  if (envUrl && envUrl.startsWith('/')) {
    return envUrl.replace(/\/$/, '');
  }
  return '/api';
}

export function getStorageUrl(url?: string | null): string {
  if (!url) return '';
  if (url.startsWith('http')) return url;
  const baseUrl = getPublicApiBaseUrl();
  return `${baseUrl}${url.startsWith('/') ? '' : '/'}${url}`;
}

/** URL absoluta pública (para copiar/compartir, p. ej. plantilla de MercadoLibre). */
export function getPublicSkuImageUrl(img: SkuImagenSummary): string {
  if (img.url_publica) return img.url_publica;
  if (typeof window !== 'undefined' && img.url_relativa) {
    return `${window.location.origin}${img.url_relativa}`;
  }
  return img.url_relativa || '';
}

/** URL para renderizar en el navegador (ruta relativa servida por el rewrite de Next). */
export function getDisplaySkuImageUrl(img: SkuImagenSummary): string {
  return img.url_relativa || img.url_publica || '';
}

/** Normaliza media_url (relativa o absoluta) para mostrar en el navegador. */
export function getDisplayMediaUrl(url?: string | null): string {
  if (!url) return '';
  return url;
}
